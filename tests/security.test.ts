import { describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import type { Actor } from "@/lib/domain";
import { recordAudit } from "@/lib/audit";
import { listNotifications, markNotificationRead } from "@/lib/services/notifications";
import { createBudgetItem, financeSummary } from "@/lib/services/finance";
import { previewRegistrationImport } from "@/lib/services/registrations";
import { listFiles, readPrivateFile } from "@/lib/storage";
import { createIncident, updateIncident } from "@/lib/services/operations";
import { getReportVersions, reviewReport, saveReportDraft, submitReport } from "@/lib/services/reporting";
import { createApprovedEvent, createFixture } from "./fixtures";

async function eventFixture() {
  const fixture = await createFixture();
  const approved = await createApprovedEvent(fixture);
  return { fixture, ...approved };
}

async function addEventVolunteer(fixture: Awaited<ReturnType<typeof createFixture>>, eventId: string) {
  const user = await prisma.user.create({ data: { fullName: "Event Volunteer", email: `volunteer-${crypto.randomUUID()}@test.local`, passwordHash: "not-used" } });
  await prisma.membership.create({ data: { userId: user.id, organizationId: fixture.organization.id, scopeType: "EVENT", scopeId: eventId, role: "VOLUNTEER", status: "ACTIVE", joinedAt: new Date() } });
  const actor: Actor = { id: user.id, email: user.email, name: user.fullName, sessionVersion: user.sessionVersion };
  return { user, actor };
}

describe("authorization, privacy, and workflow regressions", () => {
  it("separates finance read/write access and protects participant source files", async () => {
    const { fixture, event } = await eventFixture();
    const { actor: volunteer } = await addEventVolunteer(fixture, event.id);
    await expect(financeSummary(volunteer, event.id)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(createBudgetItem(volunteer, event.id, { itemType: "ESTIMATE", category: "Venue", description: "Hall", amountMinor: 100, currency: "INR" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(createBudgetItem(fixture.actors.reviewer, event.id, { itemType: "ESTIMATE", category: "Venue", description: "Hall", amountMinor: 100, currency: "INR" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect((await financeSummary(fixture.actors.reviewer, event.id)).budget.estimateTotalMinor).toBeNull();

    const csv = "Name,Registration ID,Email\nAlice,A-1,alice@example.test\n";
    const { batch } = await previewRegistrationImport(fixture.actors.coordinator, event.id, { buffer: Buffer.from(csv), filename: "participants.csv", mimeType: "text/csv" });
    const asset = await prisma.fileAsset.findUniqueOrThrow({ where: { id: batch.fileId ?? "" } });
    expect(asset.eventId).toBe(event.id);
    expect(asset.entityType).toBe("REGISTRATION_IMPORT");
    expect(asset.entityId).toBe(batch.id);
    expect((await readPrivateFile(fixture.actors.coordinator, asset.id)).buffer.toString()).toContain("Alice");
    await expect(readPrivateFile(fixture.actors.reviewer, asset.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(readPrivateFile(volunteer, asset.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(readPrivateFile(fixture.actors.otherAdmin, asset.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await listFiles(fixture.actors.reviewer, { eventId: event.id })).toEqual([]);
    expect(await listFiles(fixture.actors.coordinator, { eventId: event.id })).toHaveLength(1);
  });

  it("keeps notifications recipient-scoped and preserves report review history", async () => {
    const { fixture, event } = await eventFixture();
    const notifications = await listNotifications(fixture.actors.reviewer);
    expect(notifications.some((notification) => notification.type === "proposal.submitted")).toBe(true);
    const notification = notifications.find((item) => item.type === "proposal.submitted")!;
    await markNotificationRead(fixture.actors.reviewer, notification.id);
    expect((await prisma.notification.findUniqueOrThrow({ where: { id: notification.id } })).readAt).toBeInstanceOf(Date);
    await expect(markNotificationRead(fixture.actors.otherAdmin, notification.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await listNotifications(fixture.actors.otherAdmin)).toEqual([]);

    const narrative = { eventSummary: "Delivered", outcomes: "Outcomes", learningBenefits: "Learning", feedbackSummary: "Feedback", lessonsLearned: "Lessons" };
    const draft = await saveReportDraft(fixture.actors.clubAdmin, event.id, { narrative });
    await submitReport(fixture.actors.clubAdmin, event.id);
    await reviewReport(fixture.actors.reviewer, draft.id, { decision: "CHANGES_REQUESTED", comments: "Add evidence" });
    const revised = await saveReportDraft(fixture.actors.clubAdmin, event.id, { narrative: { ...narrative, eventSummary: "Delivered with evidence" } });
    await submitReport(fixture.actors.clubAdmin, event.id);
    await reviewReport(fixture.actors.reviewer, revised.id, { decision: "ACCEPTED", comments: "Accepted" });
    const versions = await getReportVersions(fixture.actors.reviewer, event.id);
    expect(versions).toHaveLength(2);
    expect(versions[0].reviews).toHaveLength(1);
    expect(versions[1].reviews).toHaveLength(1);
    expect(versions[1].status).toBe("CHANGES_REQUESTED");
  });

  it("lets an assigned owner resolve an incident without granting reassignment", async () => {
    const { fixture, event } = await eventFixture();
    const { user: volunteer, actor } = await addEventVolunteer(fixture, event.id);
    const incident = await createIncident(fixture.actors.coordinator, event.id, { title: "Projector failure", description: "No power", category: "TECHNICAL", severity: "HIGH", assignedToId: volunteer.id });
    const resolved = await updateIncident(actor, incident.id, { status: "RESOLVED", resolutionNotes: "Replaced the cable" });
    expect(resolved.status).toBe("RESOLVED");
    await expect(updateIncident(actor, incident.id, { status: "OPEN", assignedToId: fixture.coordinator.id })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(updateIncident(actor, incident.id, { status: "WONT_FIX", closureException: "" })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });

  it("does not persist secrets or unnecessary contact fields in audit payloads", async () => {
    const { fixture, event } = await eventFixture();
    const audit = await recordAudit({ organizationId: fixture.organization.id, eventId: event.id, actorId: fixture.coordinator.id, action: "test.sanitized", entityType: "Test", entityId: "test", before: { email: "private@example.test", passwordHash: "secret", nested: { phone: "123", storageKey: "private" }, status: "OPEN" } });
    const payload = JSON.stringify(audit.beforeJson);
    expect(payload).not.toContain("private@example.test");
    expect(payload).not.toContain("secret");
    expect(payload).not.toContain("123");
    expect(payload).not.toContain("private");
    expect(audit.beforeJson).toMatchObject({ status: "OPEN" });
  });
});
