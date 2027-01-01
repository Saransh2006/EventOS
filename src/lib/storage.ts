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

async function authorizeMetadata(actor: Actor, organizationId: string, metadata: FileMetadata, db: DbClient) {
  const context = await requireOrganization(actor, organizationId, undefined, db);
  if (metadata.eventId) {
    const event = await db.event.findFirst({ where: { id: metadata.eventId, organizationId }, select: { id: true, proposalId: true } });
    if (!event) notFound("Event not found");
    const access = await requireEvent(actor, event.id, db);
    if (metadata.proposalId && event.proposalId !== metadata.proposalId) notFound("File parent does not match the event");
    const sensitive = metadata.entityType === "REGISTRATION_IMPORT" || metadata.entityType === "PARTICIPANT";
    const financial = metadata.entityType === "BUDGET" || metadata.entityType === "SPONSOR_DELIVERABLE";
    if (sensitive && !access.canManage) notFound("File not found");
    if (financial && !access.canManage && !access.canReview && !access.canViewDepartment) notFound("File not found");
    if (!sensitive && !financial && !access.canManage && !access.canReview && !access.canViewDepartment && !access.canAudit && !access.isTeamMember && !access.isEventMember) notFound("File not found");
  }
  if (metadata.proposalId) {
    const proposal = await db.eventProposal.findFirst({ where: { id: metadata.proposalId, organizationId, deletedAt: null }, select: { id: true } });
    if (!proposal) notFound("Proposal not found");
    const access = await requireProposal(actor, proposal.id, db);
    const sensitive = metadata.entityType === "REGISTRATION_IMPORT" || metadata.entityType === "PARTICIPANT";
    const financial = metadata.entityType === "BUDGET" || metadata.entityType === "SPONSOR_DELIVERABLE";
    if (sensitive && !access.canManage) notFound("File not found");
    if (financial && !access.canManage && !access.canReview) notFound("File not found");
    if (!sensitive && !financial && !access.canManage && !access.canReview && !access.canView) notFound("File not found");
  }
  if (!metadata.eventId && !metadata.proposalId && !hasOrganizationAdmin(context) && !hasOrganizationAudit(context) && !context.memberships.some((m) => m.scopeType === "DEPARTMENT" && ["DEPARTMENT_ADMIN", "AUDITOR"].includes(m.role))) {
    notFound("File not found");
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
  await authorizeMetadata(actor, organizationId, metadata, db);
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
  await authorizeMetadata(actor, organizationId, metadata, db);
  const written = await writePrivateFile(input, organizationId);
  try {
    return await createFileAsset(actor, organizationId, input, written.key, db, metadata);
  } catch (error) {
    await removePrivateFile(written.destination);
    throw error;
  }
}

async function authorizeFileRead(actor: Actor, asset: { organizationId: string; eventId: string | null; proposalId: string | null; entityType: string | null }) {
  const context = await requireOrganization(actor, asset.organizationId);
  if (asset.eventId) {
    const access = await requireEvent(actor, asset.eventId);
    if (access.event.organizationId !== asset.organizationId) notFound("File not found");
    if (asset.proposalId && access.event.proposalId !== asset.proposalId) notFound("File not found");
    if (asset.entityType === "REGISTRATION_IMPORT" || asset.entityType === "PARTICIPANT") {
      if (!access.canManage) notFound("File not found");
    } else if (asset.entityType === "BUDGET" || asset.entityType === "SPONSOR_DELIVERABLE") {
      if (!access.canManage && !access.canReview && !access.canViewDepartment) notFound("File not found");
    } else if (!access.canManage && !access.canReview && !access.canViewDepartment && !access.canAudit && !access.isTeamMember && !access.isEventMember) {
      notFound("File not found");
    }
  }
  if (asset.proposalId) {
    const access = await requireProposal(actor, asset.proposalId);
    if (access.proposal.organizationId !== asset.organizationId || !access.canView) notFound("File not found");
    if (["REGISTRATION_IMPORT", "PARTICIPANT"].includes(asset.entityType ?? "") && !access.canManage) notFound("File not found");
    if (["BUDGET", "SPONSOR_DELIVERABLE"].includes(asset.entityType ?? "") && !access.canManage && !access.canReview) notFound("File not found");
  }
  if (!asset.eventId && !asset.proposalId) {
    if (!hasOrganizationAdmin(context) && !hasOrganizationAudit(context) && !context.memberships.some((m) => m.scopeType === "DEPARTMENT" && ["DEPARTMENT_ADMIN", "AUDITOR"].includes(m.role))) notFound("File not found");
  }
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
  let canManage = false;
  let canReviewFinancial = false;
  let proposalOnly = false;
  if (query.eventId) {
    const access = await requireEvent(actor, query.eventId);
    organizationId = access.event.organizationId;
    if (query.proposalId && access.event.proposalId !== query.proposalId) notFound("File parent does not match the event");
    canManage = access.canManage;
    canReviewFinancial = access.canManage || access.canReview || access.canViewDepartment;
    if (access.isParticipant && !access.canManage && !access.canReview && !access.canViewDepartment) return [];
  } else if (query.proposalId) {
    const access = await requireProposal(actor, query.proposalId);
    organizationId = access.proposal.organizationId;
    canManage = access.canManage;
    canReviewFinancial = access.canManage || access.canReview;
    proposalOnly = true;
  } else {
    notFound("File scope is required");
  }
  const assets = await prisma.fileAsset.findMany({
    where: {
      organizationId,
      ...(proposalOnly ? { eventId: null } : query.eventId ? { eventId: query.eventId } : {}),
      ...(query.proposalId ? { proposalId: query.proposalId } : {}),
      ...(query.entityType ? { entityType: query.entityType } : {}),
      ...(query.entityId ? { entityId: query.entityId } : {}),
    },
    orderBy: { createdAt: "desc" }, take: 100,
  });
  return assets.filter((asset) => {
    if (["REGISTRATION_IMPORT", "PARTICIPANT"].includes(asset.entityType ?? "") && !canManage) return false;
    if (["BUDGET", "SPONSOR_DELIVERABLE"].includes(asset.entityType ?? "") && !canReviewFinancial) return false;
    return true;
  });
}

export function fileInputJson(asset: { id: string }): Prisma.InputJsonValue { return { fileId: asset.id }; }
