import crypto from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "../db";
import { createNotification, recordAudit } from "../audit";
import {
  conflict,
  forbidden,
  invalid,
  jsonSafe,
  notFound,
  type Actor,
} from "../domain";
import {
  hasClubAccess,
  hasOrganizationAdmin,
  requireOrganization,
  requireProposal,
  requireProposalRole,
  type DbClient,
} from "../rbac";
import {
  decisionSchema,
  proposalDraftSchema,
  proposalSubmissionSchema,
  parseInput,
} from "../validation";
import { z } from "zod";

function jsonInput(value: unknown): Prisma.InputJsonValue | undefined {
  if (value === undefined || value === null) return undefined;
  return jsonSafe(value) as Prisma.InputJsonValue;
}

async function requireClub(actor: Actor, clubId: string, db: DbClient) {
  const club = await db.club.findFirst({ where: { id: clubId, deletedAt: null }, include: { department: true } });
  if (!club) notFound("Club not found");
  const context = await requireOrganization(actor, club.organizationId, undefined, db);
  const allowed = hasOrganizationAdmin(context) || hasClubAccess(context, club.id);
  if (!allowed) notFound("Club not found");
  return { club, context };
}

function proposalData(data: z.infer<typeof proposalDraftSchema>) {
  return {
    title: data.title,
    summary: data.summary,
    description: data.description,
    objectives: data.objectives,
    eventType: data.eventType,
    proposedStartAt: data.proposedStartAt ?? null,
    proposedEndAt: data.proposedEndAt ?? null,
    venue: data.venue,
    organizer: data.organizer,
    targetAudience: data.targetAudience,
    expectedAttendance: data.expectedAttendance,
    capacity: data.capacity ?? null,
    eligibility: data.eligibility,
    benefits: data.benefits,
    learningOutcomes: data.learningOutcomes,
    agendaJson: jsonInput(data.agendaJson),
    guestsJson: jsonInput(data.guestsJson),
    sponsorsJson: jsonInput(data.sponsorsJson),
    budgetJson: jsonInput(data.budgetJson),
    resourcesRequested: data.resourcesRequested,
    institutionalBenefits: data.institutionalBenefits,
    riskLogistics: data.riskLogistics,
    declarationJson: jsonInput(data.declarationJson),
  };
}

async function nextVersionNumber(db: DbClient, proposalId: string): Promise<number> {
  const latest = await db.proposalVersion.findFirst({
    where: { proposalId }, orderBy: { versionNumber: "desc" }, select: { versionNumber: true },
  });
  return (latest?.versionNumber ?? 0) + 1;
}

async function createDraftVersion(
  db: DbClient,
  proposalId: string,
  data: z.infer<typeof proposalDraftSchema>,
  actor: Actor,
) {
  const version = await db.proposalVersion.create({
    data: {
      proposalId,
      versionNumber: await nextVersionNumber(db, proposalId),
      contentSnapshot: jsonInput(data) ?? {},
      status: "DRAFT",
      createdById: actor.id,
    },
  });
  await db.eventProposal.update({
    where: { id: proposalId },
    data: { currentVersionId: version.id, ...proposalData(data), status: "DRAFT" },
  });
  return version;
}

export async function createProposal(actor: Actor, clubId: string, input: unknown) {
  const data = parseInput(proposalDraftSchema, input);
  return prisma.$transaction(async (db) => {
    const { club } = await requireClub(actor, clubId, db);
    const proposal = await db.eventProposal.create({
      data: {
        organizationId: club.organizationId,
        departmentId: club.departmentId,
        clubId: club.id,
        ...proposalData(data),
        status: "DRAFT",
        createdById: actor.id,
      },
    });
    const version = await createDraftVersion(db, proposal.id, data, actor);
    await recordAudit({ organizationId: club.organizationId, actorId: actor.id, action: "proposal.created", entityType: "EventProposal", entityId: proposal.id, after: { proposal, version } }, db);
    return { proposal, version };
  });
}

export async function updateProposal(actor: Actor, proposalId: string, input: unknown) {
  const data = parseInput(proposalDraftSchema, input);
  return prisma.$transaction(async (db) => {
    const access = await requireProposalRole(actor, proposalId, "manage", db);
    if (!["DRAFT", "CHANGES_REQUESTED"].includes(access.proposal.status)) {
      conflict("Submitted proposal versions are immutable; request a revision instead");
    }
    const before = access.proposal;
    const version = await createDraftVersion(db, proposalId, data, actor);
    await recordAudit({ organizationId: before.organizationId, actorId: actor.id, action: "proposal.revised", entityType: "EventProposal", entityId: proposalId, before: { status: before.status, versionId: before.currentVersionId }, after: { proposalId, versionId: version.id } }, db);
    return { proposal: await db.eventProposal.findUniqueOrThrow({ where: { id: proposalId } }), version };
  });
}

async function notifyReviewers(db: DbClient, proposal: { organizationId: string; departmentId: string; id: string; title: string }, actor: Actor) {
  const reviewers = await db.membership.findMany({
    where: {
      organizationId: proposal.organizationId,
      status: "ACTIVE",
      OR: [
        { scopeType: "ORGANIZATION", scopeId: proposal.organizationId, role: { in: ["ORG_ADMIN", "PLATFORM_ADMIN"] } },
        { scopeType: "DEPARTMENT", scopeId: proposal.departmentId, role: { in: ["REVIEWER", "DEPARTMENT_ADMIN"] } },
      ],
    },
    select: { userId: true }, distinct: ["userId"],
  });
  for (const reviewer of reviewers) {
    if (reviewer.userId === actor.id) continue;
    await createNotification({ recipientUserId: reviewer.userId, organizationId: proposal.organizationId, proposalId: proposal.id, type: "proposal.submitted", title: "Proposal awaiting review", body: `${proposal.title} was submitted for department review.` }, db);
  }
}

async function notifyProposalOwners(db: DbClient, proposal: { id: string; organizationId: string; clubId: string; title: string }, decision: string) {
  const owners = await db.membership.findMany({
    where: {
      organizationId: proposal.organizationId,
      status: "ACTIVE",
      OR: [
        { scopeType: "ORGANIZATION", scopeId: proposal.organizationId, role: { in: ["ORG_ADMIN", "PLATFORM_ADMIN"] } },
        { scopeType: "CLUB", scopeId: proposal.clubId, role: { in: ["CLUB_ADMIN", "COORDINATOR"] } },
      ],
    },
    select: { userId: true }, distinct: ["userId"],
  });
  for (const owner of owners) {
    await createNotification({ recipientUserId: owner.userId, organizationId: proposal.organizationId, proposalId: proposal.id, type: "proposal.decision", title: `Proposal ${decision.toLowerCase().replaceAll("_", " ")}`, body: `${proposal.title}: ${decision.toLowerCase().replaceAll("_", " ")}.` }, db);
  }
}

export async function submitProposal(actor: Actor, proposalId: string) {
  return prisma.$transaction(async (db) => {
    const access = await requireProposalRole(actor, proposalId, "submit", db);
    if (access.proposal.status !== "DRAFT" && access.proposal.status !== "CHANGES_REQUESTED") {
      conflict("Proposal cannot be submitted in its current state");
    }
    const current = await db.proposalVersion.findUnique({ where: { id: access.proposal.currentVersionId ?? "" } });
    if (!current || current.status !== "DRAFT") conflict("Revise the proposal before resubmitting it");
    const snapshot = parseInput(proposalDraftSchema, current.contentSnapshot);
    parseInput(proposalSubmissionSchema, snapshot);
    const submittedAt = new Date();
    const version = await db.proposalVersion.update({
      where: { id: current.id },
      data: { status: "SUBMITTED", submittedAt, submittedById: actor.id },
    });
    const proposal = await db.eventProposal.update({
      where: { id: proposalId },
      data: { status: "SUBMITTED", currentVersionId: current.id, ...proposalData(snapshot) },
    });
    await notifyReviewers(db, access.proposal, actor);
    await recordAudit({ organizationId: access.proposal.organizationId, actorId: actor.id, action: "proposal.submitted", entityType: "ProposalVersion", entityId: version.id, before: { proposalStatus: access.proposal.status, versionId: current.id }, after: { proposalStatus: "SUBMITTED", versionId: version.id } }, db);
    return { proposal, version };
  });
}

export async function reviewProposal(actor: Actor, proposalId: string, input: unknown) {
  const data = parseInput(decisionSchema, input);
  return prisma.$transaction(async (db) => {
    const access = await requireProposalRole(actor, proposalId, "review", db);
    if (access.proposal.status !== "SUBMITTED") conflict("Only a submitted proposal can be reviewed");
    const version = await db.proposalVersion.findUnique({ where: { id: access.proposal.currentVersionId ?? "" } });
    if (!version || version.status !== "SUBMITTED") conflict("The current submitted version is not available");
    const before = access.proposal;
    const action = await db.approvalAction.create({
      data: { proposalId, proposalVersionId: version.id, reviewerId: actor.id, decision: data.decision, comments: data.comments || null, stage: "department" },
    });
    const status = data.decision === "APPROVED" ? "APPROVED" : data.decision === "REJECTED" ? "REJECTED" : "CHANGES_REQUESTED";
    await db.eventProposal.update({ where: { id: proposalId }, data: { status } });
    await db.proposalVersion.update({ where: { id: version.id }, data: { status } });
    await notifyProposalOwners(db, access.proposal, status);
    await recordAudit({ organizationId: before.organizationId, actorId: actor.id, action: "proposal.reviewed", entityType: "ApprovalAction", entityId: action.id, before: { status: before.status, versionId: version.id }, after: { status, decision: data.decision, comments: data.comments || null } }, db);
    return { action, status };
  });
}

export async function addProposalComment(actor: Actor, proposalId: string, input: { sectionKey?: string; body: string; versionId?: string }) {
  const data = parseInput(z.object({ sectionKey: z.string().max(100).optional(), body: z.string().trim().min(1).max(10_000), versionId: z.string().uuid().optional() }), input);
  return prisma.$transaction(async (db) => {
    const access = await requireProposal(actor, proposalId, db);
    if (!access.canManage && !access.canReview) forbidden();
    const version = data.versionId
      ? await db.proposalVersion.findFirst({ where: { id: data.versionId, proposalId } })
      : await db.proposalVersion.findUnique({ where: { id: access.proposal.currentVersionId ?? "" } });
    if (!version) notFound("Proposal version not found");
    const comment = await db.proposalComment.create({
      data: { proposalId, proposalVersionId: version.id, sectionKey: data.sectionKey, authorId: actor.id, body: data.body },
    });
    await recordAudit({ organizationId: access.proposal.organizationId, actorId: actor.id, action: "proposal.commented", entityType: "ProposalComment", entityId: comment.id, after: comment }, db);
    return comment;
  });
}

export async function getProposal(actor: Actor, proposalId: string) {
  const access = await requireProposal(actor, proposalId);
  const [versions, actions, comments] = await Promise.all([
    prisma.proposalVersion.findMany({ where: { proposalId }, orderBy: { versionNumber: "desc" } }),
    prisma.approvalAction.findMany({ where: { proposalId }, orderBy: { decidedAt: "desc" } }),
    prisma.proposalComment.findMany({ where: { proposalId }, orderBy: { createdAt: "desc" } }),
  ]);
  return { ...access, versions, actions, comments };
}

export async function listProposals(actor: Actor) {
  const memberships = await prisma.membership.findMany({ where: { userId: actor.id, status: "ACTIVE" } });
  const scopes = memberships.flatMap((membership) => {
    if (membership.scopeType === "ORGANIZATION" && ["ORG_ADMIN", "PLATFORM_ADMIN"].includes(membership.role)) {
      return [{ organizationId: membership.organizationId }];
    }
    if (membership.scopeType === "DEPARTMENT" && ["DEPARTMENT_ADMIN", "REVIEWER"].includes(membership.role)) {
      return [{ organizationId: membership.organizationId, departmentId: membership.scopeId }];
    }
    if (membership.scopeType === "CLUB" && ["CLUB_ADMIN", "COORDINATOR", "VOLUNTEER"].includes(membership.role)) {
      return [{ organizationId: membership.organizationId, clubId: membership.scopeId }];
    }
    return [];
  });
  if (!scopes.length) return [];
  return prisma.eventProposal.findMany({
    where: { deletedAt: null, OR: scopes },
    include: { club: true, department: true, versions: { orderBy: { versionNumber: "desc" }, take: 1 } },
    orderBy: { updatedAt: "desc" },
  });
}

export async function activateEvent(actor: Actor, proposalId: string) {
  return prisma.$transaction(async (db) => {
    const access = await requireProposalRole(actor, proposalId, "manage", db);
    if (access.proposal.status !== "APPROVED") conflict("Only an approved proposal can activate an event workspace");
    const version = await db.proposalVersion.findUnique({ where: { id: access.proposal.currentVersionId ?? "" } });
    if (!version || version.status !== "APPROVED") notFound("Approved proposal version not found");
    const approval = await db.approvalAction.findFirst({ where: { proposalId, proposalVersionId: version.id, decision: "APPROVED" } });
    if (!approval) conflict("The exact current version has not been approved");
    const existing = await db.event.findFirst({ where: { proposalId } });
    if (existing) return existing;
    let eventCode = "";
    for (let attempt = 0; attempt < 10; attempt += 1) {
      eventCode = `EVT-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
      const duplicate = await db.event.findUnique({ where: { organizationId_eventCode: { organizationId: access.proposal.organizationId, eventCode } } });
      if (!duplicate) break;
    }
    const event = await db.event.create({
      data: {
        organizationId: access.proposal.organizationId,
        proposalId,
        approvedProposalVersionId: version.id,
        title: access.proposal.title,
        eventCode,
        venue: access.proposal.venue,
        startAt: access.proposal.proposedStartAt,
        endAt: access.proposal.proposedEndAt,
        ownerId: actor.id,
        status: "PLANNING",
      },
    });
    const existingMembership = await db.membership.findFirst({ where: { userId: actor.id, organizationId: event.organizationId, scopeType: "EVENT", scopeId: event.id, role: "COORDINATOR" } });
    if (!existingMembership) {
      await db.membership.create({ data: { userId: actor.id, organizationId: event.organizationId, scopeType: "EVENT", scopeId: event.id, role: "COORDINATOR", status: "ACTIVE", joinedAt: new Date() } });
    }
    await recordAudit({ organizationId: event.organizationId, eventId: event.id, actorId: actor.id, action: "event.activated", entityType: "Event", entityId: event.id, after: { event, approvedProposalVersionId: version.id, snapshotKeys: Object.keys(version.contentSnapshot as object) } }, db);
    return event;
  });
}
