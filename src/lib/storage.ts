import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "./db";
import { recordAudit } from "./audit";
import { invalid, notFound, type Actor } from "./domain";
import { hasOrganizationAudit, hasOrganizationAdmin, requireEvent, requireOrganization, requireProposal, type DbClient } from "./rbac";

const STORAGE_ROOT = path.resolve(process.env.STORAGE_ROOT ?? "storage");
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set([
  "text/csv", "text/plain", "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/pdf", "image/png", "image/jpeg", "image/webp",
]);
const ALLOWED_EXTENSIONS = new Set([".csv", ".txt", ".xls", ".xlsx", ".pdf", ".png", ".jpg", ".jpeg", ".webp"]);

export type FileMetadata = {
  eventId?: string | null;
  proposalId?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  claimKey?: string | null;
};

type FileInput = { buffer: Buffer; filename: string; mimeType: string };

function assertOrganizationKey(organizationId: string) {
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(organizationId)) invalid("Invalid organization storage scope");
}

function extensionFor(filename: string, mimeType: string): string {
  const extension = path.extname(filename).toLowerCase().replace(/[^a-z0-9.]/g, "");
  if (extension) return extension;
  if (mimeType.includes("sheet")) return ".xlsx";
  if (mimeType === "text/csv" || mimeType === "text/plain") return ".csv";
  if (mimeType === "application/pdf") return ".pdf";
  return ".bin";
}

function validateSignature(buffer: Buffer, filename: string, mimeType: string) {
  const extension = path.extname(filename).toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(extension)) invalid("File extension is not allowed");
  if (mimeType === "application/pdf" && (extension !== ".pdf" || buffer.subarray(0, 4).toString() !== "%PDF")) invalid("PDF file signature or extension is invalid");
  if (mimeType === "image/png" && (extension !== ".png" || !buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])))) invalid("PNG file signature or extension is invalid");
  if (mimeType === "image/jpeg" && (![".jpg", ".jpeg"].includes(extension) || buffer[0] !== 0xff || buffer[1] !== 0xd8)) invalid("JPEG file signature or extension is invalid");
  if (mimeType === "image/webp" && (extension !== ".webp" || buffer.subarray(0, 4).toString() !== "RIFF" || buffer.subarray(8, 12).toString() !== "WEBP")) invalid("WebP file signature or extension is invalid");
  if ([".xlsx", ".xls"].includes(extension) && buffer[0] !== 0x50 && buffer[0] !== 0xd0) invalid("Spreadsheet file signature is invalid");
  if ((mimeType === "text/csv" || mimeType === "text/plain") && (extension !== ".csv" && extension !== ".txt")) invalid("Text file extension is invalid");
  if ((mimeType === "text/csv" || mimeType === "text/plain") && buffer.includes(0)) invalid("CSV file must be text");
}

/** Write bytes outside a database transaction; the caller links metadata afterward. */
export async function writePrivateFile(input: FileInput, organizationId: string) {
  assertOrganizationKey(organizationId);
  if (input.buffer.byteLength === 0 || input.buffer.byteLength > MAX_FILE_BYTES) invalid("File is empty or exceeds the 10 MB limit");
  if (!ALLOWED_MIME_TYPES.has(input.mimeType)) invalid("File type is not allowed");
  validateSignature(input.buffer, input.filename, input.mimeType);
  const key = `${organizationId}/${crypto.randomUUID()}${extensionFor(input.filename, input.mimeType)}`;
  const destination = path.join(STORAGE_ROOT, key);
  await fs.mkdir(path.dirname(destination), { recursive: true, mode: 0o700 });
  await fs.writeFile(destination, input.buffer, { flag: "wx", mode: 0o600 });
  return { key, destination };
}

export async function removePrivateFile(destination: string) {
  if (!destination.startsWith(`${STORAGE_ROOT}${path.sep}`)) return;
  await fs.rm(destination, { force: true }).catch(() => undefined);
}

const FILE_ENTITY_TYPES = new Set([
  "PROPOSAL", "TASK", "INCIDENT", "REPORT", "METRIC", "OUTCOME",
  "REGISTRATION_IMPORT", "PARTICIPANT", "BUDGET", "SPONSOR_DELIVERABLE", "ORGANIZATION",
]);
const SENSITIVE_FILE_TYPES = new Set(["REGISTRATION_IMPORT", "PARTICIPANT"]);
const FINANCIAL_FILE_TYPES = new Set(["BUDGET", "SPONSOR_DELIVERABLE"]);
const EVENT_LEVEL_FILE_TYPES = new Set(["REPORT", "METRIC", "OUTCOME"]);

type FileMetadataMode = "write" | "read";

/** Resolve the database parent instead of trusting a browser-supplied label. */
async function validateEntityParent(
  db: DbClient,
  organizationId: string,
  metadata: FileMetadata,
  event: { proposalId: string | null } | null,
) {
  const entityType = metadata.entityType ?? null;
  const entityId = metadata.entityId ?? null;
  if (!entityType) {
    // Scoped files must have an explicit, allowlisted classification. This
    // prevents an unlabelled sensitive upload from becoming a generic file.
    if (metadata.eventId || metadata.proposalId || entityId) notFound("File entity type is required");
    return;
  }
  if (!FILE_ENTITY_TYPES.has(entityType)) notFound("File not found");
  if (entityType === "ORGANIZATION") {
    if (metadata.eventId || metadata.proposalId || entityId !== organizationId) notFound("File parent does not match the organization");
    return;
  }
  if (entityType === "PROPOSAL") {
    const proposalId = metadata.proposalId ?? event?.proposalId ?? null;
    if (!proposalId || entityId !== proposalId) notFound("File parent does not match the proposal");
    return;
  }
  if (!metadata.eventId) notFound("File parent does not match the event");
  if (!entityId) {
    // The reporting UI intentionally supports event-level evidence without a
    // report/metric row. Other entity types always need a concrete parent.
    if (EVENT_LEVEL_FILE_TYPES.has(entityType)) return;
    notFound("File entity is required");
  }
  if (entityType === "OUTCOME") notFound("File parent does not match the outcome");

  let parent: { id: string } | null = null;
  if (entityType === "TASK") parent = await db.task.findFirst({ where: { id: entityId, eventId: metadata.eventId }, select: { id: true } });
  else if (entityType === "INCIDENT") parent = await db.incident.findFirst({ where: { id: entityId, eventId: metadata.eventId }, select: { id: true } });
  else if (entityType === "REPORT") parent = await db.eventReport.findFirst({ where: { id: entityId, eventId: metadata.eventId }, select: { id: true } });
  else if (entityType === "METRIC") parent = await db.impactMetric.findFirst({ where: { id: entityId, eventId: metadata.eventId }, select: { id: true } });
  else if (entityType === "REGISTRATION_IMPORT") parent = await db.registrationImport.findFirst({ where: { id: entityId, eventId: metadata.eventId }, select: { id: true } });
  else if (entityType === "PARTICIPANT") parent = await db.participant.findFirst({ where: { id: entityId, eventId: metadata.eventId }, select: { id: true } });
  else if (entityType === "BUDGET") parent = await db.budgetItem.findFirst({ where: { id: entityId, eventId: metadata.eventId }, select: { id: true } });
  else if (entityType === "SPONSOR_DELIVERABLE") parent = await db.sponsorDeliverable.findFirst({ where: { id: entityId, sponsor: { eventId: metadata.eventId } }, select: { id: true } });
  if (!parent) notFound("File parent does not match the event");
}

async function authorizeMetadata(actor: Actor, organizationId: string, metadata: FileMetadata, db: DbClient, mode: FileMetadataMode) {
  const context = await requireOrganization(actor, organizationId, undefined, db);
  const entityType = metadata.entityType ?? null;
  if (entityType && !FILE_ENTITY_TYPES.has(entityType)) notFound("File not found");
  let event: { id: string; proposalId: string | null } | null = null;
  let eventAccess: Awaited<ReturnType<typeof requireEvent>> | null = null;
  if (metadata.eventId) {
    event = await db.event.findFirst({ where: { id: metadata.eventId, organizationId }, select: { id: true, proposalId: true } });
    if (!event) notFound("Event not found");
    if (metadata.proposalId && event.proposalId !== metadata.proposalId) notFound("File parent does not match the event");
    eventAccess = await requireEvent(actor, event.id, db);
    if (eventAccess.event.organizationId !== organizationId) notFound("File not found");
  }
  let proposalAccess: Awaited<ReturnType<typeof requireProposal>> | null = null;
  if (metadata.proposalId) {
    const proposal = await db.eventProposal.findFirst({ where: { id: metadata.proposalId, organizationId, deletedAt: null }, select: { id: true } });
    if (!proposal) notFound("Proposal not found");
    proposalAccess = await requireProposal(actor, proposal.id, db);
    if (proposalAccess.proposal.organizationId !== organizationId) notFound("File not found");
  }
  await validateEntityParent(db, organizationId, metadata, event);

  if (!metadata.eventId && !metadata.proposalId) {
    const canRead = hasOrganizationAdmin(context) || hasOrganizationAudit(context) || context.memberships.some((m) => m.scopeType === "DEPARTMENT" && ["DEPARTMENT_ADMIN", "AUDITOR"].includes(m.role));
    const canWrite = hasOrganizationAdmin(context) || context.memberships.some((m) => m.scopeType === "DEPARTMENT" && m.role === "DEPARTMENT_ADMIN");
    if (mode === "write" ? !canWrite : !canRead) notFound("File not found");
    return context;
  }

  if (eventAccess) {
    if (mode === "write") {
      // Evidence uploads are writes, not read-only event participation.
      if (!eventAccess.canManage) notFound("File not found");
    } else if (SENSITIVE_FILE_TYPES.has(entityType ?? "")) {
      if (!eventAccess.canManage) notFound("File not found");
    } else if (FINANCIAL_FILE_TYPES.has(entityType ?? "")) {
      if (!eventAccess.canManage && !eventAccess.canReview && !eventAccess.canViewDepartment) notFound("File not found");
    } else {
      const canReadOperationalFile = eventAccess.canAudit || eventAccess.isTeamMember || (eventAccess.isEventMember && !eventAccess.isParticipant);
      if (!canReadOperationalFile) notFound("File not found");
    }
  }
  if (proposalAccess) {
    if (mode === "write") {
      if (!proposalAccess.canManage && !proposalAccess.canReview) notFound("File not found");
    } else if (SENSITIVE_FILE_TYPES.has(entityType ?? "")) {
      if (!proposalAccess.canManage) notFound("File not found");
    } else if (FINANCIAL_FILE_TYPES.has(entityType ?? "") && !proposalAccess.canManage && !proposalAccess.canReview) {
      notFound("File not found");
    }
  }
  return context;
}

export async function createFileAsset(
  actor: Actor,
  organizationId: string,
  input: FileInput,
  key: string,
  db: DbClient = prisma,
  metadata: FileMetadata = {},
) {
  assertOrganizationKey(organizationId);
  if (!key.startsWith(`${organizationId}/`)) invalid("File storage key does not belong to this organization");
  await authorizeMetadata(actor, organizationId, metadata, db, "write");
  const asset = await db.fileAsset.create({
    data: {
      organizationId,
      storageKey: key,
      originalFilename: path.basename(input.filename).slice(0, 255),
      mimeType: input.mimeType,
      sizeBytes: input.buffer.byteLength,
      uploadedById: actor.id,
      ...metadata,
    },
  });
  await recordAudit({ organizationId, eventId: metadata.eventId, actorId: actor.id, action: "file.uploaded", entityType: "FileAsset", entityId: asset.id, after: { ...asset, storageKey: undefined } }, db);
  return asset;
}

/** Convenience for non-transactional uploads. Transactional callers should use the two functions above. */
export async function storePrivateFile(actor: Actor, organizationId: string, input: FileInput, db: DbClient = prisma, metadata: FileMetadata = {}) {
  // Authorize before writing bytes; createFileAsset repeats the check inside
  // the caller's transaction for the final metadata link.
  await authorizeMetadata(actor, organizationId, metadata, db, "write");
  const written = await writePrivateFile(input, organizationId);
  try {
    return await createFileAsset(actor, organizationId, input, written.key, db, metadata);
  } catch (error) {
    await removePrivateFile(written.destination);
    throw error;
  }
}

async function authorizeFileRead(actor: Actor, asset: { organizationId: string; eventId: string | null; proposalId: string | null; entityType: string | null; entityId: string | null }) {
  await authorizeMetadata(actor, asset.organizationId, {
    eventId: asset.eventId,
    proposalId: asset.proposalId,
    entityType: asset.entityType,
    entityId: asset.entityId,
  }, prisma, "read");
}

export async function readPrivateFile(actor: Actor, assetId: string) {
  const asset = await prisma.fileAsset.findUnique({ where: { id: assetId } });
  if (!asset) notFound("File not found");
  await authorizeFileRead(actor, asset);
  const destination = path.resolve(STORAGE_ROOT, asset.storageKey);
  if (!destination.startsWith(`${STORAGE_ROOT}${path.sep}`)) notFound("File not found");
  let buffer: Buffer;
  try { buffer = await fs.readFile(destination); } catch { notFound("File not found"); }
  await recordAudit({ organizationId: asset.organizationId, eventId: asset.eventId, actorId: actor.id, action: "file.downloaded", entityType: "FileAsset", entityId: asset.id }, prisma);
  return { asset, buffer, contentType: asset.mimeType };
}

export async function listFiles(actor: Actor, query: { eventId?: string; proposalId?: string; entityType?: string; entityId?: string }) {
  // An unscoped file list is never returned to a browser caller.
  if (!query.eventId && !query.proposalId) return [];
  let organizationId: string;
  if (query.eventId) {
    const access = await requireEvent(actor, query.eventId);
    organizationId = access.event.organizationId;
    if (query.proposalId && access.event.proposalId !== query.proposalId) notFound("File parent does not match the event");
  } else if (query.proposalId) {
    const access = await requireProposal(actor, query.proposalId);
    organizationId = access.proposal.organizationId;
  } else {
    notFound("File scope is required");
  }
  const assets = await prisma.fileAsset.findMany({
    where: {
      organizationId,
      ...(!query.eventId ? { eventId: null } : { eventId: query.eventId }),
      ...(query.proposalId ? { proposalId: query.proposalId } : {}),
      ...(query.entityType ? { entityType: query.entityType } : {}),
      ...(query.entityId ? { entityId: query.entityId } : {}),
    },
    orderBy: { createdAt: "desc" }, take: 100,
  });
  const visible = [];
  for (const asset of assets) {
    try {
      // Listing and downloading must make exactly the same authorization
      // decision, including entity parent and participant/financial scope.
      await authorizeFileRead(actor, asset);
      visible.push(asset);
    } catch { /* Do not disclose records outside the caller's scope. */ }
  }
  return visible;
}

export function fileInputJson(asset: { id: string }): Prisma.InputJsonValue { return { fileId: asset.id }; }
