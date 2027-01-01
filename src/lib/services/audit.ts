import { prisma } from "../db";
import { notFound, type Actor } from "../domain";
import {
  hasClubAccess,
  hasDepartmentAccess,
  hasOrganizationAdmin,
  hasOrganizationAudit,
  requireEvent,
  requireOrganization,
  requireProposal,
  type AccessContext,
} from "../rbac";

export type AuditFilters = {
  actorId?: string;
  eventId?: string;
  action?: string;
  from?: Date;
  to?: Date;
  cursor?: string;
  limit?: number;
};

type AuditRow = {
  organizationId: string;
  eventId: string | null;
  actorId: string | null;
  entityType: string;
  entityId: string;
};

const DEPARTMENT_VIEW_ROLES = ["DEPARTMENT_ADMIN", "DEPARTMENT_COORDINATOR", "REVIEWER", "AUDITOR"];
const CLUB_VIEW_ROLES = ["CLUB_ADMIN", "COORDINATOR", "VOLUNTEER"];

async function canReadProposal(actor: Actor, proposalId: string, organizationId: string) {
  try {
    const access = await requireProposal(actor, proposalId);
    return access.proposal.organizationId === organizationId;
  } catch { return false; }
}

async function canReadMembership(actor: Actor, context: AccessContext, membershipId: string) {
  const membership = await prisma.membership.findFirst({ where: { id: membershipId, organizationId: context.organizationId } });
  if (!membership) return false;
  if (membership.userId === actor.id) return true;
  if (membership.scopeType === "ORGANIZATION") return false;
  if (membership.scopeType === "DEPARTMENT") return hasDepartmentAccess(context, membership.scopeId, DEPARTMENT_VIEW_ROLES);
  if (membership.scopeType === "CLUB") return hasClubAccess(context, membership.scopeId, CLUB_VIEW_ROLES);
  if (membership.scopeType === "EVENT") {
    try { await requireEvent(actor, membership.scopeId); return true; } catch { return false; }
  }
  if (membership.scopeType === "TEAM") {
    const team = await prisma.team.findFirst({ where: { id: membership.scopeId, event: { organizationId: context.organizationId } }, select: { eventId: true } });
    if (!team) return false;
    try { await requireEvent(actor, team.eventId); return true; } catch { return false; }
  }
  return false;
}

async function canReadAudit(actor: Actor, context: AccessContext, row: AuditRow) {
  if (hasOrganizationAdmin(context) || hasOrganizationAudit(context)) return true;
  if (row.eventId) {
    try {
      const access = await requireEvent(actor, row.eventId);
      if (access.event.organizationId !== row.organizationId) return false;
      // Event membership alone does not grant access to other people's audit
      // history. Operational/audit roles retain their existing visibility;
      // restricted members can still see their own activity.
      return access.canAudit || row.actorId === actor.id;
    } catch { return false; }
  }
  if (row.entityType === "EventProposal") return canReadProposal(actor, row.entityId, row.organizationId);
  if (["ProposalVersion", "ApprovalAction", "ProposalComment"].includes(row.entityType)) {
    let proposalId: string | null = null;
    if (row.entityType === "ProposalVersion") {
      proposalId = (await prisma.proposalVersion.findFirst({ where: { id: row.entityId }, select: { proposalId: true } }))?.proposalId ?? null;
    } else if (row.entityType === "ApprovalAction") {
      proposalId = (await prisma.approvalAction.findFirst({ where: { id: row.entityId }, select: { proposalId: true } }))?.proposalId ?? null;
    } else {
      proposalId = (await prisma.proposalComment.findFirst({ where: { id: row.entityId }, select: { proposalId: true } }))?.proposalId ?? null;
    }
    return proposalId ? canReadProposal(actor, proposalId, row.organizationId) : false;
  }
  if (row.entityType === "Club") {
    const club = await prisma.club.findFirst({ where: { id: row.entityId, organizationId: row.organizationId, deletedAt: null }, select: { id: true, departmentId: true } });
    return Boolean(club && (hasClubAccess(context, club.id, CLUB_VIEW_ROLES) || hasDepartmentAccess(context, club.departmentId, DEPARTMENT_VIEW_ROLES)));
  }
  if (row.entityType === "Department") {
    const department = await prisma.department.findFirst({ where: { id: row.entityId, organizationId: row.organizationId, deletedAt: null }, select: { id: true } });
    return Boolean(department && hasDepartmentAccess(context, department.id, DEPARTMENT_VIEW_ROLES));
  }
  if (row.entityType === "Membership") return canReadMembership(actor, context, row.entityId);
  if (row.entityType === "User") return row.actorId === actor.id;
  if (row.entityType === "FileAsset") {
    const asset = await prisma.fileAsset.findFirst({ where: { id: row.entityId, organizationId: row.organizationId }, select: { eventId: true, proposalId: true } });
    if (!asset) return false;
    if (asset.eventId) {
      try { await requireEvent(actor, asset.eventId); return true; } catch { return false; }
    }
    if (asset.proposalId) return canReadProposal(actor, asset.proposalId, row.organizationId);
    return context.memberships.some((membership) => membership.scopeType === "DEPARTMENT" && ["DEPARTMENT_ADMIN", "AUDITOR"].includes(membership.role));
  }
  // Organization-level and legacy records are visible only to their author or
  // an oversight role. Event-linked records were handled above.
  return row.actorId === actor.id;
}

export async function listAuditEventsPage(actor: Actor, organizationId: string, filters: AuditFilters = {}) {
  const context = await requireOrganization(actor, organizationId);
  if (filters.eventId) {
    const access = await requireEvent(actor, filters.eventId);
    if (access.event.organizationId !== organizationId) notFound("Event not found");
  }
  const limit = Math.max(1, Math.min(filters.limit ?? 200, 500));
  const rows = await prisma.auditEvent.findMany({
    where: {
      organizationId,
      actorId: filters.actorId,
      eventId: filters.eventId,
      action: filters.action ? { contains: filters.action } : undefined,
      createdAt: filters.from || filters.to ? { gte: filters.from, lte: filters.to } : undefined,
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit + 1,
    ...(filters.cursor ? { cursor: { id: filters.cursor }, skip: 1 } : {}),
  });
  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit);
  const items = [];
  for (const row of page) if (await canReadAudit(actor, context, row)) items.push(row);
  return { items, nextCursor: hasMore ? page[page.length - 1]?.id ?? null : null, hasMore };
}

export async function listAuditEvents(actor: Actor, organizationId: string, filters: AuditFilters = {}) {
  return (await listAuditEventsPage(actor, organizationId, { ...filters, limit: filters.limit ?? 200 })).items;
}
