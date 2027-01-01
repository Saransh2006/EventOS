import { invalid, type Actor } from "./domain";
import { storePrivateFile } from "./storage";
import {
  createClub,
  createDepartment,
  createMembership,
  createOrganization,
  deactivateUser,
  inviteUser,
  acceptInvitation,
  requestPasswordReset,
  resetPassword,
  setMembershipStatus,
} from "./services/identity";
import { activateEvent, addProposalComment, createProposal, reviewProposal, submitProposal, updateProposal } from "./services/proposals";
import { addTeamMember, createMeeting, createTask, createTeam, updateTaskStatus } from "./services/planning";
import { commitRegistrationImport, previewRegistrationImport, remapRegistrationImport, setParticipantStatus } from "./services/registrations";
import { checkinParticipant, correctAttendance, createCheckinToken, importAttendanceSpreadsheet, revokeCheckinToken, scanCheckinToken } from "./services/attendance";
import { createIncident, createScheduleItem, createSession, updateIncident, updateScheduleActual } from "./services/operations";
import { createBudgetItem, createSponsor, createSponsorDeliverable, updateSponsorDeliverable } from "./services/finance";
import { closeEvent, reviewReport, saveReportDraft, submitReport, upsertImpactMetric } from "./services/reporting";
import { markAllNotificationsRead, markNotificationRead } from "./services/notifications";
import { updateEventStatus } from "./services/events";

const OPTIONAL_NULL_FIELDS = new Set([
  "proposedStartAt", "proposedEndAt", "capacity", "entryDate", "dueAt", "actualStartAt", "actualEndAt",
  "assignedToId", "ownerId", "assigneeId", "teamId", "sessionId", "evidenceFileId", "leadUserId",
  "committedValue", "receivedValue", "inKindValue", "plannedValue", "actualValue", "waiverApprovedById",
]);

function setNested(target: Record<string, unknown>, key: string, value: unknown) {
  const parts = key.split(".");
  if (parts.some((part) => !part || ["__proto__", "prototype", "constructor"].includes(part))) invalid("Invalid form field name");
  let cursor = target;
  for (const part of parts.slice(0, -1)) {
    const next = cursor[part];
    if (!next || typeof next !== "object" || Array.isArray(next)) cursor[part] = {};
    cursor = cursor[part] as Record<string, unknown>;
  }
  cursor[parts[parts.length - 1]] = value;
}

async function decodeForm(formData: FormData): Promise<Record<string, unknown>> {
  const output: Record<string, unknown> = {};
  for (const key of new Set(formData.keys())) {
    if (key.startsWith("__")) continue;
    const values = formData.getAll(key);
    if (key === "attendeeIds") {
      output[key] = values;
      continue;
    }
    const value = values.length > 1 ? values : values[0];
    let decoded: unknown = value;
    if (typeof value !== "string") {
      const file = value as File;
      const buffer = Buffer.from(await file.arrayBuffer());
      const extension = file.name.split(".").pop()?.toLowerCase();
      const mimeType = file.type || (extension === "csv" ? "text/csv" : extension === "xlsx" ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" : "application/octet-stream");
      decoded = { buffer, filename: file.name, mimeType };
    } else if (key.endsWith("Json")) {
      if (!value.trim()) continue;
      try { decoded = JSON.parse(value); } catch { invalid(`${key} must contain valid JSON`); }
    } else if (key.includes(".")) {
      setNested(output, key, value);
      continue;
    }
    if (decoded === "" && OPTIONAL_NULL_FIELDS.has(key)) decoded = null;
    output[key] = decoded;
  }
  return output;
}

function fileInput(data: Record<string, unknown>) {
  const file = data.file as { buffer?: Buffer; filename?: string; mimeType?: string } | undefined;
  if (!file?.buffer || !file.filename || !file.mimeType) invalid("Choose a file to upload");
  return { buffer: file.buffer, filename: file.filename, mimeType: file.mimeType };
}

function moneyToMinor(value: unknown, label: string): number {
  if (value === null || value === undefined || value === "") return null as unknown as number;
  const text = String(value).trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(text)) invalid(`${label} must be a non-negative amount with at most two decimal places`);
  const [whole, fraction = ""] = text.split(".");
  const minor = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (!Number.isSafeInteger(minor)) invalid(`${label} is too large`);
  return minor;
}

function withMoney(data: Record<string, unknown>, fields: Array<[string, string]>) {
  const result = { ...data };
  for (const [source, target] of fields) {
    if (source in result) {
      result[target] = moneyToMinor(result[source], target);
      delete result[source];
    }
  }
  return result;
}

function requiredString(data: Record<string, unknown>, key: string): string {
  const value = data[key];
  if (typeof value !== "string" || !value) invalid(`${key} is required`);
  return value;
}

function columnMapping(data: Record<string, unknown>): Record<string, string> {
  const value = data.mapping;
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid("Invalid column mapping");
  return value as Record<string, string>;
}

function optionalString(data: Record<string, unknown>, key: string): string | undefined {
  const value = data[key];
  return value === undefined || value === null || value === "" ? undefined : String(value);
}

function optionalDate(data: Record<string, unknown>, key: string): Date | undefined {
  const value = optionalString(data, key);
  return value ? new Date(value) : undefined;
}

export type MutationResult = { message: string; redirectTo?: string; [key: string]: unknown };

/** Allowlisted form actions. Every protected action reaches a domain service
 * which performs its own session, tenant, and capability checks. */
export async function executeMutation(actor: Actor, action: string, formData: FormData): Promise<MutationResult> {
  const data = await decodeForm(formData);
  switch (action) {
    case "organization.create": {
      const organization = await createOrganization(actor, data);
      return { message: "Organization created", redirectTo: `/admin?organization=${organization.id}` };
    }
    case "department.create": {
      const department = await createDepartment(actor, requiredString(data, "organizationId"), data);
      return { message: "Department created", redirectTo: `/admin?organization=${requiredString(data, "organizationId")}` };
    }
    case "club.create": {
      const club = await createClub(actor, requiredString(data, "organizationId"), data);
      return { message: "Club created", redirectTo: `/admin?organization=${requiredString(data, "organizationId")}` };
    }
    case "membership.create": {
      await createMembership(actor, requiredString(data, "organizationId"), data);
      return { message: "Membership created", redirectTo: `/admin?organization=${requiredString(data, "organizationId")}` };
    }
    case "membership.status": {
      await setMembershipStatus(actor, requiredString(data, "membershipId"), requiredString(data, "status") as "ACTIVE" | "SUSPENDED" | "DEACTIVATED");
      return { message: "Membership status updated" };
    }
    case "user.deactivate": {
      await deactivateUser(actor, requiredString(data, "userId"));
      return { message: "User deactivated and sessions revoked" };
    }
    case "invitation.create": {
      const result = await inviteUser(actor, requiredString(data, "organizationId"), data);
      return { message: "Invitation created", inviteUrl: "rawToken" in result ? `/accept-invitation?token=${result.rawToken}` : undefined };
    }
    case "proposal.create": {
      const result = await createProposal(actor, requiredString(data, "clubId"), data);
      return { message: "Proposal draft created", redirectTo: `/proposals/${result.proposal.id}` };
    }
    case "proposal.update": {
      const proposalId = requiredString(data, "proposalId");
      await updateProposal(actor, proposalId, data);
      return { message: "Proposal revision saved", redirectTo: `/proposals/${proposalId}` };
    }
    case "proposal.submit": {
      const proposalId = requiredString(data, "proposalId");
      await submitProposal(actor, proposalId);
      return { message: "Proposal submitted for review", redirectTo: `/proposals/${proposalId}` };
    }
    case "proposal.review": {
      const proposalId = requiredString(data, "proposalId");
      await reviewProposal(actor, proposalId, { decision: String(data.decision ?? ""), comments: optionalString(data, "comments") });
      return { message: "Review decision recorded", redirectTo: `/proposals/${proposalId}` };
    }
    case "proposal.comment": {
      const proposalId = requiredString(data, "proposalId");
      await addProposalComment(actor, proposalId, { body: String(data.body ?? ""), sectionKey: optionalString(data, "sectionKey"), versionId: optionalString(data, "versionId") });
      return { message: "Comment added", redirectTo: `/proposals/${proposalId}` };
    }
    case "proposal.activate": {
      const event = await activateEvent(actor, requiredString(data, "proposalId"));
      return { message: "Event workspace activated", redirectTo: `/events/${event.id}` };
    }
    case "team.create": {
      await createTeam(actor, requiredString(data, "eventId"), { name: data.name, leadUserId: optionalString(data, "leadUserId") });
      return { message: "Team created", redirectTo: `/events/${requiredString(data, "eventId")}/planning` };
    }
    case "team.member": {
      const { prisma } = await import("./db");
      const record = await prisma.team.findUnique({ where: { id: requiredString(data, "teamId") }, select: { eventId: true } });
      if (!record) invalid("Team not found");
      await addTeamMember(actor, requiredString(data, "teamId"), requiredString(data, "userId"));
      return { message: "Team member added", redirectTo: `/events/${record.eventId}/planning` };
    }
    case "task.create": {
      await createTask(actor, requiredString(data, "eventId"), data);
      return { message: "Task created", redirectTo: `/events/${requiredString(data, "eventId")}/planning` };
    }
    case "task.status": {
      const { prisma } = await import("./db");
      const task = await prisma.task.findUnique({ where: { id: requiredString(data, "taskId") }, select: { eventId: true } });
      if (!task) invalid("Task not found");
      await updateTaskStatus(actor, requiredString(data, "taskId"), { status: data.status, note: data.note });
      return { message: "Task status updated", redirectTo: `/events/${task.eventId}/planning` };
    }
    case "meeting.create": {
      await createMeeting(actor, requiredString(data, "eventId"), data);
      return { message: "Meeting created", redirectTo: `/events/${requiredString(data, "eventId")}/planning` };
    }
    case "registration.preview": {
      const result = await previewRegistrationImport(actor, requiredString(data, "eventId"), { ...fileInput(data), mapping: data.mapping === undefined ? undefined : columnMapping(data) });
      return { message: "Import preview ready", preview: result.preview, batchId: result.batch.id };
    }
    case "registration.remap": {
      const result = await remapRegistrationImport(actor, requiredString(data, "batchId"), columnMapping(data));
      return { message: "Import mapping updated", preview: result.preview, batchId: result.batch.id };
    }
    case "registration.commit": {
      const result = await commitRegistrationImport(actor, requiredString(data, "batchId"));
      return { message: result.alreadyCommitted ? "Import was already committed" : `${result.participants.length} participants imported`, redirectTo: `/events/${result.batch.eventId}/participants` };
    }
    case "registration.status": {
      const { prisma } = await import("./db");
      const participant = await prisma.participant.findUnique({ where: { id: requiredString(data, "participantId") }, select: { eventId: true } });
      if (!participant) invalid("Participant not found");
      await setParticipantStatus(actor, requiredString(data, "participantId"), requiredString(data, "status"));
      return { message: "Registration status updated", redirectTo: `/events/${participant.eventId}/participants` };
    }
    case "attendance.checkin": {
      const result = await checkinParticipant(actor, requiredString(data, "eventId"), { participantId: requiredString(data, "participantId"), method: data.method as "MANUAL" | "QR" | "SPREADSHEET" | undefined, sessionId: optionalString(data, "sessionId") });
      return { message: result.alreadyCheckedIn ? "Participant was already checked in" : "Participant checked in", redirectTo: `/events/${requiredString(data, "eventId")}/participants` };
    }
    case "attendance.scan": {
      const result = await scanCheckinToken(actor, String(data.rawToken ?? ""));
      return { message: result.alreadyCheckedIn ? "Participant was already checked in" : "QR pass accepted and participant checked in", redirectTo: `/events/${result.attendance.eventId}/participants` };
    }
    case "attendance.correct": {
      const { prisma } = await import("./db");
      const attendance = await prisma.attendance.findUnique({ where: { id: requiredString(data, "attendanceId") }, select: { eventId: true } });
      if (!attendance) invalid("Attendance record not found");
      await correctAttendance(actor, requiredString(data, "attendanceId"), { status: data.status as "CHECKED_IN" | "ABSENT" | "CANCELLED", reason: requiredString(data, "reason"), checkedInAt: data.checkedInAt ? new Date(String(data.checkedInAt)) : undefined });
      return { message: "Attendance correction recorded", redirectTo: `/events/${attendance.eventId}/participants` };
    }
    case "attendance.qr": {
      const result = await createCheckinToken(actor, requiredString(data, "eventId"), { participantId: requiredString(data, "participantId"), sessionId: optionalString(data, "sessionId") });
      return { message: "Check-in pass created", qrDataUrl: result.qrDataUrl, tokenId: result.token.id };
    }
    case "attendance.spreadsheet": {
      const result = await importAttendanceSpreadsheet(actor, requiredString(data, "eventId"), fileInput(data));
      return { message: `${result.checkedIn} checked in; ${result.alreadyCheckedIn} already checked in; ${result.invalid} invalid`, redirectTo: `/events/${requiredString(data, "eventId")}/participants` };
    }
    case "attendance.revoke": {
      await revokeCheckinToken(actor, requiredString(data, "tokenId"));
      return { message: "Check-in pass revoked" };
    }
    case "schedule.create": {
      await createScheduleItem(actor, requiredString(data, "eventId"), data);
      return { message: "Run-of-show item added", redirectTo: `/events/${requiredString(data, "eventId")}/operations` };
    }
    case "schedule.actual": {
      const { prisma } = await import("./db");
      const item = await prisma.scheduleItem.findUnique({ where: { id: requiredString(data, "itemId") }, select: { eventId: true } });
      if (!item) invalid("Schedule item not found");
      await updateScheduleActual(actor, requiredString(data, "itemId"), data);
      return { message: "Actual schedule updated", redirectTo: `/events/${item.eventId}/operations` };
    }
    case "session.create": {
      await createSession(actor, requiredString(data, "eventId"), { title: requiredString(data, "title"), startAt: new Date(String(data.startAt)), endAt: new Date(String(data.endAt)), venue: data.venue ? String(data.venue) : undefined });
      return { message: "Session created", redirectTo: `/events/${requiredString(data, "eventId")}/operations` };
    }
    case "incident.create": {
      await createIncident(actor, requiredString(data, "eventId"), data);
      return { message: "Incident reported", redirectTo: `/events/${requiredString(data, "eventId")}/operations` };
    }
    case "incident.update": {
      const { prisma } = await import("./db");
      const incident = await prisma.incident.findUnique({ where: { id: requiredString(data, "incidentId") }, select: { eventId: true } });
      if (!incident) invalid("Incident not found");
      await updateIncident(actor, requiredString(data, "incidentId"), data);
      return { message: "Incident updated", redirectTo: `/events/${incident.eventId}/operations` };
    }
    case "finance.budget": {
      const input = withMoney(data, [["amount", "amountMinor"]]);
      await createBudgetItem(actor, requiredString(data, "eventId"), input);
      return { message: "Budget item added", redirectTo: `/events/${requiredString(data, "eventId")}/finance` };
    }
    case "finance.sponsor": {
      const input = withMoney(data, [["committedValue", "committedValueMinor"], ["receivedValue", "receivedValueMinor"], ["inKindValue", "inKindValueMinor"]]);
      await createSponsor(actor, requiredString(data, "eventId"), input);
      return { message: "Sponsor added", redirectTo: `/events/${requiredString(data, "eventId")}/finance` };
    }
    case "finance.deliverable": {
      await createSponsorDeliverable(actor, requiredString(data, "sponsorId"), {
        description: String(data.description ?? ""),
        dueAt: optionalDate(data, "dueAt"),
        status: data.status as "PLANNED" | "IN_PROGRESS" | "DELIVERED" | undefined,
        evidenceFileId: optionalString(data, "evidenceFileId"),
      });
      return { message: "Sponsor deliverable added" };
    }
    case "finance.deliverable.update": {
      await updateSponsorDeliverable(actor, requiredString(data, "deliverableId"), {
        status: String(data.status ?? "") as "PLANNED" | "IN_PROGRESS" | "DELIVERED",
        evidenceFileId: optionalString(data, "evidenceFileId"),
      });
      return { message: "Sponsor deliverable updated" };
    }
    case "report.metric": {
      await upsertImpactMetric(actor, requiredString(data, "eventId"), data);
      return { message: "Impact metric saved", redirectTo: `/events/${requiredString(data, "eventId")}/reporting` };
    }
    case "report.draft": {
      await saveReportDraft(actor, requiredString(data, "eventId"), { narrative: data.narrative });
      return { message: "Report draft saved", redirectTo: `/events/${requiredString(data, "eventId")}/reporting` };
    }
    case "report.submit": {
      await submitReport(actor, requiredString(data, "eventId"));
      return { message: "Impact report submitted", redirectTo: `/events/${requiredString(data, "eventId")}/reporting` };
    }
    case "report.review": {
      const { prisma } = await import("./db");
      const report = await prisma.eventReport.findUnique({ where: { id: requiredString(data, "reportId") }, select: { eventId: true } });
      if (!report) invalid("Report not found");
      await reviewReport(actor, requiredString(data, "reportId"), { decision: data.decision, comments: data.comments });
      return { message: "Report review recorded", redirectTo: `/events/${report.eventId}/reporting` };
    }
    case "event.status": {
      await updateEventStatus(actor, requiredString(data, "eventId"), { status: data.status });
      return { message: "Event status updated", redirectTo: `/events/${requiredString(data, "eventId")}` };
    }
    case "event.close": {
      await closeEvent(actor, requiredString(data, "eventId"), { waiverReason: data.waiverReason ? String(data.waiverReason) : undefined, waiverApprovedById: optionalString(data, "waiverApprovedById") });
      return { message: "Event closed", redirectTo: `/events/${requiredString(data, "eventId")}/reporting` };
    }
    case "notification.read": {
      await markNotificationRead(actor, requiredString(data, "notificationId"));
      return { message: "Notification marked as read" };
    }
    case "notification.readAll": {
      const result = await markAllNotificationsRead(actor);
      return { message: `${result.updated} notifications marked as read` };
    }
    case "file.upload": {
      const asset = await storePrivateFile(actor, requiredString(data, "organizationId"), fileInput(data), undefined, {
        eventId: optionalString(data, "eventId"),
        proposalId: optionalString(data, "proposalId"),
        entityType: optionalString(data, "entityType"),
        entityId: optionalString(data, "entityId"),
      });
      return { message: "Private file uploaded", fileId: asset.id };
    }
    default:
      invalid("Unknown or unsupported action");
  }
}

/** Public actions are deliberately separate from the authenticated dispatcher. */
export async function executePublicMutation(action: string, formData: FormData): Promise<MutationResult> {
  const data = await decodeForm(formData);
  switch (action) {
    case "invitation.accept": {
      await acceptInvitation({ token: data.token, fullName: data.fullName, password: data.password });
      return { message: "Invitation accepted. You can now sign in.", redirectTo: "/login" };
    }
    case "password.request": {
      const result = await requestPasswordReset({ email: data.email });
      return { message: result.message, devResetUrl: "devResetUrl" in result ? result.devResetUrl : undefined };
    }
    case "password.reset": {
      await resetPassword({ token: data.token, password: data.password });
      return { message: "Password updated. Previous sessions were revoked.", redirectTo: "/login" };
    }
    default:
      invalid("Unknown or unsupported public action");
  }
}
