import crypto from "node:crypto";
import { prisma } from "@/lib/db";
import type { Actor } from "@/lib/domain";
import { createProposal, submitProposal, reviewProposal, activateEvent } from "@/lib/services/proposals";

export const proposalInput = {
  title: "Campus Innovation Day",
  summary: "A synthetic campus innovation event for integration testing.",
  description: "Students present projects, attend workshops, and meet mentors.",
  objectives: "Demonstrate learning and encourage collaboration.",
  eventType: "Workshop",
  proposedStartAt: "2027-02-10T09:00:00.000Z",
  proposedEndAt: "2027-02-10T17:00:00.000Z",
  venue: "Innovation Hall",
  organizer: "Innovation Club",
  targetAudience: "Undergraduate students",
  expectedAttendance: 100,
  capacity: 150,
  eligibility: "Currently enrolled students",
  benefits: "Practical project exposure",
  learningOutcomes: "Build a working prototype and present it.",
  agendaJson: [{ title: "Opening", start: "09:00" }, { title: "Showcase", start: "14:00" }],
  guestsJson: [{ name: "Guest Mentor" }],
  sponsorsJson: [{ name: "Campus Sponsor" }],
  budgetJson: { estimatedMinor: 10000, currency: "INR" },
  resourcesRequested: "Hall and projector",
  institutionalBenefits: "Student engagement and visibility",
  riskLogistics: "Accessibility, safety, and backup power plan",
};

export async function createFixture() {
  const suffix = crypto.randomUUID();
  const organization = await prisma.organization.create({ data: { name: `Test College ${suffix}`, slug: `test-${suffix}`, timezone: "Asia/Kolkata" } });
  const otherOrganization = await prisma.organization.create({ data: { name: `Other College ${suffix}`, slug: `other-${suffix}`, timezone: "UTC" } });
  const department = await prisma.department.create({ data: { organizationId: organization.id, name: "Student Affairs", code: "SA" } });
  const club = await prisma.club.create({ data: { organizationId: organization.id, departmentId: department.id, name: "Innovation Club" } });
  async function makeUser(name: string, org = organization) {
    const user = await prisma.user.create({ data: { fullName: name, email: `${name.toLowerCase().replaceAll(" ", "-")}-${suffix}@test.local`, passwordHash: "not-used" } });
    await prisma.membership.create({ data: { userId: user.id, organizationId: org.id, scopeType: "ORGANIZATION", scopeId: org.id, role: "ORG_ADMIN", status: "ACTIVE", joinedAt: new Date() } });
    return user;
  }
  const admin = await makeUser("Admin");
  const reviewer = await prisma.user.create({ data: { fullName: "Reviewer", email: `reviewer-${suffix}@test.local`, passwordHash: "not-used" } });
  await prisma.membership.create({ data: { userId: reviewer.id, organizationId: organization.id, scopeType: "DEPARTMENT", scopeId: department.id, role: "REVIEWER", status: "ACTIVE", joinedAt: new Date() } });
  const clubAdmin = await prisma.user.create({ data: { fullName: "Club Admin", email: `club-${suffix}@test.local`, passwordHash: "not-used" } });
  await prisma.membership.create({ data: { userId: clubAdmin.id, organizationId: organization.id, scopeType: "CLUB", scopeId: club.id, role: "CLUB_ADMIN", status: "ACTIVE", joinedAt: new Date() } });
  const coordinator = await prisma.user.create({ data: { fullName: "Coordinator", email: `coordinator-${suffix}@test.local`, passwordHash: "not-used" } });
  await prisma.membership.create({ data: { userId: coordinator.id, organizationId: organization.id, scopeType: "CLUB", scopeId: club.id, role: "COORDINATOR", status: "ACTIVE", joinedAt: new Date() } });
  const otherAdmin = await makeUser("Other Admin", otherOrganization);
  const actor = (user: { id: string; email: string; fullName: string; sessionVersion: number }): Actor => ({ id: user.id, email: user.email, name: user.fullName, sessionVersion: user.sessionVersion });
  return {
    organization, otherOrganization, department, club, admin, reviewer, clubAdmin, coordinator, otherAdmin,
    actors: { admin: actor(admin), reviewer: actor(reviewer), clubAdmin: actor(clubAdmin), coordinator: actor(coordinator), otherAdmin: actor(otherAdmin) },
  };
}

export async function createApprovedEvent(fixture: Awaited<ReturnType<typeof createFixture>>) {
  const { actors } = fixture;
  const { proposal, version } = await createProposal(actors.clubAdmin, fixture.club.id, proposalInput);
  await submitProposal(actors.clubAdmin, proposal.id);
  await reviewProposal(actors.reviewer, proposal.id, { decision: "APPROVED", comments: "Approved for pilot" });
  const event = await activateEvent(actors.clubAdmin, proposal.id);
  return { proposal, version, event };
}
