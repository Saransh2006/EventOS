import { z } from "zod";
import { prisma } from "../db";
import { recordAudit } from "../audit";
import {
  conflict,
  invalid,
  normalizeExternalId,
  notFound,
  type Actor,
  type JsonObject,
} from "../domain";
import { requireEventRole, type DbClient } from "../rbac";
import {
  autoMapping,
  importErrorCsv,
  participantsToCsv,
  parseSpreadsheet,
  validateImportRows,
  type ImportPreview,
  type ImportRow,
} from "../import";
import { createFileAsset, removePrivateFile, writePrivateFile } from "../storage";
import { REGISTRATION_STATUSES } from "../domain";

function parseJson<T>(value: unknown, fallback: T): T {
  if (value === null || value === undefined) return fallback;
  return value as T;
}

function jsonInput(value: unknown) {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

import type { Prisma } from "@/generated/prisma/client";

async function existingParticipants(db: DbClient, eventId: string) {
  return db.participant.findMany({
    where: { eventId },
    select: { externalRegistrationKey: true, email: true, phone: true, name: true, affiliation: true },
  });
}

export async function previewRegistrationImport(
  actor: Actor,
  eventId: string,
  input: { buffer: Buffer; filename: string; mimeType: string; mapping?: Record<string, string> },
) {
  const access = await requireEventRole(actor, eventId, "participants");
  const parsed = parseSpreadsheet(input.buffer, input.filename);
  const mapping = input.mapping ?? autoMapping(parsed.headers);
  const preview = validateImportRows(parsed.rows, mapping, await existingParticipants(prisma, eventId));
  const written = await writePrivateFile(input, access.event.organizationId);
  try {
    return await prisma.$transaction(async (db) => {
      const scopedAccess = await requireEventRole(actor, eventId, "participants", db);
      // Create the batch first so the file's entity parent is a real row in the
      // same event, rather than a client-supplied or temporarily empty label.
      const batch = await db.registrationImport.create({
        data: {
          eventId,
          sourceName: input.filename,
          importedById: actor.id,
          mappingJson: jsonInput(mapping),
          rowsJson: jsonInput(preview),
          sourceRowsJson: jsonInput(parsed.rows),
          rowCountsJson: jsonInput(preview.counts),
          status: "PREVIEW",
        },
      });
      const file = await createFileAsset(actor, scopedAccess.event.organizationId, input, written.key, db, {
        eventId,
        entityType: "REGISTRATION_IMPORT",
        entityId: batch.id,
      });
      const linkedBatch = await db.registrationImport.update({ where: { id: batch.id }, data: { fileId: file.id } });
      await recordAudit({ organizationId: scopedAccess.event.organizationId, eventId, actorId: actor.id, action: "registration.import_previewed", entityType: "RegistrationImport", entityId: batch.id, after: { sourceName: input.filename, counts: preview.counts, fileId: file.id } }, db);
      return { batch: linkedBatch, preview };
    });
  } catch (error) {
    await removePrivateFile(written.destination);
    throw error;
  }
}

function reconcileRows(preview: ImportPreview, existing: Array<{ externalRegistrationKey?: string | null }>): ImportPreview {
  const keys = new Set(existing.map((participant) => participant.externalRegistrationKey).filter(Boolean).map(String));
  const rows = preview.rows.map((row): ImportRow => {
    if (row.category !== "accepted") return row;
    const data = row.data ?? {};
    const key = normalizeExternalId(String(data.registrationId ?? ""));
    if (keys.has(key)) {
      return { ...row, category: "duplicate", errors: ["Duplicate appeared after preview; review before importing"] };
    }
    keys.add(key);
    return row;
  });
  const counts = { accepted: 0, duplicate: 0, invalid: 0, skipped: 0 } as Record<ImportRow["category"], number>;
  for (const row of rows) counts[row.category] += 1;
  return { ...preview, rows, counts };
}

export async function commitRegistrationImport(actor: Actor, batchId: string) {
  return prisma.$transaction(async (db) => {
    const batch = await db.registrationImport.findUnique({ where: { id: batchId }, include: { event: true } });
    if (!batch) notFound("Import batch not found");
    const access = await requireEventRole(actor, batch.eventId, "participants", db);
    if (batch.status === "COMPLETED") return { batch, participants: [], alreadyCommitted: true };
    if (batch.status !== "PREVIEW") conflict("Import batch is not awaiting commit");
    const preview = parseJson<ImportPreview>(batch.rowsJson, { headers: [], mapping: {}, rows: [], counts: { accepted: 0, duplicate: 0, invalid: 0, skipped: 0 } });
    const reconciled = reconcileRows(preview, await existingParticipants(db, batch.eventId));
    const created = [];
    for (const row of reconciled.rows) {
      if (row.category !== "accepted" || !row.data) continue;
      const data = row.data;
      const participant = await db.participant.create({
        data: {
          eventId: batch.eventId,
          externalRegistrationId: String(data.registrationId ?? ""),
          externalRegistrationKey: normalizeExternalId(String(data.registrationId ?? "")),
          name: String(data.name ?? ""),
          email: data.email ? String(data.email) : null,
          phone: data.phone ? String(data.phone) : null,
          affiliation: data.affiliation ? String(data.affiliation) : null,
          department: data.department ? String(data.department) : null,
          year: data.year ? String(data.year) : null,
          registrationStatus: String(data.registrationStatus ?? "REGISTERED"),
          sourceImportId: batch.id,
        },
      });
      created.push(participant);
    }
    const updatedBatch = await db.registrationImport.update({
      where: { id: batch.id },
      data: { status: "COMPLETED", rowsJson: jsonInput(reconciled), rowCountsJson: jsonInput(reconciled.counts) },
    });
    await recordAudit({ organizationId: access.event.organizationId, eventId: batch.eventId, actorId: actor.id, action: "registration.imported", entityType: "RegistrationImport", entityId: batch.id, before: { status: batch.status }, after: { status: "COMPLETED", counts: reconciled.counts, created: created.length } }, db);
    return { batch: updatedBatch, participants: created, alreadyCommitted: false };
  });
}

export async function listRegistrationImports(actor: Actor, eventId: string) {
  await requireEventRole(actor, eventId, "participants");
  return prisma.registrationImport.findMany({ where: { eventId }, include: { file: { select: { id: true, originalFilename: true } } }, orderBy: { importedAt: "desc" }, take: 50 });
}

export async function listParticipants(
  actor: Actor,
  eventId: string,
  filters: { search?: string; status?: string } = {},
) {
  await requireEventRole(actor, eventId, "participants");
  return prisma.participant.findMany({
    where: {
      eventId,
      registrationStatus: filters.status && REGISTRATION_STATUSES.includes(filters.status as (typeof REGISTRATION_STATUSES)[number]) ? filters.status : undefined,
      OR: filters.search ? [
        { name: { contains: filters.search } },
        { externalRegistrationId: { contains: filters.search } },
        { email: { contains: filters.search } },
      ] : undefined,
    },
    orderBy: { name: "asc" },
    take: 500,
  });
}

export async function exportParticipants(actor: Actor, eventId: string) {
  const access = await requireEventRole(actor, eventId, "participants");
  const participants = await prisma.participant.findMany({ where: { eventId }, orderBy: { name: "asc" } });
  const rows = participants.map((participant) => ({
    name: participant.name,
    registrationId: participant.externalRegistrationId,
    email: participant.email,
    phone: participant.phone,
    affiliation: participant.affiliation,
    department: participant.department,
    year: participant.year,
    registrationStatus: participant.registrationStatus,
  }));
  await recordAudit({ organizationId: access.event.organizationId, eventId, actorId: actor.id, action: "participants.exported", entityType: "Event", entityId: eventId, after: { count: rows.length, fields: Object.keys(rows[0] ?? {}) } }, prisma);
  return participantsToCsv(rows);
}

export async function exportImportErrors(actor: Actor, batchId: string) {
  const batch = await prisma.registrationImport.findUnique({ where: { id: batchId }, include: { event: true } });
  if (!batch) notFound("Import batch not found");
  await requireEventRole(actor, batch.eventId, "participants");
  const preview = parseJson<ImportPreview>(batch.rowsJson, { headers: [], mapping: {}, rows: [], counts: { accepted: 0, duplicate: 0, invalid: 0, skipped: 0 } });
  await recordAudit({ organizationId: batch.event.organizationId, eventId: batch.eventId, actorId: actor.id, action: "registration.import_errors_exported", entityType: "RegistrationImport", entityId: batch.id }, prisma);
  return importErrorCsv(preview);
}

export async function setParticipantStatus(actor: Actor, participantId: string, status: string) {
  if (!REGISTRATION_STATUSES.includes(status as (typeof REGISTRATION_STATUSES)[number])) invalid("Invalid registration status");
  if (status === "CHECKED_IN") invalid("Use the attendance workflow for checked-in state");
  return prisma.$transaction(async (db) => {
    const participant = await db.participant.findUnique({ where: { id: participantId }, include: { event: true } });
    if (!participant) notFound("Participant not found");
    const access = await requireEventRole(actor, participant.eventId, "manage", db);
    const updated = await db.participant.update({ where: { id: participantId }, data: { registrationStatus: status } });
    await recordAudit({ organizationId: access.event.organizationId, eventId: participant.eventId, actorId: actor.id, action: "participant.status_changed", entityType: "Participant", entityId: participantId, before: { registrationStatus: participant.registrationStatus }, after: { registrationStatus: status } }, db);
    return updated;
  });
}

export async function registrationSummary(actor: Actor, eventId: string) {
  await requireEventRole(actor, eventId, "participants:summary");
  const participants = await prisma.participant.findMany({ where: { eventId }, select: { registrationStatus: true } });
  const attendance = await prisma.attendance.count({ where: { eventId, status: "CHECKED_IN" } });
  const counts = { registered: 0, cancelled: 0, waitlisted: 0, checkedIn: 0, attendanceRecords: attendance };
  for (const participant of participants) {
    if (participant.registrationStatus === "REGISTERED") counts.registered += 1;
    if (participant.registrationStatus === "CANCELLED") counts.cancelled += 1;
    if (participant.registrationStatus === "WAITLISTED") counts.waitlisted += 1;
    if (participant.registrationStatus === "CHECKED_IN") counts.checkedIn += 1;
  }
  return counts;
}

export function participantJson(row: JsonObject) {
  return row;
}

export const registrationFiltersSchema = z.object({ search: z.string().optional(), status: z.string().optional() });
