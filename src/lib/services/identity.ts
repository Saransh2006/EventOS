import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "../db";
import { recordAudit } from "../audit";
import {
  forbidden,
  invalid,
  notFound,
  ROLES,
  SCOPE_TYPES,
  type Actor,
  type Role,
  type ScopeType,
} from "../domain";
import {
  hasClubAccess,
  hasDepartmentAccess,
  hasOrganizationAdmin,
  requireOrganization,
  type AccessContext,
  type DbClient,
} from "../rbac";
import { membershipSchema, organizationSchema, passwordResetSchema, resetPasswordSchema, parseInput } from "../validation";

function hashToken(token: string): string { return crypto.createHash("sha256").update(token).digest("hex"); }
function rawToken(): string { return crypto.randomBytes(32).toString("base64url"); }

async function requirePlatformAdmin(actor: Actor, db: DbClient) {
  const user = await db.user.findFirst({ where: { id: actor.id, accountStatus: "ACTIVE", deletedAt: null }, select: { id: true } });
  if (!user) notFound("Account not found or inactive");
  const membership = await db.membership.findFirst({ where: { userId: actor.id, role: "PLATFORM_ADMIN", status: "ACTIVE" }, select: { id: true } });
  if (!membership) forbidden("Platform administrator access is required");
}

type ScopeDetails = { departmentId?: string; clubId?: string; eventId?: string; teamId?: string };

async function scopeDetails(db: DbClient, organizationId: string, scopeType: ScopeType, scopeId: string): Promise<ScopeDetails> {
  if (scopeType === "ORGANIZATION") {
    if (scopeId !== organizationId) notFound("Organization scope not found");
    return {};
  }
  if (scopeType === "DEPARTMENT") {
    const record = await db.department.findFirst({ where: { id: scopeId, organizationId, deletedAt: null } });
    if (!record) notFound("Department not found");
    return { departmentId: record.id };
  }
  if (scopeType === "CLUB") {
    const record = await db.club.findFirst({ where: { id: scopeId, organizationId, deletedAt: null } });
    if (!record) notFound("Club not found");
    return { departmentId: record.departmentId, clubId: record.id };
  }
  if (scopeType === "EVENT") {
    const record = await db.event.findFirst({ where: { id: scopeId, organizationId }, include: { proposal: true } });
    if (!record) notFound("Event not found");
    return { departmentId: record.proposal.departmentId, clubId: record.proposal.clubId, eventId: record.id };
  }
  const record = await db.team.findFirst({ where: { id: scopeId, event: { organizationId } }, include: { event: { include: { proposal: true } } } });
  if (!record) notFound("Team not found");
  return { departmentId: record.event.proposal.departmentId, clubId: record.event.proposal.clubId, eventId: record.eventId, teamId: record.id };
}

function assertRoleScope(role: Role, scopeType: ScopeType) {
  const allowed: Record<Role, ScopeType[]> = {
    PLATFORM_ADMIN: ["ORGANIZATION"],
    ORG_ADMIN: ["ORGANIZATION"],
    DEPARTMENT_ADMIN: ["DEPARTMENT"],
    DEPARTMENT_COORDINATOR: ["DEPARTMENT"],
    REVIEWER: ["DEPARTMENT"],
    CLUB_ADMIN: ["CLUB"],
    COORDINATOR: ["CLUB", "EVENT"],
    TEAM_LEAD: ["TEAM"],
    VOLUNTEER: ["CLUB", "TEAM", "EVENT"],
    AUDITOR: ["ORGANIZATION", "DEPARTMENT"],
    PARTICIPANT: ["EVENT"],
  };
  if (!allowed[role].includes(scopeType)) invalid(`Role ${role} cannot be assigned at ${scopeType} scope`);
}

async function authorizeScopeAdmin(
  actor: Actor,
  organizationId: string,
  scopeType: ScopeType,
  scopeId: string,
  targetRole: Role,
  db: DbClient,
): Promise<AccessContext> {
  const context = await requireOrganization(actor, organizationId, undefined, db);
  const details = await scopeDetails(db, organizationId, scopeType, scopeId);
  assertRoleScope(targetRole, scopeType);
  const orgAdmin = hasOrganizationAdmin(context);
  const departmentAdmin = details.departmentId ? hasDepartmentAccess(context, details.departmentId, ["DEPARTMENT_ADMIN"]) : false;
  const clubAdmin = details.clubId ? hasClubAccess(context, details.clubId, ["CLUB_ADMIN"]) : false;
  if (!orgAdmin && !departmentAdmin && !clubAdmin) forbidden("You cannot administer this scope");
  if (["PLATFORM_ADMIN", "ORG_ADMIN", "DEPARTMENT_ADMIN", "CLUB_ADMIN"].includes(targetRole) && !orgAdmin && !departmentAdmin) {
    forbidden("You cannot grant this administrative role");
  }
  if (["REVIEWER", "DEPARTMENT_COORDINATOR"].includes(targetRole) && !orgAdmin && !departmentAdmin) forbidden("You cannot grant reviewer access");
  if (targetRole === "PLATFORM_ADMIN" && !context.memberships.some((m) => m.role === "PLATFORM_ADMIN")) forbidden("Only a platform administrator can grant platform access");
  return context;
}

export async function createOrganization(actor: Actor, input: unknown) {
  const data = parseInput(organizationSchema, input);
  return prisma.$transaction(async (db) => {
    await requirePlatformAdmin(actor, db);
    const organization = await db.organization.create({ data: { ...data, contactEmail: data.contactEmail || null } });
    await db.membership.create({ data: { userId: actor.id, organizationId: organization.id, scopeType: "ORGANIZATION", scopeId: organization.id, role: "ORG_ADMIN", status: "ACTIVE", invitedById: actor.id, joinedAt: new Date() } });
    await recordAudit({ organizationId: organization.id, actorId: actor.id, action: "organization.created", entityType: "Organization", entityId: organization.id, after: organization }, db);
    return organization;
  });
}

export async function createDepartment(actor: Actor, organizationId: string, input: unknown) {
  const data = parseInput(z.object({ name: z.string().trim().min(1).max(200), code: z.string().trim().min(1).max(50), reviewerPolicy: z.string().max(20000).optional() }), input);
  return prisma.$transaction(async (db) => {
    const context = await requireOrganization(actor, organizationId, undefined, db);
    if (!hasOrganizationAdmin(context)) forbidden("Organization administrator access is required");
    const department = await db.department.create({ data: { organizationId, ...data } });
    await recordAudit({ organizationId, actorId: actor.id, action: "department.created", entityType: "Department", entityId: department.id, after: department }, db);
    return department;
  });
}

export async function createClub(actor: Actor, organizationId: string, input: unknown) {
  const data = parseInput(z.object({ name: z.string().trim().min(1).max(200), departmentId: z.string().uuid(), description: z.string().max(10000).optional() }), input);
  return prisma.$transaction(async (db) => {
    const context = await requireOrganization(actor, organizationId, undefined, db);
    const department = await db.department.findFirst({ where: { id: data.departmentId, organizationId, deletedAt: null } });
    if (!department) notFound("Department not found");
    if (!hasOrganizationAdmin(context) && !hasDepartmentAccess(context, department.id, ["DEPARTMENT_ADMIN"])) forbidden("You cannot create a club in this department");
    const club = await db.club.create({ data: { organizationId, ...data } });
    await recordAudit({ organizationId, actorId: actor.id, action: "club.created", entityType: "Club", entityId: club.id, after: club }, db);
    return club;
  });
}

export async function inviteUser(actor: Actor, organizationId: string, input: unknown) {
  const data = parseInput(z.object({
    email: z.string().trim().email().transform((v) => v.toLowerCase()),
    role: z.enum(ROLES), scopeType: z.enum(SCOPE_TYPES), scopeId: z.string().min(1),
  }), input);
  return prisma.$transaction(async (db) => {
    await authorizeScopeAdmin(actor, organizationId, data.scopeType, data.scopeId, data.role, db);
    const token = rawToken();
    const invitation = await db.invitation.create({
      data: { organizationId, email: data.email, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 7 * 86400000), invitedById: actor.id, role: data.role, scopeType: data.scopeType, scopeId: data.scopeId },
    });
    await recordAudit({ organizationId, actorId: actor.id, action: "user.invited", entityType: "Invitation", entityId: invitation.id, after: { email: data.email, role: data.role, scopeType: data.scopeType, scopeId: data.scopeId } }, db);
    return { invitation, ...(process.env.NODE_ENV === "production" ? {} : { rawToken: token }) };
  });
}

export async function acceptInvitation(input: unknown) {
  const data = parseInput(z.object({ token: z.string().min(20), fullName: z.string().trim().min(2).max(200), password: z.string().min(12).max(200) }), input);
  return prisma.$transaction(async (db) => {
    const invitation = await db.invitation.findFirst({ where: { tokenHash: hashToken(data.token), acceptedAt: null, expiresAt: { gt: new Date() } }, include: { organization: true } });
    if (!invitation) invalid("Invitation is invalid, expired, or already used");
    const role = invitation.role as Role;
    const scopeType = invitation.scopeType as ScopeType;
    if (!ROLES.includes(role) || !SCOPE_TYPES.includes(scopeType)) invalid("Invitation scope is invalid");
    await scopeDetails(db, invitation.organizationId, scopeType, invitation.scopeId);
    assertRoleScope(role, scopeType);
    const existing = await db.user.findUnique({ where: { email: invitation.email } });
    if (existing) invalid("An account with this email already exists");
    const passwordHash = await bcrypt.hash(data.password, 12);
    const user = await db.user.create({ data: { fullName: data.fullName, email: invitation.email, passwordHash } });
    const membership = await db.membership.create({
      data: { userId: user.id, organizationId: invitation.organizationId, role, scopeType, scopeId: invitation.scopeId, status: "ACTIVE", invitedById: invitation.invitedById, joinedAt: new Date() },
    });
    await db.invitation.update({ where: { id: invitation.id }, data: { acceptedAt: new Date() } });
    await recordAudit({ organizationId: invitation.organizationId, actorId: user.id, action: "invitation.accepted", entityType: "Invitation", entityId: invitation.id, after: { userId: user.id, membershipId: membership.id } }, db);
    return { user, membership };
  });
}

export async function createMembership(actor: Actor, organizationId: string, input: unknown) {
  const data = parseInput(membershipSchema, input);
  return prisma.$transaction(async (db) => {
    await authorizeScopeAdmin(actor, organizationId, data.scopeType, data.scopeId, data.role, db);
    const user = await db.user.findFirst({ where: { id: data.userId, accountStatus: "ACTIVE", deletedAt: null } });
    if (!user) notFound("User not found");
    const membership = await db.membership.create({ data: { ...data, organizationId, status: "ACTIVE", invitedById: actor.id, joinedAt: new Date() } });
    await recordAudit({ organizationId, actorId: actor.id, action: "membership.created", entityType: "Membership", entityId: membership.id, after: membership }, db);
    return membership;
  });
}

export async function setMembershipStatus(actor: Actor, membershipId: string, status: "ACTIVE" | "SUSPENDED" | "DEACTIVATED") {
  if (!["ACTIVE", "SUSPENDED", "DEACTIVATED"].includes(status)) invalid("Invalid membership status");
  return prisma.$transaction(async (db) => {
    const membership = await db.membership.findUnique({ where: { id: membershipId } });
    if (!membership) notFound("Membership not found");
    await authorizeScopeAdmin(actor, membership.organizationId, membership.scopeType as ScopeType, membership.scopeId, membership.role as Role, db);
    const updated = await db.membership.update({ where: { id: membershipId }, data: { status } });
    if (status !== "ACTIVE") await db.user.update({ where: { id: membership.userId }, data: { sessionVersion: { increment: 1 } } });
    await recordAudit({ organizationId: membership.organizationId, actorId: actor.id, action: "membership.status_changed", entityType: "Membership", entityId: membershipId, before: membership, after: updated }, db);
    return updated;
  });
}

export async function deactivateUser(actor: Actor, userId: string) {
  return prisma.$transaction(async (db) => {
    const memberships = await db.membership.findMany({ where: { userId } });
    if (!memberships.length) notFound("User not found");
    for (const membership of memberships) {
      const context = await requireOrganization(actor, membership.organizationId, undefined, db);
      if (!hasOrganizationAdmin(context)) forbidden("Only organization administrators can deactivate users");
    }
    const user = await db.user.update({ where: { id: userId }, data: { accountStatus: "DEACTIVATED", sessionVersion: { increment: 1 } } });
    await db.membership.updateMany({ where: { userId }, data: { status: "DEACTIVATED" } });
    for (const membership of memberships) await recordAudit({ organizationId: membership.organizationId, actorId: actor.id, action: "user.deactivated", entityType: "User", entityId: userId, before: { accountStatus: "ACTIVE" }, after: { accountStatus: user.accountStatus } }, db);
    return user;
  });
}

export async function requestPasswordReset(input: unknown) {
  const { email } = parseInput(passwordResetSchema, input);
  const user = await prisma.user.findFirst({ where: { email, accountStatus: "ACTIVE", deletedAt: null } });
  const message = "If an active account exists, a recovery link has been sent.";
  if (!user) return { message };
  const token = rawToken();
  const expiresAt = new Date(Date.now() + 3600000);
  await prisma.$transaction(async (db) => {
    await db.passwordResetToken.updateMany({ where: { userId: user.id, usedAt: null }, data: { usedAt: new Date() } });
    await db.passwordResetToken.create({ data: { userId: user.id, tokenHash: hashToken(token), expiresAt } });
    await db.user.update({ where: { id: user.id }, data: { resetTokenHash: hashToken(token), resetTokenExpires: expiresAt } });
  });
  return { message, ...(process.env.NODE_ENV === "production" ? {} : { devResetUrl: `/reset-password?token=${token}` }) };
}

export async function resetPassword(input: unknown) {
  const data = parseInput(resetPasswordSchema, input);
  return prisma.$transaction(async (db) => {
    const reset = await db.passwordResetToken.findFirst({ where: { tokenHash: hashToken(data.token), usedAt: null, expiresAt: { gt: new Date() } } });
    if (!reset) invalid("Recovery link is invalid or expired");
    const user = await db.user.findFirst({ where: { id: reset.userId, accountStatus: "ACTIVE", deletedAt: null } });
    if (!user) invalid("Recovery link is invalid or expired");
    const passwordHash = await bcrypt.hash(data.password, 12);
    await db.user.update({ where: { id: user.id }, data: { passwordHash, resetTokenHash: null, resetTokenExpires: null, sessionVersion: { increment: 1 } } });
    await db.passwordResetToken.updateMany({ where: { userId: user.id, usedAt: null }, data: { usedAt: new Date() } });
    const memberships = await db.membership.findMany({ where: { userId: user.id }, select: { organizationId: true } });
    for (const membership of memberships) await recordAudit({ organizationId: membership.organizationId, actorId: user.id, action: "password.reset", entityType: "User", entityId: user.id }, db);
    return { success: true };
  });
}

export async function listAuditEvents(actor: Actor, organizationId: string, filters: { actorId?: string; eventId?: string; action?: string; from?: Date; to?: Date } = {}) {
  const { listAuditEvents: listScopedAuditEvents } = await import("./audit");
  return listScopedAuditEvents(actor, organizationId, filters);
}

export async function listOrganizations(actor: Actor) {
  const memberships = await prisma.membership.findMany({ where: { userId: actor.id, status: "ACTIVE", organization: { status: "ACTIVE", deletedAt: null } }, include: { organization: true }, orderBy: { organization: { name: "asc" } } });
  return memberships.map((membership) => membership.organization).filter((organization, index, all) => all.findIndex((item) => item.id === organization.id) === index);
}

/** Organization-wide member administration is deliberately org-admin only.
 * Scoped administrators can use their own scoped workflows without enumerating
 * unrelated people in the tenant. */
export async function listOrganizationMembers(actor: Actor, organizationId: string) {
  const context = await requireOrganization(actor, organizationId);
  if (!hasOrganizationAdmin(context)) return [];
  const memberships = await prisma.membership.findMany({ where: { organizationId }, orderBy: { createdAt: "asc" } });
  const userIds = [...new Set(memberships.map((membership) => membership.userId))];
  const users = userIds.length ? await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, fullName: true, email: true, accountStatus: true, deletedAt: true } }) : [];
  const userById = new Map(users.map((user) => [user.id, user]));
  return memberships.flatMap((membership) => {
    const user = userById.get(membership.userId);
    return user ? [{ ...membership, user }] : [];
  });
}

export async function listClubs(actor: Actor, organizationId?: string) {
  const memberships = await prisma.membership.findMany({ where: { userId: actor.id, status: "ACTIVE", ...(organizationId ? { organizationId } : {}) } });
  const scopes = memberships.flatMap((membership) => {
    if (membership.scopeType === "ORGANIZATION" && ["ORG_ADMIN", "PLATFORM_ADMIN"].includes(membership.role)) return [{ organizationId: membership.organizationId }];
    if (membership.scopeType === "DEPARTMENT" && ["DEPARTMENT_ADMIN", "DEPARTMENT_COORDINATOR"].includes(membership.role)) return [{ organizationId: membership.organizationId, departmentId: membership.scopeId }];
    if (membership.scopeType === "CLUB" && ["CLUB_ADMIN", "COORDINATOR", "VOLUNTEER"].includes(membership.role)) return [{ organizationId: membership.organizationId, id: membership.scopeId }];
    return [];
  });
  if (!scopes.length) return [];
  return prisma.club.findMany({ where: { deletedAt: null, OR: scopes }, include: { department: true }, orderBy: { name: "asc" } });
}

export async function listDepartments(actor: Actor, organizationId: string) {
  const context = await requireOrganization(actor, organizationId);
  const departmentIds = context.memberships.filter((m) => m.scopeType === "DEPARTMENT").map((m) => m.scopeId);
  return prisma.department.findMany({ where: { organizationId, deletedAt: null, ...(hasOrganizationAdmin(context) ? {} : { id: { in: departmentIds } }) }, orderBy: { name: "asc" } });
}
