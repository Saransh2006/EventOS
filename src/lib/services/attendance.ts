import crypto from "node:crypto";
import QRCode from "qrcode";
import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "../db";
import { recordAudit } from "../audit";
import {
  conflict,
  invalid,
  normalizeExternalId,
  notFound,
  type Actor,
  type AttendanceMethod,
} from "../domain";
import { requireEventRole, type DbClient } from "../rbac";
import { parseSpreadsheet } from "../import";
import { parseInput } from "../validation";

function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

async function checkinInternal(
  db: DbClient,
  actor: Actor,
  eventId: string,
  participantId: string,
  method: AttendanceMethod,
  checkpointKey: string,
  sessionId?: string | null,
  tokenId?: string,
) {
  const access = await requireEventRole(actor, eventId, "manage", db);
  const participant = await db.participant.findFirst({ where: { id: participantId, eventId } });
  if (!participant) notFound("Participant not found in this event");
  if (participant.registrationStatus === "CANCELLED") conflict("A cancelled registration cannot be checked in");
  if (sessionId) {
    const session = await db.session.findFirst({ where: { id: sessionId, eventId } });
    if (!session) notFound("Session not found in this event");
  }
  const checkpoint = sessionId ?? checkpointKey ?? "event";
  const existing = await db.attendance.findUnique({
    where: { eventId_participantId_checkpointKey: { eventId, participantId, checkpointKey: checkpoint } },
  });
  if (existing?.status === "CHECKED_IN") {
    if (tokenId) await db.checkinToken.update({ where: { id: tokenId }, data: { lastUsedAt: new Date() } });
    return { attendance: existing, alreadyCheckedIn: true };
  }
  if (existing) conflict("An attendance correction is required for this checkpoint");
  const attendance = await db.attendance.create({
    data: {
      eventId,
      participantId,
      sessionId: sessionId ?? null,
      checkpointKey: checkpoint,
      status: "CHECKED_IN",
      checkedInAt: new Date(),
      checkedInById: actor.id,
      method,
    },
  });
  await db.participant.update({ where: { id: participantId }, data: { registrationStatus: "CHECKED_IN" } });
  if (tokenId) await db.checkinToken.update({ where: { id: tokenId }, data: { lastUsedAt: new Date() } });
  await recordAudit({ organizationId: access.event.organizationId, eventId, actorId: actor.id, action: "attendance.checked_in", entityType: "Attendance", entityId: attendance.id, after: attendance }, db);
  return { attendance, alreadyCheckedIn: false };
}

export async function checkinParticipant(
  actor: Actor,
  eventId: string,
  input: { participantId: string; method?: AttendanceMethod; sessionId?: string; checkpointKey?: string },
) {
  const data = parseInput(z.object({ participantId: z.string().uuid(), method: z.enum(["MANUAL", "QR", "SPREADSHEET"]).default("MANUAL"), sessionId: z.string().uuid().optional(), checkpointKey: z.string().max(200).optional() }), input);
  return prisma.$transaction((db) => checkinInternal(db, actor, eventId, data.participantId, data.method, data.checkpointKey ?? "event", data.sessionId));
}

export async function correctAttendance(
  actor: Actor,
  attendanceId: string,
  input: { status: "CHECKED_IN" | "ABSENT" | "CANCELLED"; reason: string; checkedInAt?: Date },
) {
  const data = parseInput(z.object({ status: z.enum(["CHECKED_IN", "ABSENT", "CANCELLED"]), reason: z.string().trim().min(3).max(2000), checkedInAt: z.coerce.date().optional() }), input);
  return prisma.$transaction(async (db) => {
    const attendance = await db.attendance.findUnique({ where: { id: attendanceId }, include: { event: true, participant: true } });
    if (!attendance) notFound("Attendance record not found");
    const access = await requireEventRole(actor, attendance.eventId, "manage", db);
    const updated = await db.attendance.update({
      where: { id: attendanceId },
      data: {
        status: data.status,
        checkedInAt: data.status === "CHECKED_IN" ? data.checkedInAt ?? attendance.checkedInAt ?? new Date() : null,
        correctionReason: data.reason,
        correctedAt: new Date(),
        correctedById: actor.id,
      },
    });
    if (data.status === "CHECKED_IN") {
      await db.participant.update({ where: { id: attendance.participantId }, data: { registrationStatus: "CHECKED_IN" } });
    } else if (attendance.participant.registrationStatus === "CHECKED_IN") {
      const otherCheckins = await db.attendance.findFirst({
        where: { eventId: attendance.eventId, participantId: attendance.participantId, status: "CHECKED_IN", id: { not: attendanceId } },
        select: { id: true },
      });
      await db.participant.update({ where: { id: attendance.participantId }, data: { registrationStatus: otherCheckins ? "CHECKED_IN" : "REGISTERED" } });
    }
    await recordAudit({ organizationId: access.event.organizationId, eventId: attendance.eventId, actorId: actor.id, action: "attendance.corrected", entityType: "Attendance", entityId: attendanceId, before: attendance, after: updated, ipMetadata: { reason: data.reason } }, db);
    return updated;
  });
}

export async function createCheckinToken(actor: Actor, eventId: string, input: { participantId: string; sessionId?: string }) {
  const data = parseInput(z.object({ participantId: z.string().uuid(), sessionId: z.string().uuid().optional() }), input);
  return prisma.$transaction(async (db) => {
    const access = await requireEventRole(actor, eventId, "manage", db);
    const participant = await db.participant.findFirst({ where: { id: data.participantId, eventId } });
    if (!participant) notFound("Participant not found in this event");
    if (data.sessionId) {
      const session = await db.session.findFirst({ where: { id: data.sessionId, eventId } });
      if (!session) notFound("Session not found in this event");
    }
    const checkpointKey = data.sessionId ?? "event";
    await db.checkinToken.updateMany({
      where: { eventId, participantId: data.participantId, checkpointKey, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    const rawToken = crypto.randomBytes(32).toString("base64url");
    const token = await db.checkinToken.create({
      data: { eventId, participantId: data.participantId, sessionId: data.sessionId ?? null, checkpointKey, tokenHash: hashToken(rawToken) },
    });
    const qrDataUrl = await QRCode.toDataURL(`eventos://checkin/${rawToken}`, { margin: 1, width: 240 });
    await recordAudit({ organizationId: access.event.organizationId, eventId, actorId: actor.id, action: "attendance.token_created", entityType: "CheckinToken", entityId: token.id, after: { participantId: data.participantId, checkpointKey } }, db);
    return { token, rawToken, qrDataUrl };
  });
}

export async function scanCheckinToken(actor: Actor, rawToken: string) {
  if (rawToken.length < 20) invalid("Check-in token is invalid");
  return prisma.$transaction(async (db) => {
    const token = await db.checkinToken.findFirst({ where: { tokenHash: hashToken(rawToken), revokedAt: null } });
    if (!token) invalid("Check-in token is invalid or revoked");
    const result = await checkinInternal(db, actor, token.eventId, token.participantId, "QR", token.checkpointKey, token.sessionId, token.id);
    return { ...result, token };
  });
}

export async function revokeCheckinToken(actor: Actor, tokenId: string) {
  return prisma.$transaction(async (db) => {
    const token = await db.checkinToken.findUnique({ where: { id: tokenId }, include: { event: true } });
    if (!token) notFound("Check-in token not found");
    const access = await requireEventRole(actor, token.eventId, "manage", db);
    const updated = await db.checkinToken.update({ where: { id: tokenId }, data: { revokedAt: new Date() } });
    await recordAudit({ organizationId: access.event.organizationId, eventId: token.eventId, actorId: actor.id, action: "attendance.token_revoked", entityType: "CheckinToken", entityId: tokenId, before: { revokedAt: token.revokedAt }, after: { revokedAt: updated.revokedAt } }, db);
    return updated;
  });
}

export async function importAttendanceSpreadsheet(
  actor: Actor,
  eventId: string,
  input: { buffer: Buffer; filename: string },
) {
  const parsed = parseSpreadsheet(input.buffer, input.filename);
  return prisma.$transaction(async (db) => {
    const access = await requireEventRole(actor, eventId, "manage", db);
    const participants = await db.participant.findMany({ where: { eventId } });
    const byRegistration = new Map(participants.map((participant) => [participant.externalRegistrationKey, participant]));
    const summary = { checkedIn: 0, alreadyCheckedIn: 0, invalid: 0, errors: [] as string[] };
    for (let index = 0; index < parsed.rows.length; index += 1) {
      const row = parsed.rows[index];
      const registrationId = String(row.registrationId ?? row["Registration ID"] ?? row["Reg ID"] ?? row.id ?? "").trim();
      const participant = byRegistration.get(normalizeExternalId(registrationId));
      if (!participant) {
        summary.invalid += 1;
        summary.errors.push(`Row ${index + 2}: registration identifier not found`);
        continue;
      }
      const result = await checkinInternal(db, actor, eventId, participant.id, "SPREADSHEET", "event");
      if (result.alreadyCheckedIn) summary.alreadyCheckedIn += 1;
      else summary.checkedIn += 1;
    }
    await recordAudit({ organizationId: access.event.organizationId, eventId, actorId: actor.id, action: "attendance.spreadsheet_imported", entityType: "Event", entityId: eventId, after: summary }, db);
    return summary;
  });
}

export async function listAttendance(actor: Actor, eventId: string) {
  await requireEventRole(actor, eventId, "participants");
  return prisma.attendance.findMany({
    where: { eventId },
    include: { participant: true, session: true },
    orderBy: { createdAt: "desc" },
    take: 500,
  });
}

export async function attendanceSummary(actor: Actor, eventId: string) {
  await requireEventRole(actor, eventId, "participants:summary");
  const records = await prisma.attendance.findMany({ where: { eventId }, select: { participantId: true, status: true, checkpointKey: true } });
  const checkedInParticipants = new Set(records.filter((record) => record.status === "CHECKED_IN").map((record) => record.participantId));
  const checkpoints = new Set(records.map((record) => record.checkpointKey));
  return { checkedIn: checkedInParticipants.size, checkpoints: checkpoints.size, records: records.length };
}

export type AttendancePrisma = Prisma.TransactionClient;
