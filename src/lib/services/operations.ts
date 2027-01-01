import { z } from "zod";
import { prisma } from "../db";
import { createNotification, recordAudit } from "../audit";
import { forbidden, invalid, notFound, type Actor } from "../domain";
import { requireEvent, requireEventRole, requireEventUser, type DbClient } from "../rbac";
import { actualScheduleSchema, incidentSchema, incidentUpdateSchema, scheduleSchema, parseInput } from "../validation";

function parse<S extends z.ZodTypeAny>(schema: S, input: unknown): z.infer<S> {
  const result = schema.safeParse(input);
  if (!result.success) invalid("Validation failed", result.error.issues);
  return result.data;
}

async function assertEventUser(db: DbClient, organizationId: string, userId: string | null | undefined, eventId: string) {
  await requireEventUser(db, organizationId, eventId, userId);
}

function canViewOperational(access: Awaited<ReturnType<typeof requireEvent>>) {
  return access.canManage || access.canReview || access.canViewDepartment || access.isTeamMember || access.canViewClub || (access.isEventMember && !access.isParticipant);
}

export async function createScheduleItem(actor: Actor, eventId: string, input: unknown) {
  const data = parse(scheduleSchema, input);
  return prisma.$transaction(async (db) => {
    const access = await requireEventRole(actor, eventId, "manage", db);
    await assertEventUser(db, access.event.organizationId, data.ownerId, eventId);
    const overlaps = await db.scheduleItem.findMany({
      where: { eventId, plannedStartAt: { lt: data.plannedEndAt }, plannedEndAt: { gt: data.plannedStartAt } },
      select: { id: true, title: true },
    });
    const item = await db.scheduleItem.create({
      data: { eventId, title: data.title, plannedStartAt: data.plannedStartAt, plannedEndAt: data.plannedEndAt, location: data.location, ownerId: data.ownerId, sequence: data.sequence },
    });
    await recordAudit({ organizationId: access.event.organizationId, eventId, actorId: actor.id, action: "schedule.created", entityType: "ScheduleItem", entityId: item.id, after: { ...item, overlapIds: overlaps.map((overlap) => overlap.id) } }, db);
    return { item, overlaps };
  });
}

export async function updateScheduleActual(actor: Actor, itemId: string, input: unknown) {
  const data = parse(actualScheduleSchema, input);
  return prisma.$transaction(async (db) => {
    const item = await db.scheduleItem.findUnique({ where: { id: itemId }, include: { event: true } });
    if (!item) notFound("Schedule item not found");
    const access = await requireEventRole(actor, item.eventId, "manage", db);
    const updated = await db.scheduleItem.update({
      where: { id: itemId },
      data: { actualStartAt: data.actualStartAt, actualEndAt: data.actualEndAt, status: data.status },
    });
    await recordAudit({ organizationId: access.event.organizationId, eventId: item.eventId, actorId: actor.id, action: "schedule.actual_updated", entityType: "ScheduleItem", entityId: itemId, before: { actualStartAt: item.actualStartAt, actualEndAt: item.actualEndAt, status: item.status }, after: { actualStartAt: updated.actualStartAt, actualEndAt: updated.actualEndAt, status: updated.status, plannedStartAt: updated.plannedStartAt, plannedEndAt: updated.plannedEndAt } }, db);
    return updated;
  });
}

export async function createSession(actor: Actor, eventId: string, input: { title: string; startAt: Date; endAt: Date; venue?: string }) {
  const data = parseInput(z.object({ title: z.string().trim().min(1).max(300), startAt: z.coerce.date(), endAt: z.coerce.date(), venue: z.string().max(500).optional() }).refine((value) => value.endAt > value.startAt, { message: "Session end must be after start" }), input);
  return prisma.$transaction(async (db) => {
    const access = await requireEventRole(actor, eventId, "manage", db);
    const session = await db.session.create({ data: { eventId, ...data } });
    await recordAudit({ organizationId: access.event.organizationId, eventId, actorId: actor.id, action: "session.created", entityType: "Session", entityId: session.id, after: session }, db);
    return session;
  });
}

export async function createIncident(actor: Actor, eventId: string, input: unknown) {
  const data = parse(incidentSchema, input);
  return prisma.$transaction(async (db) => {
    const access = await requireEvent(actor, eventId, db);
    if (access.isParticipant || (!access.canManage && !access.isEventMember && !access.isTeamMember && !access.canViewClub)) notFound("Event not found");
    await assertEventUser(db, access.event.organizationId, data.assignedToId, eventId);
    const incident = await db.incident.create({
      data: { eventId, title: data.title, description: data.description, category: data.category, severity: data.severity, assignedToId: data.assignedToId, reportedById: actor.id, status: "OPEN" },
    });
    if (data.assignedToId && data.assignedToId !== actor.id) {
      await createNotification({ recipientUserId: data.assignedToId, organizationId: access.event.organizationId, eventId, type: "incident.assigned", title: "Incident assigned", body: `${incident.title} was assigned to you.` }, db);
    }
    await recordAudit({ organizationId: access.event.organizationId, eventId, actorId: actor.id, action: "incident.created", entityType: "Incident", entityId: incident.id, after: incident }, db);
    return incident;
  });
}

export async function updateIncident(actor: Actor, incidentId: string, input: unknown) {
  const data = parse(incidentUpdateSchema, input);
  return prisma.$transaction(async (db) => {
    const incident = await db.incident.findUnique({ where: { id: incidentId }, include: { event: true } });
    if (!incident) notFound("Incident not found");
    const access = await requireEvent(actor, incident.eventId, db);
    const isAssignee = incident.assignedToId === actor.id && (access.isEventMember || access.isTeamMember || access.canViewClub);
    if (!access.canManage && !isAssignee) notFound("Incident not found");
    if (data.assignedToId !== undefined && !access.canManage) forbidden("Only an event manager can reassign an incident");
    if (access.canManage) await assertEventUser(db, access.event.organizationId, data.assignedToId, incident.eventId);
    const resolved = ["RESOLVED", "CLOSED", "WONT_FIX"].includes(data.status);
    const updated = await db.incident.update({
      where: { id: incidentId },
      data: {
        status: data.status,
        assignedToId: data.assignedToId === undefined ? incident.assignedToId : data.assignedToId,
        resolutionNotes: resolved ? data.resolutionNotes || data.closureException || incident.resolutionNotes : null,
        closureException: data.closureException || (resolved ? null : incident.closureException),
        resolvedAt: resolved ? incident.resolvedAt ?? new Date() : null,
      },
    });
    if (data.assignedToId && data.assignedToId !== incident.assignedToId) {
      await createNotification({ recipientUserId: data.assignedToId, organizationId: access.event.organizationId, eventId: incident.eventId, type: "incident.assigned", title: "Incident assigned", body: `${incident.title} was assigned to you.` }, db);
    }
    await recordAudit({ organizationId: access.event.organizationId, eventId: incident.eventId, actorId: actor.id, action: "incident.updated", entityType: "Incident", entityId: incidentId, before: { status: incident.status, assignedToId: incident.assignedToId, resolutionNotes: incident.resolutionNotes }, after: { status: updated.status, assignedToId: updated.assignedToId, resolutionNotes: updated.resolutionNotes, closureException: updated.closureException } }, db);
    return updated;
  });
}

export async function getEventDayOverview(actor: Actor, eventId: string) {
  const access = await requireEvent(actor, eventId);
  const operational = canViewOperational(access);
  const privileged = access.canManage || access.canReview || access.canViewDepartment;
  const [schedule, tasks, incidents, attendance, participants] = await Promise.all([
    operational ? prisma.scheduleItem.findMany({ where: { eventId }, orderBy: { sequence: "asc" } }) : [],
    operational ? prisma.task.findMany({ where: { eventId, ...(privileged ? {} : { OR: [{ assigneeId: actor.id }, ...(access.teamMembership ? [{ teamId: access.teamMembership.teamId }] : [])] }) }, select: { id: true, status: true, dueAt: true, priority: true } }) : [],
    operational ? prisma.incident.findMany({ where: { eventId, ...(privileged ? {} : { OR: [{ assignedToId: actor.id }, { reportedById: actor.id }] }) }, orderBy: [{ severity: "desc" }, { reportedAt: "desc" }] }) : [],
    prisma.attendance.findMany({ where: { eventId, status: "CHECKED_IN" }, select: { participantId: true, checkpointKey: true } }),
    prisma.participant.count({ where: { eventId } }),
  ]);
  const now = new Date();
  const openIncidents = incidents.filter((incident) => !["RESOLVED", "CLOSED", "WONT_FIX"].includes(incident.status));
  return {
    event: access.event,
    restricted: !operational,
    schedule,
    tasks: {
      total: tasks.length,
      done: tasks.filter((task) => task.status === "DONE").length,
      overdue: tasks.filter((task) => task.dueAt && task.dueAt < now && !["DONE", "CANCELLED"].includes(task.status)).length,
    },
    attendance: {
      checkedIn: new Set(attendance.map((record) => record.participantId)).size,
      checkpoints: new Set(attendance.map((record) => record.checkpointKey)).size,
      registered: participants,
    },
    incidents: {
      open: openIncidents.length,
      unassignedHigh: openIncidents.filter((incident) => ["HIGH", "CRITICAL"].includes(incident.severity) && !incident.assignedToId).length,
      items: openIncidents,
    },
  };
}

export async function listIncidents(actor: Actor, eventId: string) {
  const access = await requireEvent(actor, eventId);
  if (access.isParticipant) notFound("Incident not found");
  const privileged = access.canManage || access.canReview || access.canViewDepartment;
  return prisma.incident.findMany({ where: { eventId, ...(privileged ? {} : { OR: [{ assignedToId: actor.id }, { reportedById: actor.id }] }) }, orderBy: { reportedAt: "desc" } });
}

export async function listSchedule(actor: Actor, eventId: string) {
  const access = await requireEvent(actor, eventId);
  if (access.isParticipant) notFound("Schedule not found");
  return prisma.scheduleItem.findMany({ where: { eventId }, orderBy: { sequence: "asc" } });
}

export async function listSessions(actor: Actor, eventId: string) {
  const access = await requireEvent(actor, eventId);
  if (access.isParticipant) notFound("Session not found");
  return prisma.session.findMany({ where: { eventId }, orderBy: { startAt: "asc" } });
}
