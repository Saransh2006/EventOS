import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "./db";
import { forbidden, notFound, type Actor, type Role } from "./domain";

export type DbClient = Prisma.TransactionClient;
export type AccessContext = {
  userId: string;
  organizationId: string;
  memberships: Array<{ id: string; scopeType: string; scopeId: string; role: string }>;
};

const ORG_ADMIN_ROLES = new Set(["ORG_ADMIN", "PLATFORM_ADMIN"]);
const DEPARTMENT_REVIEW_ROLES = new Set(["DEPARTMENT_ADMIN", "REVIEWER"]);
const DEPARTMENT_VIEW_ROLES = new Set(["DEPARTMENT_ADMIN", "DEPARTMENT_COORDINATOR", "REVIEWER", "AUDITOR"]);
const CLUB_MANAGE_ROLES = new Set(["CLUB_ADMIN", "COORDINATOR"]);
const EVENT_MANAGE_ROLES = new Set(["ORG_ADMIN", "CLUB_ADMIN", "COORDINATOR"]);

async function activeUser(db: DbClient, userId: string) {
  const user = await db.user.findFirst({ where: { id: userId, accountStatus: "ACTIVE", deletedAt: null }, select: { id: true, email: true, fullName: true, sessionVersion: true } });
  if (!user) notFound("Account not found or inactive");
  return user;
}

export async function requireOrganization(actor: Actor, organizationId: string, roles?: readonly Role[], db: DbClient = prisma): Promise<AccessContext> {
  await activeUser(db, actor.id);
  const organization = await db.organization.findFirst({ where: { id: organizationId, status: "ACTIVE", deletedAt: null }, select: { id: true } });
  if (!organization) notFound("Organization not found");
  const memberships = await db.membership.findMany({ where: { userId: actor.id, organizationId, status: "ACTIVE" }, select: { id: true, scopeType: true, scopeId: true, role: true } });
  if (!memberships.length) notFound("Organization not found");
  if (roles && !memberships.some((membership) => roles.includes(membership.role as Role))) forbidden();
  return { userId: actor.id, organizationId, memberships };
}

export function hasOrganizationAdmin(context: AccessContext, organizationId = context.organizationId): boolean {
  return context.memberships.some((m) => m.scopeType === "ORGANIZATION" && m.scopeId === organizationId && ORG_ADMIN_ROLES.has(m.role));
}

export function hasOrganizationAudit(context: AccessContext): boolean {
  return context.memberships.some((m) => m.scopeType === "ORGANIZATION" && m.scopeId === context.organizationId && m.role === "AUDITOR");
}

export function hasDepartmentAccess(context: AccessContext, departmentId: string, roles: readonly string[] = [...DEPARTMENT_REVIEW_ROLES]): boolean {
  const allowed = new Set(roles);
  return context.memberships.some((m) => m.scopeType === "DEPARTMENT" && m.scopeId === departmentId && allowed.has(m.role));
}

export function hasClubAccess(context: AccessContext, clubId: string, roles: readonly string[] = [...CLUB_MANAGE_ROLES]): boolean {
  const allowed = new Set(roles);
  return context.memberships.some((m) => m.scopeType === "CLUB" && m.scopeId === clubId && allowed.has(m.role));
}

export function hasEventAccess(context: AccessContext, eventId: string, roles: readonly string[] = [...EVENT_MANAGE_ROLES]): boolean {
  const allowed = new Set(roles);
  return context.memberships.some((m) => m.scopeType === "EVENT" && m.scopeId === eventId && allowed.has(m.role));
}

export async function requireProposal(actor: Actor, proposalId: string, db: DbClient = prisma) {
  const proposal = await db.eventProposal.findFirst({ where: { id: proposalId, deletedAt: null }, include: { department: true, club: true } });
  if (!proposal) notFound("Proposal not found");
  const context = await requireOrganization(actor, proposal.organizationId, undefined, db);
  const canReview = hasOrganizationAdmin(context) || hasDepartmentAccess(context, proposal.departmentId);
  const canManage = hasOrganizationAdmin(context) || hasClubAccess(context, proposal.clubId);
  const canView = canReview || canManage || hasDepartmentAccess(context, proposal.departmentId, [...DEPARTMENT_VIEW_ROLES]) || hasClubAccess(context, proposal.clubId, ["VOLUNTEER"]);
  if (!canView) notFound("Proposal not found");
  return { proposal, context, canReview, canManage, canView };
}

export async function requireProposalRole(actor: Actor, proposalId: string, capability: "submit" | "review" | "manage", db: DbClient = prisma) {
  const access = await requireProposal(actor, proposalId, db);
  if (capability === "review" && !access.canReview) forbidden();
  if (capability === "submit") {
    const allowed = hasOrganizationAdmin(access.context) || hasClubAccess(access.context, access.proposal.clubId, ["CLUB_ADMIN"]);
    if (!allowed) forbidden("Only a club administrator or organization administrator can submit a proposal");
  }
  if (capability === "manage" && !access.canManage) forbidden();
  return access;
}

export async function requireEvent(actor: Actor, eventId: string, db: DbClient = prisma) {
  const event = await db.event.findFirst({ where: { id: eventId }, include: { proposal: { include: { club: true, department: true } } } });
  if (!event) notFound("Event not found");
  const context = await requireOrganization(actor, event.organizationId, undefined, db);
  const eventMembership = context.memberships.find((m) => m.scopeType === "EVENT" && m.scopeId === event.id);
  const isEventMember = Boolean(eventMembership);
  const eventMembershipRole = eventMembership?.role ?? null;
  const teamScopeIds = context.memberships.filter((m) => m.scopeType === "TEAM").map((m) => m.scopeId);
  const teamMembership = teamScopeIds.length ? await db.teamMembership.findFirst({ where: { userId: actor.id, team: { id: { in: teamScopeIds }, eventId: event.id } }, select: { id: true, teamId: true, role: true } }) : null;
  const isTeamMember = Boolean(teamMembership);
  const canManage = hasOrganizationAdmin(context) || hasClubAccess(context, event.proposal.clubId) || hasEventAccess(context, event.id);
  const canReview = hasOrganizationAdmin(context) || hasDepartmentAccess(context, event.proposal.departmentId);
  const canViewDepartment = hasDepartmentAccess(context, event.proposal.departmentId, [...DEPARTMENT_VIEW_ROLES]);
  const canViewClub = hasClubAccess(context, event.proposal.clubId, ["VOLUNTEER"]);
  const canView = canManage || canReview || canViewDepartment || canViewClub || isEventMember || isTeamMember;
  if (!canView) notFound("Event not found");
  return {
    event,
    context,
    canManage,
    canReview,
    canViewDepartment,
    canViewClub,
    canView,
    canAudit: canManage || canReview || canViewDepartment || hasOrganizationAudit(context),
    isEventMember,
    eventMembershipRole,
    isParticipant: eventMembership?.role === "PARTICIPANT",
    isTeamMember,
    isTeamLead: teamMembership?.role === "LEAD",
    teamMembership,
  };
}

export function canViewEventOperations(access: Awaited<ReturnType<typeof requireEvent>>) {
  return access.canManage || access.canReview || access.canViewDepartment || access.isTeamMember || access.canViewClub || (access.isEventMember && !access.isParticipant);
}

export async function requireEventRole(actor: Actor, eventId: string, capability: "manage" | "review" | "participants" | "participants:summary" | "finance" | "finance:write" | "audit", db: DbClient = prisma) {
  const access = await requireEvent(actor, eventId, db);
  if (capability === "manage" || capability === "finance:write") {
    if (!access.canManage) forbidden();
  }
  if (capability === "review" && !access.canReview) forbidden();
  if (capability === "participants" && !access.canManage) forbidden("Participant details require event management access");
  if (capability === "participants:summary" && !canViewEventOperations(access)) forbidden("Participant summaries require operational event access");
  if (capability === "finance" && !access.canManage && !access.canReview && !access.canViewDepartment) forbidden();
  if (capability === "audit" && !access.canAudit) forbidden();
  return access;
}

export function actorFromUser(user: { id: string; email: string; fullName: string; sessionVersion: number }): Actor {
  return { id: user.id, email: user.email, name: user.fullName, sessionVersion: user.sessionVersion };
}

/** Validate an assignee against the requested event, including team membership.
 * Organization-wide membership alone is not sufficient for event assignment. */
export async function requireEventUser(db: DbClient, organizationId: string, eventId: string, userId?: string | null) {
  if (!userId) return;
  const memberships = await db.membership.findMany({ where: { userId, organizationId, status: "ACTIVE" }, select: { scopeType: true, scopeId: true, role: true } });
  if (!memberships.length) notFound("Assignee is not an active organization member");
  const event = await db.event.findUnique({ where: { id: eventId }, include: { proposal: { select: { clubId: true, departmentId: true } } } });
  if (!event || event.organizationId !== organizationId) notFound("Event not found");
  const teamScopeIds = memberships.filter((membership) => membership.scopeType === "TEAM").map((membership) => membership.scopeId);
  const teamMembership = teamScopeIds.length ? await db.teamMembership.findFirst({ where: { userId, team: { id: { in: teamScopeIds }, eventId } }, select: { id: true } }) : null;
  const allowed = memberships.some((membership) =>
    (["ORG_ADMIN", "PLATFORM_ADMIN"].includes(membership.role) && membership.scopeType === "ORGANIZATION" && membership.scopeId === organizationId) ||
    (membership.scopeType === "DEPARTMENT" && membership.scopeId === event.proposal.departmentId) ||
    (membership.scopeType === "CLUB" && membership.scopeId === event.proposal.clubId) ||
    (membership.scopeType === "EVENT" && membership.scopeId === event.id)
  ) || Boolean(teamMembership);
  if (!allowed) notFound("Assignee is not a member of this event scope");
}
