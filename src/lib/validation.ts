import { z } from "zod";
import { invalid } from "./domain";
import {
  DECISIONS,
  INCIDENT_CATEGORIES,
  INCIDENT_SEVERITIES,
  INCIDENT_STATUSES,
  PRIORITIES,
  REGISTRATION_STATUSES,
  REPORT_STATUSES,
  ROLES,
  SCOPE_TYPES,
  TASK_STATUSES,
  VERIFICATION_STATUSES,
} from "./domain";

const text = (max = 5000) => z.string().trim().max(max).default("");
const nullableDate = z.preprocess(
  (value) => (value === "" || value === null || value === undefined ? null : value),
  z.coerce.date().nullable().optional(),
);
const nullableInt = z.preprocess(
  (value) => (value === "" || value === null || value === undefined ? null : Number(value)),
  z.number().int().nonnegative().nullable().optional(),
);

/** Parse at the service boundary and expose one consistent API error shape. */
export function parseInput<S extends z.ZodTypeAny>(schema: S, input: unknown): z.infer<S> {
  const result = schema.safeParse(input);
  if (!result.success) invalid("Validation failed", result.error.issues);
  return result.data;
}

export const proposalDraftSchema = z.object({
  title: z.string().trim().min(1, "Event title is required").max(200),
  summary: text(),
  description: text(20_000),
  objectives: text(20_000),
  eventType: text(100).default("Other"),
  proposedStartAt: nullableDate,
  proposedEndAt: nullableDate,
  venue: text(500),
  organizer: text(500),
  targetAudience: text(2000),
  expectedAttendance: z.coerce.number().int().nonnegative().default(0),
  capacity: nullableInt,
  eligibility: text(2000),
  benefits: text(10_000),
  learningOutcomes: text(10_000),
  agendaJson: z.unknown().optional(),
  guestsJson: z.unknown().optional(),
  sponsorsJson: z.unknown().optional(),
  budgetJson: z.unknown().optional(),
  resourcesRequested: text(10_000),
  institutionalBenefits: text(10_000),
  riskLogistics: text(10_000),
  declarationJson: z.unknown().optional(),
});

export const proposalSubmissionSchema = proposalDraftSchema.superRefine((value, ctx) => {
  const required: Array<[keyof typeof value, string]> = [
    ["summary", "Summary"],
    ["description", "Description"],
    ["objectives", "Objectives"],
    ["venue", "Venue"],
    ["organizer", "Organizer"],
    ["targetAudience", "Target audience"],
    ["eligibility", "Participant eligibility"],
    ["resourcesRequested", "Requested college resources"],
    ["institutionalBenefits", "Expected institutional benefits"],
    ["riskLogistics", "Risk and logistics plan"],
  ];
  for (const [key, label] of required) {
    if (!String(value[key] ?? "").trim()) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: [key], message: `${label} is required` });
    }
  }
  if (!value.benefits.trim() && !value.learningOutcomes.trim()) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["learningOutcomes"],
      message: "Record at least one student benefit or learning outcome",
    });
  }
  if (value.proposedStartAt && value.proposedEndAt && value.proposedEndAt <= value.proposedStartAt) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["proposedEndAt"],
      message: "End time must be after the proposed start time",
    });
  }
});

export const organizationSchema = z.object({
  name: z.string().trim().min(2).max(200),
  slug: z.string().trim().min(2).max(80).regex(/^[a-z0-9-]+$/),
  timezone: z.string().trim().min(1).default("Asia/Kolkata"),
  contactEmail: z.union([z.literal(""), z.string().trim().email()]).optional(),
});

export const membershipSchema = z.object({
  userId: z.string().uuid(),
  scopeType: z.enum(SCOPE_TYPES),
  scopeId: z.string().min(1),
  role: z.enum(ROLES),
});

export const participantRowSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(200),
  registrationId: z.string().trim().min(1, "Registration identifier is required").max(200),
  email: z.union([z.literal(""), z.string().trim().email("Invalid email")]).optional().default(""),
  phone: z.string().trim().max(50).optional().default(""),
  affiliation: z.string().trim().max(300).optional().default(""),
  department: z.string().trim().max(200).optional().default(""),
  year: z.string().trim().max(50).optional().default(""),
  registrationStatus: z.enum(REGISTRATION_STATUSES).default("REGISTERED"),
});

export const importMappingSchema = z.record(z.string().min(1)).refine(
  (mapping) => Boolean(mapping.name && mapping.registrationId),
  { message: "Map name and registrationId columns" },
);

export const taskSchema = z.object({
  title: z.string().trim().min(1).max(300),
  description: z.string().trim().max(10_000).optional().default(""),
  teamId: z.string().uuid().nullable().optional(),
  assigneeId: z.string().uuid().nullable().optional(),
  priority: z.enum(PRIORITIES).default("MEDIUM"),
  status: z.enum(TASK_STATUSES).default("TODO"),
  dueAt: nullableDate,
  sourceMeetingId: z.string().uuid().nullable().optional(),
});

export const taskStatusSchema = z.object({
  status: z.enum(TASK_STATUSES),
  note: z.string().trim().max(2000).optional().default(""),
});

export const meetingSchema = z.object({
  title: z.string().trim().min(1).max(300),
  meetingAt: z.coerce.date(),
  location: z.string().trim().max(500).optional().default(""),
  agenda: z.string().trim().max(10_000).optional().default(""),
  notes: z.string().trim().max(20_000).optional().default(""),
  decisions: z.string().trim().max(20_000).optional().default(""),
  attendeeIds: z.array(z.string().uuid()).default([]),
});

export const actionItemSchema = z.object({
  decisionText: z.string().trim().min(1).max(5000),
  title: z.string().trim().min(1).max(300),
  ownerId: z.string().uuid().nullable().optional(),
  dueAt: nullableDate,
});

export const scheduleSchema = z.object({
  title: z.string().trim().min(1).max(300),
  plannedStartAt: z.coerce.date(),
  plannedEndAt: z.coerce.date(),
  location: z.string().trim().max(500).optional().default(""),
  ownerId: z.string().uuid().nullable().optional(),
  sequence: z.coerce.number().int().nonnegative().default(0),
}).refine((value) => value.plannedEndAt > value.plannedStartAt, {
  message: "Planned end must be after planned start",
  path: ["plannedEndAt"],
});

export const actualScheduleSchema = z.object({
  actualStartAt: nullableDate,
  actualEndAt: nullableDate,
  status: z.enum(["PLANNED", "IN_PROGRESS", "COMPLETED", "CANCELLED"]).default("PLANNED"),
}).refine((value) => !value.actualStartAt || !value.actualEndAt || value.actualEndAt >= value.actualStartAt, {
  message: "Actual end cannot be before actual start",
  path: ["actualEndAt"],
});

export const incidentSchema = z.object({
  title: z.string().trim().min(1).max(300),
  description: z.string().trim().min(1).max(20_000),
  category: z.enum(INCIDENT_CATEGORIES),
  severity: z.enum(INCIDENT_SEVERITIES),
  assignedToId: z.string().uuid().nullable().optional(),
});

export const incidentUpdateSchema = z.object({
  status: z.enum(INCIDENT_STATUSES),
  assignedToId: z.string().uuid().nullable().optional(),
  resolutionNotes: z.string().trim().max(20_000).optional().default(""),
  closureException: z.string().trim().max(2000).optional().default(""),
}).superRefine((value, ctx) => {
  if (["RESOLVED", "CLOSED", "WONT_FIX"].includes(value.status) && !value.resolutionNotes.trim() && !value.closureException.trim()) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: value.status === "WONT_FIX" ? ["closureException"] : ["resolutionNotes"],
      message: value.status === "WONT_FIX" ? "A reason is required for WONT_FIX" : "Resolution notes or an approved exception reason are required",
    });
  }
});

export const budgetSchema = z.object({
  itemType: z.enum(["ESTIMATE", "ACTUAL"]),
  category: z.string().trim().min(1).max(100),
  description: z.string().trim().min(1).max(500),
  amountMinor: z.coerce.number().int().nonnegative(),
  currency: z.string().trim().length(3).transform((value) => value.toUpperCase()),
  entryDate: nullableDate,
  evidenceFileId: z.string().uuid().nullable().optional(),
});

export const sponsorSchema = z.object({
  name: z.string().trim().min(1).max(300),
  contact: z.string().trim().max(500).optional().default(""),
  contributionType: z.enum(["CASH", "IN_KIND", "OTHER"]),
  committedValueMinor: nullableInt,
  receivedValueMinor: nullableInt,
  inKindValueMinor: nullableInt,
  currency: z.string().trim().length(3).default("INR").transform((value) => value.toUpperCase()),
  inKindDescription: z.string().trim().max(5000).optional().default(""),
  agreedBenefits: z.string().trim().max(10_000).optional().default(""),
});

export const metricSchema = z.object({
  metricKey: z.string().trim().min(1).max(100).regex(/^[a-z0-9_.-]+$/),
  label: z.string().trim().min(1).max(300),
  plannedValue: nullableInt,
  actualValue: nullableInt,
  unit: z.string().trim().min(1).max(100),
  source: z.string().trim().max(1000).optional().default(""),
  verificationStatus: z.enum(VERIFICATION_STATUSES).default("NOT_PROVIDED"),
  notes: z.string().trim().max(10_000).optional().default(""),
});

export const reportSchema = z.object({
  narrative: z.object({
    eventSummary: z.string().trim().max(20_000).default(""),
    outcomes: z.string().trim().max(20_000).default(""),
    learningBenefits: z.string().trim().max(20_000).default(""),
    feedbackSummary: z.string().trim().max(20_000).default(""),
    lessonsLearned: z.string().trim().max(20_000).default(""),
  }),
});

export const reportReviewSchema = z.object({
  decision: z.enum(["ACCEPTED", "CHANGES_REQUESTED", "INCOMPLETE"]),
  comments: z.string().trim().max(10_000).optional().default(""),
});

export const decisionSchema = z.object({
  decision: z.enum(DECISIONS),
  comments: z.string().trim().max(10_000).optional().default(""),
}).superRefine((value, ctx) => {
  if (value.decision !== "APPROVED" && !value.comments.trim()) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["comments"], message: "A reason is required" });
  }
});

export const passwordResetSchema = z.object({
  email: z.string().trim().email().transform((value) => value.toLowerCase()),
});

export const resetPasswordSchema = z.object({
  token: z.string().min(20),
  password: z.string().min(12).max(200),
});
