import { describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { listAuditEvents } from "@/lib/services/audit";
import { listEvents, updateEventStatus } from "@/lib/services/events";
import { writePrivateFile } from "@/lib/storage";
import { listNotifications, listNotificationsPage, markAllNotificationsRead, markNotificationRead, unreadNotificationCount } from "@/lib/services/notifications";
import { createApprovedEvent, createFixture } from "./fixtures";

describe("scoped reads and pagination", () => {
  it("keeps proposal audit child records visible only in their authorized scopes", async () => {
    const fixture = await createFixture();
    const { event } = await createApprovedEvent(fixture);
    const reviewerAudit = await listAuditEvents(fixture.actors.reviewer, fixture.organization.id);
    expect(reviewerAudit.some((entry) => entry.action === "proposal.submitted")).toBe(true);
    expect(reviewerAudit.some((entry) => entry.action === "proposal.reviewed")).toBe(true);
    expect(reviewerAudit.some((entry) => entry.action === "event.activated" && entry.eventId === event.id)).toBe(true);
    const otherAudit = await listAuditEvents(fixture.actors.otherAdmin, fixture.otherOrganization.id);
    expect(otherAudit).toEqual([]);
    await expect(listAuditEvents(fixture.actors.otherAdmin, fixture.organization.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("processes every visible unread notification and hides revoked proposal scopes", async () => {
    const fixture = await createFixture();
    const { event } = await createApprovedEvent(fixture);
    await markAllNotificationsRead(fixture.actors.reviewer);
    await prisma.notification.createMany({ data: Array.from({ length: 201 }, (_, index) => ({ recipientUserId: fixture.reviewer.id, organizationId: fixture.organization.id, eventId: event.id, type: "test.update", title: `Update ${index}`, body: "Synthetic pagination test" })) });
    expect(await unreadNotificationCount(fixture.actors.reviewer)).toBe(201);
    const first = await listNotificationsPage(fixture.actors.reviewer, { unreadOnly: true, limit: 200 });
    expect(first.items).toHaveLength(200);
    expect(first.hasMore).toBe(true);
    expect(first.nextCursor).toBeTruthy();
    expect((await markAllNotificationsRead(fixture.actors.reviewer)).updated).toBe(201);
    expect(await unreadNotificationCount(fixture.actors.reviewer)).toBe(0);

    const proposalNotification = await prisma.notification.findFirstOrThrow({ where: { recipientUserId: fixture.reviewer.id, type: "proposal.submitted" } });
    await prisma.membership.update({ where: { id: (await prisma.membership.findFirstOrThrow({ where: { userId: fixture.reviewer.id, organizationId: fixture.organization.id } })).id }, data: { status: "SUSPENDED" } });
    expect(await listNotifications(fixture.actors.reviewer)).toEqual([]);
    await expect(markNotificationRead(fixture.actors.reviewer, proposalNotification.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("lists events from direct scopes without exposing another tenant", async () => {
    const fixture = await createFixture();
    const { event } = await createApprovedEvent(fixture);
    const visible = await listEvents(fixture.actors.clubAdmin);
    expect(visible.map((item) => item.id)).toContain(event.id);
    expect(await listEvents(fixture.actors.otherAdmin)).toEqual([]);
    await expect(listEvents(fixture.actors.otherAdmin)).resolves.not.toContainEqual(expect.objectContaining({ id: event.id }));
  });

  it("enforces event transitions and rejects unsafe storage scopes", async () => {
    const fixture = await createFixture();
    const { event } = await createApprovedEvent(fixture);
    await expect(updateEventStatus(fixture.actors.clubAdmin, event.id, { status: "LIVE" })).rejects.toMatchObject({ code: "CONFLICT" });
    await updateEventStatus(fixture.actors.clubAdmin, event.id, { status: "READY" });
    expect((await prisma.event.findUniqueOrThrow({ where: { id: event.id } })).status).toBe("READY");
    await expect(updateEventStatus(fixture.actors.otherAdmin, event.id, { status: "READY" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(writePrivateFile({ buffer: Buffer.from("Name,Registration ID\\nA,A-1\\n"), filename: "participants.csv", mimeType: "text/csv" }, "../outside")).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });
});
