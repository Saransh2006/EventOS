import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "./db";
import { jsonSafe } from "./domain";

export type DbClient = Prisma.TransactionClient;

type AuditInput = {
  organizationId: string;
  actorId?: string | null;
  eventId?: string | null;
  action: string;
  entityType: string;
  entityId: string;
  before?: unknown;
  after?: unknown;
  ipMetadata?: unknown;
};

type NotificationInput = {
  recipientUserId: string;
  organizationId: string;
  eventId?: string | null;
  proposalId?: string | null;
  type: string;
  title: string;
  body: string;
};

const SENSITIVE_AUDIT_KEYS = new Set([
  "password", "passwordhash", "resettokenhash", "resettokenexpires", "tokenhash", "rawtoken",
  "devreseturl", "storagekey", "email", "phone", "contact", "contactemail", "sessionversion",
  "authorization", "cookie", "secret", "apikey", "privatekey",
]);

function sensitiveAuditKey(key: string) {
  return SENSITIVE_AUDIT_KEYS.has(key.toLowerCase().replace(/[^a-z0-9]/g, ""));
}

function sanitizeAuditValue(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (value instanceof Date) return value.toISOString();
  if (depth > 8) return "[truncated]";
  if (Array.isArray(value)) return value.map((item) => sanitizeAuditValue(item, depth + 1));
  if (typeof value === "object") {
    const result: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (sensitiveAuditKey(key) || item === undefined || typeof item === "function") continue;
      result[key] = sanitizeAuditValue(item, depth + 1);
    }
    return result;
  }
  return value;
}

function json(value: unknown): Prisma.InputJsonValue {
  return jsonSafe(sanitizeAuditValue(value)) as Prisma.InputJsonValue;
}

/** Write a sanitized audit record in the same transaction as the business mutation. */
export async function recordAudit(input: AuditInput, db: DbClient = prisma) {
  return db.auditEvent.create({
    data: {
      organizationId: input.organizationId,
      actorId: input.actorId,
      eventId: input.eventId,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId,
      beforeJson: input.before === undefined ? undefined : json(input.before),
      afterJson: input.after === undefined ? undefined : json(input.after),
      ipMetadata: input.ipMetadata === undefined ? undefined : json(input.ipMetadata),
    },
  });
}

export async function createNotification(input: NotificationInput, db: DbClient = prisma) {
  return db.notification.create({
    data: {
      recipientUserId: input.recipientUserId,
      organizationId: input.organizationId,
      eventId: input.eventId,
      proposalId: input.proposalId,
      type: input.type,
      title: input.title,
      body: input.body,
    },
  });
}
