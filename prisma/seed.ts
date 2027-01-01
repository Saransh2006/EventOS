import bcrypt from "bcryptjs";
import { prisma } from "../src/lib/db";
import { actorFromUser } from "../src/lib/rbac";
import { createProposal, submitProposal, reviewProposal, activateEvent } from "../src/lib/services/proposals";
import { previewRegistrationImport, commitRegistrationImport } from "../src/lib/services/registrations";
import { checkinParticipant } from "../src/lib/services/attendance";
import { createTeam, createTask } from "../src/lib/services/planning";
import { createScheduleItem, createSession, createIncident } from "../src/lib/services/operations";
import { createBudgetItem, createSponsor } from "../src/lib/services/finance";
import { saveReportDraft, upsertImpactMetric } from "../src/lib/services/reporting";

const DEMO_PASSWORD = "Password123!";
const DAY = 24 * 60 * 60 * 1000;

async function main() {
  const existing = await prisma.organization.findUnique({ where: { slug: "demo-college" } });
  if (existing) {
    console.log("Demo data already exists; seed skipped.");
    return;
  }

  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 12);
  const organization = await prisma.organization.create({ data: { name: "Demo Campus College", slug: "demo-college", timezone: "Asia/Kolkata", contactEmail: "admin@eventos.demo" } });
  const department = await prisma.department.create({ data: { organizationId: organization.id, name: "Student Affairs", code: "SA" } });
  const club = await prisma.club.create({ data: { organizationId: organization.id, departmentId: department.id, name: "Innovation Club", description: "Synthetic pilot club" } });

  async function user(fullName: string, email: string) {
    return prisma.user.create({ data: { fullName, email, passwordHash } });
  }
  const admin = await user("Demo Administrator", "admin@eventos.demo");
  const reviewer = await user("Demo Reviewer", "reviewer@eventos.demo");
  const clubAdmin = await user("Demo Club Admin", "club@eventos.demo");
  const coordinator = await user("Demo Coordinator", "coordinator@eventos.demo");
  const volunteer = await user("Demo Volunteer", "volunteer@eventos.demo");

  for (const membership of [
    { userId: admin.id, scopeType: "ORGANIZATION", scopeId: organization.id, role: "ORG_ADMIN" },
    { userId: admin.id, scopeType: "ORGANIZATION", scopeId: organization.id, role: "PLATFORM_ADMIN" },
    { userId: reviewer.id, scopeType: "DEPARTMENT", scopeId: department.id, role: "REVIEWER" },
    { userId: clubAdmin.id, scopeType: "CLUB", scopeId: club.id, role: "CLUB_ADMIN" },
    { userId: coordinator.id, scopeType: "CLUB", scopeId: club.id, role: "COORDINATOR" },
    { userId: volunteer.id, scopeType: "CLUB", scopeId: club.id, role: "VOLUNTEER" },
  ]) {
    await prisma.membership.create({ data: { ...membership, organizationId: organization.id, status: "ACTIVE", joinedAt: new Date() } });
  }

  const otherOrganization = await prisma.organization.create({ data: { name: "Other College (Synthetic)", slug: "other-college", timezone: "UTC" } });
  const otherAdmin = await user("Other Administrator", "other@eventos.demo");
  await prisma.membership.create({ data: { userId: otherAdmin.id, organizationId: otherOrganization.id, scopeType: "ORGANIZATION", scopeId: otherOrganization.id, role: "ORG_ADMIN", status: "ACTIVE", joinedAt: new Date() } });

  const reviewerActor = actorFromUser(reviewer);
  const clubActor = actorFromUser(clubAdmin);
  const coordinatorActor = actorFromUser(coordinator);
  const start = new Date(Date.now() + 7 * DAY);
  const end = new Date(start.getTime() + 6 * 60 * 60 * 1000);
  const { proposal } = await createProposal(clubActor, club.id, {
    title: "Campus Innovation Day",
    summary: "A synthetic campus festival for student projects, workshops, and mentor conversations.",
    description: "Students present working prototypes, join practical workshops, and meet industry mentors in a single campus day.",
    objectives: "Demonstrate learning, encourage collaboration, and connect students with mentors.",
    eventType: "Workshop",
    proposedStartAt: start,
    proposedEndAt: end,
    venue: "Innovation Hall",
    organizer: "Innovation Club",
    targetAudience: "Undergraduate and postgraduate students",
    expectedAttendance: 120,
    capacity: 180,
    eligibility: "Currently enrolled students with a valid college ID",
    benefits: "Practical project exposure, mentor feedback, and campus networking.",
    learningOutcomes: "Build a working prototype and present it to a reviewer.",
    agendaJson: [{ title: "Opening and project showcase", start: "09:00" }, { title: "Mentor workshop", start: "14:00" }],
    guestsJson: [{ name: "Guest Mentor", role: "Product Engineer" }],
    sponsorsJson: [{ name: "Campus Sponsor" }],
    budgetJson: { estimatedMinor: 250000, currency: "INR" },
    resourcesRequested: "Innovation Hall, projectors, chairs, and backup power.",
    institutionalBenefits: "Student engagement, visibility, and industry connections.",
    riskLogistics: "Accessibility, safety, registration support, and a backup power plan.",
  });
  await submitProposal(clubActor, proposal.id);
  await reviewProposal(reviewerActor, proposal.id, { decision: "APPROVED", comments: "Approved for the synthetic pilot." });
  const event = await activateEvent(clubActor, proposal.id);
  await prisma.event.update({ where: { id: event.id }, data: { status: "LIVE", startAt: new Date(Date.now() - 60 * 60 * 1000), endAt: new Date(Date.now() + 5 * 60 * 60 * 1000) } });

  const csv = "Name,Registration ID,Email,Affiliation\nAarav Sharma,REG-001,aarav@example.test,Demo Campus College\nDiya Patel,REG-002,diya@example.test,Demo Campus College\nKabir Singh,REG-003,kabir@example.test,Demo Campus College\nMeera Nair,REG-004,meera@example.test,Demo Campus College\nRohan Verma,REG-005,rohan@example.test,Demo Campus College\n";
  const preview = await previewRegistrationImport(coordinatorActor, event.id, { buffer: Buffer.from(csv), filename: "pilot-participants.csv", mimeType: "text/csv" });
  const imported = await commitRegistrationImport(coordinatorActor, preview.batch.id);
  for (const participant of imported.participants.slice(0, 3)) await checkinParticipant(coordinatorActor, event.id, { participantId: participant.id, method: "MANUAL" });

  const team = await createTeam(clubActor, event.id, { name: "Logistics" });
  await createTask(clubActor, event.id, { title: "Confirm hall setup", description: "Check chairs, projectors, and backup power before doors open.", teamId: team.id, assigneeId: coordinator.id, priority: "HIGH", dueAt: new Date(Date.now() + DAY), status: "IN_PROGRESS" });
  const now = Date.now();
  await createScheduleItem(coordinatorActor, event.id, { title: "Registration and welcome", plannedStartAt: new Date(now - 30 * 60 * 1000), plannedEndAt: new Date(now + 30 * 60 * 1000), location: "Innovation Hall", ownerId: coordinator.id, sequence: 1 });
  await createScheduleItem(coordinatorActor, event.id, { title: "Student project showcase", plannedStartAt: new Date(now + 60 * 60 * 1000), plannedEndAt: new Date(now + 3 * 60 * 60 * 1000), location: "Main stage", ownerId: clubAdmin.id, sequence: 2 });
  await createSession(coordinatorActor, event.id, { title: "Mentor workshop", startAt: new Date(now + 4 * 60 * 60 * 1000), endAt: new Date(now + 5 * 60 * 60 * 1000), venue: "Seminar Room" });
  await createIncident(coordinatorActor, event.id, { title: "Projector needs a backup cable", description: "The main stage projector is intermittently losing signal.", category: "TECHNICAL", severity: "MEDIUM", assignedToId: volunteer.id });
  await createBudgetItem(clubActor, event.id, { itemType: "ESTIMATE", category: "Venue", description: "Innovation Hall hire", amountMinor: 100000, currency: "INR" });
  await createBudgetItem(clubActor, event.id, { itemType: "ACTUAL", category: "Logistics", description: "Printing and attendee materials", amountMinor: 18500, currency: "INR" });
  await createSponsor(clubActor, event.id, { name: "Campus Sponsor", contact: "sponsor@example.test", contributionType: "CASH", committedValueMinor: 150000, receivedValueMinor: 75000, inKindValueMinor: null, currency: "INR", agreedBenefits: "Logo on the event banner" });
  await upsertImpactMetric(clubActor, event.id, { metricKey: "community_reach", label: "Students reached through workshops", plannedValue: 80, actualValue: 64, unit: "students", source: "Workshop attendance register", verificationStatus: "SELF_REPORTED", notes: "Synthetic pilot claim" });
  await saveReportDraft(clubActor, event.id, { narrative: {
    eventSummary: "The pilot event brought student project teams together for showcases and mentor conversations.",
    outcomes: "Students demonstrated working prototypes and received practical mentor feedback.",
    learningBenefits: "Participants practiced presenting, receiving feedback, and collaborating across teams.",
    feedbackSummary: "Synthetic pilot feedback highlights the value of hands-on workshops.",
    lessonsLearned: "Allow more time for registration and confirm AV equipment before the event.",
  } });

  console.log("Seeded synthetic EventOS pilot data with a complete event workspace.");
  console.log("Sign in with admin@eventos.demo / Password123!");
  console.log("Reviewer: reviewer@eventos.demo; club: club@eventos.demo; coordinator: coordinator@eventos.demo; volunteer: volunteer@eventos.demo; other tenant: other@eventos.demo");
}

main().catch((error) => { console.error(error); process.exitCode = 1; }).finally(async () => { await prisma.$disconnect(); });
