export const ROLES = [
  "PLATFORM_ADMIN",
  "ORG_ADMIN",
  "DEPARTMENT_ADMIN",
  "DEPARTMENT_COORDINATOR",
  "REVIEWER",
  "CLUB_ADMIN",
  "COORDINATOR",
  "TEAM_LEAD",
  "VOLUNTEER",
  "AUDITOR",
  "PARTICIPANT",
] as const;
export type Role = (typeof ROLES)[number];

export const SCOPE_TYPES = ["ORGANIZATION", "DEPARTMENT", "CLUB", "TEAM", "EVENT"] as const;
export type ScopeType = (typeof SCOPE_TYPES)[number];

export const PROPOSAL_STATUSES = ["DRAFT", "SUBMITTED", "CHANGES_REQUESTED", "APPROVED", "REJECTED"] as const;
export type ProposalStatus = (typeof PROPOSAL_STATUSES)[number];
export const DECISIONS = ["APPROVED", "REJECTED", "CHANGES_REQUESTED"] as const;
export type Decision = (typeof DECISIONS)[number];

export const EVENT_STATUSES = [
  "PLANNING",
  "READY",
  "REGISTRATION_OPEN",
  "REGISTRATION_CLOSED",
  "LIVE",
  "COMPLETED",
  "REPORT_PENDING",
  "CLOSED",
  "CANCELLED",
] as const;
export type EventStatus = (typeof EVENT_STATUSES)[number];

export const TASK_STATUSES = ["BACKLOG", "TODO", "IN_PROGRESS", "BLOCKED", "IN_REVIEW", "DONE", "CANCELLED"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];
export const PRIORITIES = ["LOW", "MEDIUM", "HIGH", "URGENT"] as const;
export type Priority = (typeof PRIORITIES)[number];

export const REGISTRATION_STATUSES = ["REGISTERED", "CANCELLED", "WAITLISTED", "CHECKED_IN"] as const;
export type RegistrationStatus = (typeof REGISTRATION_STATUSES)[number];
export const ATTENDANCE_METHODS = ["MANUAL", "QR", "SPREADSHEET"] as const;
export type AttendanceMethod = (typeof ATTENDANCE_METHODS)[number];

export const INCIDENT_SEVERITIES = ["LOW", "MEDIUM", "HIGH", "CRITICAL"] as const;
export type IncidentSeverity = (typeof INCIDENT_SEVERITIES)[number];
export const INCIDENT_CATEGORIES = ["TECHNICAL", "VENUE", "GUEST", "REGISTRATION", "VOLUNTEER", "SAFETY", "SCHEDULE", "LOGISTICS", "OTHER"] as const;
export const INCIDENT_STATUSES = ["OPEN", "ACKNOWLEDGED", "IN_PROGRESS", "RESOLVED", "CLOSED", "WONT_FIX"] as const;
export type IncidentStatus = (typeof INCIDENT_STATUSES)[number];

export const VERIFICATION_STATUSES = ["VERIFIED", "SELF_REPORTED", "ESTIMATED", "NOT_PROVIDED"] as const;
export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];
export const REPORT_STATUSES = ["DRAFT", "SUBMITTED", "CHANGES_REQUESTED", "ACCEPTED", "INCOMPLETE"] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];

export type Actor = { id: string; email?: string; name?: string; sessionVersion?: number };
export type JsonObject = Record<string, unknown>;

export class DomainError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: unknown;

  constructor(code: string, message: string, status = 400, details?: unknown) {
    super(message);
    this.name = "DomainError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export function notFound(message = "Record not found"): never { throw new DomainError("NOT_FOUND", message, 404); }
export function forbidden(message = "You do not have permission for this operation"): never { throw new DomainError("FORBIDDEN", message, 403); }
export function conflict(message: string): never { throw new DomainError("CONFLICT", message, 409); }
export function invalid(message: string, details?: unknown): never { throw new DomainError("VALIDATION_ERROR", message, 422, details); }

export function normalizeExternalId(value: string): string { return value.trim().toLowerCase().replace(/[^a-z0-9]/g, ""); }
export function normalizeContact(value: string): string { return value.trim().toLowerCase().replace(/[^a-z0-9+]/g, ""); }
export function normalizeName(value: string): string { return value.trim().toLowerCase().replace(/\s+/g, " "); }

export function nonNegativeInt(value: number, label: string): number {
  if (!Number.isSafeInteger(value) || value < 0) invalid(`${label} must be a non-negative integer`);
  return value;
}

export function minorUnits(value: number, label = "Amount"): number {
  if (!Number.isSafeInteger(value) || value < 0) invalid(`${label} must be a non-negative integer in minor units`);
  return value;
}

export function formatMinorUnits(value: number | null | undefined, currency = "INR"): string | null {
  if (value === null || value === undefined) return null;
  const sign = value < 0 ? "-" : "";
  const absolute = Math.abs(value);
  return `${sign}${Math.floor(absolute / 100)}.${String(absolute % 100).padStart(2, "0")} ${currency}`;
}

export function jsonSafe<T>(value: T): T { return JSON.parse(JSON.stringify(value)) as T; }
