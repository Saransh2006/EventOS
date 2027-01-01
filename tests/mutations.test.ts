import { describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { executeMutation } from "@/lib/mutations";
import { previewRegistrationImport } from "@/lib/services/registrations";
import { createApprovedEvent, createFixture } from "./fixtures";

function form(values: Record<string, string | number>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, String(value));
  return data;
}

describe("browser mutation boundary", () => {
  it("decodes money, optional fields, nested reports, and closure", async () => {
    const fixture = await createFixture();
    const { event } = await createApprovedEvent(fixture);
    const actor = fixture.actors.clubAdmin;
    await executeMutation(actor, "finance.budget", form({ eventId: event.id, itemType: "ESTIMATE", category: "Venue", description: "Hall", amount: "123.45", currency: "INR", entryDate: "" }));
    expect(await prisma.budgetItem.findFirstOrThrow({ where: { eventId: event.id } })).toMatchObject({ amountMinor: 12345, currency: "INR" });
    await executeMutation(actor, "finance.sponsor", form({ eventId: event.id, name: "Sponsor", contributionType: "CASH", committedValue: "1000.00", receivedValue: "", inKindValue: "", currency: "INR" }));
    expect(await prisma.sponsor.findFirstOrThrow({ where: { eventId: event.id } })).toMatchObject({ committedValueMinor: 100000, receivedValueMinor: null });
    await executeMutation(actor, "team.create", form({ eventId: event.id, name: "Logistics", leadUserId: "" }));
    expect(await prisma.team.findFirstOrThrow({ where: { eventId: event.id, name: "Logistics" } })).toBeTruthy();

    const narrative = { eventSummary: "Summary", outcomes: "Outcomes", learningBenefits: "Learning", feedbackSummary: "Feedback", lessonsLearned: "Lessons" };
    await executeMutation(actor, "report.draft", form({ eventId: event.id, ...Object.fromEntries(Object.entries(narrative).map(([key, value]) => [`narrative.${key}`, value])) }));
    await executeMutation(actor, "report.submit", form({ eventId: event.id }));
    const report = await prisma.eventReport.findFirstOrThrow({ where: { eventId: event.id } });
    await executeMutation(fixture.actors.reviewer, "report.review", form({ reportId: report.id, decision: "ACCEPTED", comments: "" }));
    await executeMutation(actor, "event.close", form({ eventId: event.id, waiverReason: "Attendance was not captured in the pilot", waiverApprovedById: fixture.reviewer.id }));
    expect((await prisma.event.findUniqueOrThrow({ where: { id: event.id } })).status).toBe("CLOSED");
  });

  it("accepts an empty optional session and denies another tenant", async () => {
    const fixture = await createFixture();
    const { event } = await createApprovedEvent(fixture);
    const participant = await prisma.participant.create({ data: { eventId: event.id, name: "Test Participant", externalRegistrationId: "P-1", externalRegistrationKey: "p1" } });
    await executeMutation(fixture.actors.coordinator, "attendance.checkin", form({ eventId: event.id, participantId: participant.id, method: "MANUAL", sessionId: "" }));
    const pass = await executeMutation(fixture.actors.coordinator, "attendance.qr", form({ eventId: event.id, participantId: participant.id, sessionId: "" }));
    expect(pass.qrDataUrl).toBeTypeOf("string");
    await expect(executeMutation(fixture.actors.otherAdmin, "attendance.checkin", form({ eventId: event.id, participantId: participant.id, method: "MANUAL" }))).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("decodes registration column mappings at the browser boundary", async () => {
    const fixture = await createFixture();
    const { event } = await createApprovedEvent(fixture);
    const csv = "Name,Registration ID,Learner,Enrollment\nAlice,A-1,Alice Learner,AL-1\n";
    const preview = await previewRegistrationImport(fixture.actors.coordinator, event.id, { buffer: Buffer.from(csv), filename: "participants.csv", mimeType: "text/csv" });
    const result = await executeMutation(fixture.actors.coordinator, "registration.remap", form({
      batchId: preview.batch.id,
      "mapping.name": "Learner",
      "mapping.registrationId": "Enrollment",
      "mapping.email": "",
    }));
    expect(result.batchId).toBe(preview.batch.id);
    const stored = await prisma.registrationImport.findUniqueOrThrow({ where: { id: preview.batch.id } });
    expect(stored.mappingJson).toEqual({ name: "Learner", registrationId: "Enrollment" });
    expect(JSON.stringify(stored.rowsJson)).toContain("Alice Learner");
    expect(JSON.stringify(stored.rowsJson)).toContain("AL-1");
    await expect(executeMutation(fixture.actors.coordinator, "registration.remap", form({ batchId: preview.batch.id, mapping: "not-an-object" }))).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await expect(executeMutation(fixture.actors.coordinator, "registration.remap", form({ batchId: preview.batch.id, "mapping.__proto__.polluted": "yes" }))).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});
