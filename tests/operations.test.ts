import { describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { createApprovedEvent, createFixture } from "./fixtures";
import { commitRegistrationImport, exportParticipants, previewRegistrationImport, remapRegistrationImport, registrationSummary } from "@/lib/services/registrations";
import { attendanceSummary, checkinParticipant, correctAttendance, createCheckinToken, importAttendanceSpreadsheet, scanCheckinToken } from "@/lib/services/attendance";
import { createActionItem, createMeeting, createTask, createTeam, updateTaskStatus } from "@/lib/services/planning";
import { createIncident, createScheduleItem, getEventDayOverview, updateIncident, updateScheduleActual } from "@/lib/services/operations";
import { actorFromUser } from "@/lib/rbac";
import { createBudgetItem, createSponsor, financeSummary } from "@/lib/services/finance";
import { closeEvent, getReportPdf, reviewReport, saveReportDraft, submitReport } from "@/lib/services/reporting";

async function eventFixture() {
  const fixture = await createFixture();
  const approved = await createApprovedEvent(fixture);
  return { fixture, ...approved };
}

describe("registration and attendance integrity", () => {
  it("previews and commits validated imports without double counting", async () => {
    const { fixture, event } = await eventFixture();
    const csv = [
      "Name,Registration ID,Email",
      "Alice,A-1,alice@example.test",
      "Bob,B-2,bob@example.test",
      "Alice duplicate,A-1,alice-duplicate@example.test",
      ",C-3,missing-name@example.test",
      ",,",
    ].join("\n");
    const preview = await previewRegistrationImport(fixture.actors.coordinator, event.id, { buffer: Buffer.from(csv), filename: "participants.csv", mimeType: "text/csv" });
    expect(preview.preview.counts).toEqual({ accepted: 2, duplicate: 1, invalid: 1, skipped: 1 });
    const committed = await commitRegistrationImport(fixture.actors.coordinator, preview.batch.id);
    expect(committed.participants).toHaveLength(2);
    expect(await prisma.participant.count({ where: { eventId: event.id } })).toBe(2);
    const again = await commitRegistrationImport(fixture.actors.coordinator, preview.batch.id);
    expect(again.alreadyCommitted).toBe(true);
    expect(await prisma.participant.count({ where: { eventId: event.id } })).toBe(2);
    const csvExport = await exportParticipants(fixture.actors.coordinator, event.id);
    expect(csvExport).toContain("Alice");
    expect(await prisma.auditEvent.count({ where: { eventId: event.id, action: "participants.exported" } })).toBe(1);
  });

  it("revalidates stored rows when an import mapping changes", async () => {
    const { fixture, event } = await eventFixture();
    const csv = [
      "Name,Registration ID,Email Address,Learner,Enrollment",
      "Alice,A-1,alice@example.test,Alice Learner,AL-1",
      "Bob,B-2,bob@example.test,Bob Learner,BL-2",
    ].join("\n");
    const preview = await previewRegistrationImport(fixture.actors.coordinator, event.id, { buffer: Buffer.from(csv), filename: "participants.csv", mimeType: "text/csv" });
    expect(preview.preview.headers).toEqual(["Name", "Registration ID", "Email Address", "Learner", "Enrollment"]);
    expect(preview.preview.counts.accepted).toBe(2);

    const remapped = await remapRegistrationImport(fixture.actors.coordinator, preview.batch.id, { name: "Learner", registrationId: "Enrollment", email: "Email Address", phone: "", department: "" });
    expect(remapped.preview.mapping).toEqual({ name: "Learner", registrationId: "Enrollment", email: "Email Address" });
    expect(remapped.preview.counts.accepted).toBe(2);
    expect(remapped.preview.rows[0].data).toMatchObject({ name: "Alice Learner", registrationId: "AL-1", email: "alice@example.test" });
    await expect(remapRegistrationImport(fixture.actors.coordinator, preview.batch.id, { name: "Missing", registrationId: "Enrollment" })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await expect(remapRegistrationImport(fixture.actors.reviewer, preview.batch.id, { name: "Learner", registrationId: "Enrollment" })).rejects.toMatchObject({ code: "FORBIDDEN" });

    const committed = await commitRegistrationImport(fixture.actors.coordinator, preview.batch.id);
    expect(committed.participants.map((participant) => participant.externalRegistrationId)).toEqual(["AL-1", "BL-2"]);
    await expect(remapRegistrationImport(fixture.actors.coordinator, preview.batch.id, { name: "Learner", registrationId: "Enrollment" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await prisma.auditEvent.count({ where: { eventId: event.id, action: "registration.import_remapped" } })).toBe(1);
  });

  it("rechecks contact duplicates when committing an import", async () => {
    const { fixture, event } = await eventFixture();
    const preview = await previewRegistrationImport(fixture.actors.coordinator, event.id, {
      buffer: Buffer.from("Name,Registration ID,Email\nAlice,A-1,alice@example.test\n"),
      filename: "participants.csv",
      mimeType: "text/csv",
    });
    await prisma.participant.create({ data: { eventId: event.id, name: "Existing Participant", externalRegistrationId: "OLD-1", externalRegistrationKey: "old1", email: "alice@example.test" } });
    const committed = await commitRegistrationImport(fixture.actors.coordinator, preview.batch.id);
    expect(committed.participants).toHaveLength(0);
    expect(committed.batch.rowCountsJson).toMatchObject({ accepted: 0, duplicate: 1 });
    expect(await prisma.participant.count({ where: { eventId: event.id } })).toBe(1);
  });

  it("uses saved source rows instead of a stale preview payload at commit", async () => {
    const { fixture, event } = await eventFixture();
    const preview = await previewRegistrationImport(fixture.actors.coordinator, event.id, {
      buffer: Buffer.from("Name,Registration ID\nAlice,A-1\n"),
      filename: "participants.csv",
      mimeType: "text/csv",
    });
    await prisma.registrationImport.update({
      where: { id: preview.batch.id },
      data: { rowsJson: { ...preview.preview, rows: [{ rowNumber: 2, category: "accepted", errors: [], data: { name: "Not in spreadsheet", registrationId: "FAKE" } }] } },
    });
    const committed = await commitRegistrationImport(fixture.actors.coordinator, preview.batch.id);
    expect(committed.participants.map((participant) => participant.externalRegistrationId)).toEqual(["A-1"]);
    expect(committed.participants[0].name).toBe("Alice");
  });

  it("notifies other event managers once when an import completes", async () => {
    const { fixture, event } = await eventFixture();
    const preview = await previewRegistrationImport(fixture.actors.coordinator, event.id, {
      buffer: Buffer.from("Name,Registration ID,Email\nAlice,A-1,alice@example.test\nBob,B-2,bob@example.test\n"),
      filename: "participants.csv",
      mimeType: "text/csv",
    });
    await commitRegistrationImport(fixture.actors.coordinator, preview.batch.id);
    const notifications = await prisma.notification.findMany({ where: { eventId: event.id, type: "registration.imported" } });
    expect(notifications.map((notification) => notification.recipientUserId).sort()).toEqual([fixture.admin.id, fixture.clubAdmin.id].sort());
    expect(notifications.every((notification) => notification.body.includes("2 participants imported"))).toBe(true);
    expect(notifications.every((notification) => !notification.body.includes("alice@example.test"))).toBe(true);
    await commitRegistrationImport(fixture.actors.coordinator, preview.batch.id);
    expect(await prisma.notification.count({ where: { eventId: event.id, type: "registration.imported" } })).toBe(2);
    expect(await prisma.notification.count({ where: { eventId: event.id, type: "registration.imported", recipientUserId: fixture.reviewer.id } })).toBe(0);
    expect(await prisma.notification.count({ where: { eventId: event.id, type: "registration.imported", recipientUserId: fixture.otherAdmin.id } })).toBe(0);
  });

  it("makes check-in idempotent, audits corrections, and revokes QR tokens", async () => {
    const { fixture, event } = await eventFixture();
    const participant = await prisma.participant.create({ data: { eventId: event.id, externalRegistrationId: "A-1", externalRegistrationKey: "a1", name: "Alice" } });
    const other = await prisma.participant.create({ data: { eventId: event.id, externalRegistrationId: "B-2", externalRegistrationKey: "b2", name: "Bob" } });
    const fallback = await prisma.participant.create({ data: { eventId: event.id, externalRegistrationId: "C-3", externalRegistrationKey: "c3", name: "Cara" } });
    const first = await checkinParticipant(fixture.actors.coordinator, event.id, { participantId: participant.id });
    const second = await checkinParticipant(fixture.actors.coordinator, event.id, { participantId: participant.id });
    expect(first.alreadyCheckedIn).toBe(false);
    expect(second.alreadyCheckedIn).toBe(true);
    expect(await prisma.attendance.count({ where: { eventId: event.id, participantId: participant.id } })).toBe(1);
    await expect(correctAttendance(fixture.actors.coordinator, first.attendance.id, { status: "ABSENT", reason: "" })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await correctAttendance(fixture.actors.coordinator, first.attendance.id, { status: "ABSENT", reason: "Wrong registration verified" });
    expect(await prisma.auditEvent.count({ where: { eventId: event.id, action: "attendance.corrected" } })).toBe(1);

    const token = await createCheckinToken(fixture.actors.coordinator, event.id, { participantId: other.id });
    const scan = await scanCheckinToken(fixture.actors.coordinator, token.rawToken);
    expect(scan.alreadyCheckedIn).toBe(false);
    expect((await scanCheckinToken(fixture.actors.coordinator, token.rawToken)).alreadyCheckedIn).toBe(true);
    await correctAttendance(fixture.actors.coordinator, scan.attendance.id, { status: "ABSENT", reason: "Token tested out of sequence" });
    // A scan cannot silently overwrite an audited ABSENT correction.
    const fresh = await createCheckinToken(fixture.actors.coordinator, event.id, { participantId: other.id });
    await expect(scanCheckinToken(fixture.actors.coordinator, fresh.rawToken)).rejects.toMatchObject({ code: "CONFLICT" });
    await correctAttendance(fixture.actors.coordinator, scan.attendance.id, { status: "CHECKED_IN", reason: "Participant returned after correction" });
    expect((await scanCheckinToken(fixture.actors.coordinator, fresh.rawToken)).alreadyCheckedIn).toBe(true);
    await prisma.checkinToken.update({ where: { id: fresh.token.id }, data: { revokedAt: new Date() } });
    await expect(scanCheckinToken(fixture.actors.coordinator, fresh.rawToken)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });

    const summary = await importAttendanceSpreadsheet(fixture.actors.coordinator, event.id, { buffer: Buffer.from("Registration ID\nC-3\nUNKNOWN\n"), filename: "attendance.csv" });
    expect(summary.checkedIn).toBe(1);
    expect(summary.invalid).toBe(1);
    expect(fallback.id).toBeDefined();
  });
});

describe("planning, operations, finance, and reporting", () => {
  it("retains task history and meeting action-item links", async () => {
    const { fixture, event } = await eventFixture();
    const team = await createTeam(fixture.actors.coordinator, event.id, { name: "Logistics", leadUserId: fixture.coordinator.id });
    const task = await createTask(fixture.actors.coordinator, event.id, { title: "Prepare hall", teamId: team.id, assigneeId: fixture.coordinator.id, dueAt: new Date("2027-01-01T00:00:00Z") });
    await updateTaskStatus(fixture.actors.coordinator, task.id, { status: "IN_PROGRESS", note: "Started" });
    await updateTaskStatus(fixture.actors.coordinator, task.id, { status: "DONE", note: "Complete" });
    expect(await prisma.taskHistory.count({ where: { taskId: task.id } })).toBe(3);
    const meeting = await createMeeting(fixture.actors.coordinator, event.id, { title: "Planning meeting", meetingAt: new Date(), attendeeIds: [fixture.coordinator.id] });
    const action = await createActionItem(fixture.actors.coordinator, meeting.id, { title: "Print signs", decisionText: "Print directional signs", ownerId: fixture.coordinator.id });
    expect(action.task.sourceMeetingId).toBe(meeting.id);
    expect(action.actionItem.taskId).toBe(action.task.id);
  });

  it("separates plans from actuals and requires incident resolution notes", async () => {
    const { fixture, event } = await eventFixture();
    const schedule = await createScheduleItem(fixture.actors.coordinator, event.id, { title: "Opening", plannedStartAt: new Date("2027-02-10T09:00:00Z"), plannedEndAt: new Date("2027-02-10T10:00:00Z"), sequence: 1 });
    const updated = await updateScheduleActual(fixture.actors.coordinator, schedule.item.id, { actualStartAt: new Date("2027-02-10T09:15:00Z"), actualEndAt: new Date("2027-02-10T10:15:00Z"), status: "COMPLETED" });
    expect(updated.plannedStartAt).toEqual(schedule.item.plannedStartAt);
    expect(updated.actualStartAt).not.toEqual(updated.plannedStartAt);
    const incident = await createIncident(fixture.actors.coordinator, event.id, { title: "Projector failure", description: "Projector will not power on", category: "TECHNICAL", severity: "HIGH" });
    await expect(updateIncident(fixture.actors.coordinator, incident.id, { status: "RESOLVED", resolutionNotes: "" })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    const resolved = await updateIncident(fixture.actors.coordinator, incident.id, { status: "RESOLVED", resolutionNotes: "Replaced cable and tested projector" });
    expect(resolved.resolvedAt).toBeInstanceOf(Date);
  });

  it("keeps missing finance values null and produces a versioned report PDF", async () => {
    const { fixture, event } = await eventFixture();
    const empty = await financeSummary(fixture.actors.coordinator, event.id);
    expect(empty.budget.estimateTotalMinor).toBeNull();
    expect(empty.budget.actualTotalMinor).toBeNull();
    await createBudgetItem(fixture.actors.coordinator, event.id, { itemType: "ESTIMATE", category: "Venue", description: "Hall", amountMinor: 10000, currency: "INR" });
    await createBudgetItem(fixture.actors.coordinator, event.id, { itemType: "ACTUAL", category: "Venue", description: "Hall", amountMinor: 4000, currency: "INR" });
    await createSponsor(fixture.actors.coordinator, event.id, { name: "Sponsor", contributionType: "CASH", committedValueMinor: 5000, receivedValueMinor: 2000, currency: "INR" });
    const finance = await financeSummary(fixture.actors.coordinator, event.id);
    expect(finance.budget.varianceMinor).toBe(-6000);
    expect(finance.sponsors.committedValueMinor).toBe(5000);
    expect(finance.sponsors.receivedValueMinor).toBe(2000);

    const participant = await prisma.participant.create({ data: { eventId: event.id, externalRegistrationId: "A-1", externalRegistrationKey: "a1", name: "Alice" } });
    await checkinParticipant(fixture.actors.coordinator, event.id, { participantId: participant.id });
    const narrative = { eventSummary: "The event was delivered.", outcomes: "Students built prototypes.", learningBenefits: "Practical skills", feedbackSummary: "Positive feedback", lessonsLearned: "Start setup earlier" };
    const draft = await saveReportDraft(fixture.actors.clubAdmin, event.id, { narrative });
    const submitted = await submitReport(fixture.actors.clubAdmin, event.id);
    expect(submitted.versionNumber).toBe(draft.versionNumber);
    await reviewReport(fixture.actors.reviewer, submitted.id, { decision: "ACCEPTED", comments: "Accepted" });
    const closed = await closeEvent(fixture.actors.clubAdmin, event.id);
    expect(closed.event.status).toBe("CLOSED");
    const pdf = await getReportPdf(fixture.actors.reviewer, submitted.id);
    expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
    expect(pdf.length).toBeGreaterThan(1000);
  });

  it("withholds participant aggregates from restricted event viewers", async () => {
    const { fixture, event } = await eventFixture();
    const user = await prisma.user.create({ data: { fullName: "Event Participant", email: `participant-${crypto.randomUUID()}@test.local`, passwordHash: "not-used" } });
    await prisma.membership.create({ data: { userId: user.id, organizationId: fixture.organization.id, scopeType: "EVENT", scopeId: event.id, role: "PARTICIPANT", status: "ACTIVE", joinedAt: new Date() } });
    const participant = await prisma.participant.create({ data: { eventId: event.id, name: "Alice Participant", registrationStatus: "CHECKED_IN" } });
    await prisma.attendance.create({ data: { eventId: event.id, participantId: participant.id, status: "CHECKED_IN", checkedInAt: new Date(), checkedInById: fixture.coordinator.id, method: "MANUAL" } });
    const actor = actorFromUser(user);

    const overview = await getEventDayOverview(actor, event.id);
    expect(overview.restricted).toBe(true);
    expect(overview.attendance).toBeNull();
    await expect(registrationSummary(actor, event.id)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(attendanceSummary(actor, event.id)).rejects.toMatchObject({ code: "FORBIDDEN" });

    const managerOverview = await getEventDayOverview(fixture.actors.coordinator, event.id);
    expect(managerOverview.attendance).toEqual({ checkedIn: 1, checkpoints: 1, registered: 1 });
  });
});
