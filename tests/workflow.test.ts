import { describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { requireEvent, requireProposal } from "@/lib/rbac";
import { createProposal, updateProposal, submitProposal, reviewProposal, activateEvent, getProposal } from "@/lib/services/proposals";
import { createApprovedEvent, createFixture, proposalInput } from "./fixtures";

describe("proposal and tenant workflow", () => {
  it("preserves immutable submitted versions and exact-version approval", async () => {
    const fixture = await createFixture();
    const { actors, club } = fixture;
    const { proposal, version } = await createProposal(actors.clubAdmin, club.id, proposalInput);
    await submitProposal(actors.clubAdmin, proposal.id);
    const submitted = await prisma.proposalVersion.findUniqueOrThrow({ where: { id: version.id } });
    await expect(updateProposal(actors.clubAdmin, proposal.id, { ...proposalInput, title: "Impermissible edit" })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(reviewProposal(actors.reviewer, proposal.id, { decision: "CHANGES_REQUESTED", comments: "" })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await reviewProposal(actors.reviewer, proposal.id, { decision: "CHANGES_REQUESTED", comments: "Add accessibility details" });
    await updateProposal(actors.clubAdmin, proposal.id, { ...proposalInput, title: "Revised Innovation Day", riskLogistics: "Accessibility, safety, backup power, and crowd plan" });
    await submitProposal(actors.clubAdmin, proposal.id);
    await reviewProposal(actors.reviewer, proposal.id, { decision: "APPROVED", comments: "Approved" });
    const event = await activateEvent(actors.clubAdmin, proposal.id);
    const approved = await prisma.event.findUniqueOrThrow({ where: { id: event.id } });
    expect(approved.approvedProposalVersionId).not.toBe(version.id);
    const oldVersion = await prisma.proposalVersion.findUniqueOrThrow({ where: { id: version.id } });
    expect(oldVersion.contentSnapshot).toEqual(submitted.contentSnapshot);
    const detail = await getProposal(actors.reviewer, proposal.id);
    expect(detail.actions[0].proposalVersionId).toBe(detail.proposal.currentVersionId);
  });

  it("denies cross-tenant reads and list leakage", async () => {
    const fixture = await createFixture();
    const { event } = await createApprovedEvent(fixture);
    const proposal = await prisma.eventProposal.findUniqueOrThrow({ where: { id: event.proposalId } });
    await expect(requireProposal(fixture.actors.otherAdmin, proposal.id)).rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
    await expect(requireEvent(fixture.actors.otherAdmin, event.id)).rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
  });
});
