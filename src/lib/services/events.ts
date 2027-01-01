import type { Prisma } from "@/generated/prisma/client";
import { z } from "zod";
import { prisma } from "../db";
import { recordAudit } from "../audit";
import { conflict, EVENT_STATUSES, notFound, type Actor } from "../domain";
import { requireEvent, requireEventRole } from "../rbac";
import { parseInput } from "../validation";

/** List only events in scopes that currently grant read access. The database
 * query is scoped as well as the final RBAC check, so a large unrelated tenant
 * cannot push accessible events out of a result window. */
export async function listEvents(actor: Actor) {
  const user = await prisma.user.findFirst({ where: { id: actor.id, accountStatus: "ACTIVE", deletedAt: null }, select: { id: true } });
  if (!user) notFound("Account not found or inactive");
  const memberships = await prisma.membership.findMany({
    where: { userId: actor.id, status: "ACTIVE", organization: { status: "ACTIVE", deletedAt: null } },
    select: { organizationId: true, scopeType: true, scopeId: true, role: true },
  });
  const organizationIds = [...new Set(memberships.map((membership) => membership.organizationId))];
  if (!organizationIds.length) return [];
  const scopes: Prisma.EventWhereInput[] = [];
  const departmentIds = memberships
    .filter((membership) => membership.scopeType === "DEPARTMENT" && ["DEPARTMENT_ADMIN", "DEPARTMENT_COORDINATOR", "REVIEWER", "AUDITOR"].includes(membership.role))
    .map((membership) => membership.scopeId);
  const clubIds = memberships
    .filter((membership) => membership.scopeType === "CLUB" && ["CLUB_ADMIN", "COORDINATOR", "VOLUNTEER"].includes(membership.role))
    .map((membership) => membership.scopeId);
  const eventIds = memberships.filter((membership) => membership.scopeType === "EVENT").map((membership) => membership.scopeId);
  const teamScopeIds = memberships.filter((membership) => membership.scopeType === "TEAM").map((membership) => membership.scopeId);
  const adminOrganizationIds = memberships
    .filter((membership) => membership.scopeType === "ORGANIZATION" && membership.scopeId === membership.organizationId && ["ORG_ADMIN", "PLATFORM_ADMIN"].includes(membership.role))
    .map((membership) => membership.organizationId);
  if (adminOrganizationIds.length) scopes.push({ organizationId: { in: adminOrganizationIds } });
  if (departmentIds.length) scopes.push({ proposal: { departmentId: { in: departmentIds } } });
  if (clubIds.length) scopes.push({ proposal: { clubId: { in: clubIds } } });
  if (eventIds.length) scopes.push({ id: { in: eventIds } });
  if (teamScopeIds.length) {
    const teams = await prisma.team.findMany({ where: { id: { in: teamScopeIds }, event: { organizationId: { in: organizationIds } } }, select: { eventId: true } });
    if (teams.length) scopes.push({ id: { in: teams.map((team) => team.eventId) } });
  }
  if (!scopes.length) return [];
  const candidates = await prisma.event.findMany({
    where: { organizationId: { in: organizationIds }, OR: scopes },
    include: { proposal: { include: { club: true, department: true } } },
    orderBy: [{ startAt: "desc" }, { createdAt: "desc" }],
    take: 500,
  });
  const events = [];
  for (const event of candidates) {
    try { await requireEvent(actor, event.id); events.push(event); } catch { /* revoked or stale scope */ }
  }
  return events;
}

export async function getEvent(actor: Actor, eventId: string) {
  return requireEvent(actor, eventId);
}

/** Active people who can actually be assigned within this event. The target
 * user's own memberships are checked, rather than trusting an organization ID. */
export async function listEventMembers(actor: Actor, eventId: string) {
  const access = await requireEventRole(actor, eventId, "manage");
  const candidates = await prisma.membership.findMany({
    where: { organizationId: access.event.organizationId, status: "ACTIVE" },
    select: { userId: true },
  });
  const userIds = [...new Set(candidates.map((candidate) => candidate.userId))];
  const users = userIds.length ? await prisma.user.findMany({
    where: { id: { in: userIds }, accountStatus: "ACTIVE", deletedAt: null },
    select: { id: true, fullName: true, email: true },
  }) : [];
  const userById = new Map(users.map((user) => [user.id, user]));
  const members = new Map<string, { id: string; fullName: string; email: string }>();
  for (const userId of userIds) {
    const user = userById.get(userId);
    if (!user || members.has(user.id)) continue;
    try {
      await requireEvent({ id: user.id }, eventId);
      members.set(user.id, user);
    } catch { /* not in this event scope */ }
  }
  return [...members.values()].sort((a, b) => a.fullName.localeCompare(b.fullName));
}

export const eventStatusTransitions: Record<string, readonly string[]> = {
  PLANNING: ["READY", "CANCELLED"],
  READY: ["REGISTRATION_OPEN", "PLANNING", "CANCELLED"],
  REGISTRATION_OPEN: ["REGISTRATION_CLOSED", "LIVE", "CANCELLED"],
  REGISTRATION_CLOSED: ["REGISTRATION_OPEN", "LIVE", "CANCELLED"],
  LIVE: ["COMPLETED", "CANCELLED"],
  COMPLETED: ["REPORT_PENDING"],
  REPORT_PENDING: [],
  CLOSED: [],
  CANCELLED: [],
};

export async function updateEventStatus(actor: Actor, eventId: string, input: unknown) {
  const data = parseInput(z.object({ status: z.enum(EVENT_STATUSES) }), input);
  return prisma.$transaction(async (db) => {
    const access = await requireEventRole(actor, eventId, "manage", db);
    const current = access.event.status;
    if (data.status === "CLOSED") conflict("Use the impact report closure workflow to close an event");
    if (!eventStatusTransitions[current]?.includes(data.status)) conflict(`Event cannot move from ${current} to ${data.status}`);
    const updated = await db.event.update({ where: { id: eventId }, data: { status: data.status } });
    await recordAudit({ organizationId: access.event.organizationId, eventId, actorId: actor.id, action: "event.status_changed", entityType: "Event", entityId: eventId, before: { status: current }, after: { status: data.status } }, db);
    return updated;
  });
}
