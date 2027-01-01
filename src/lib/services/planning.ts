import { z } from "zod";
import { prisma } from "../db";
import { createNotification, recordAudit } from "../audit";
import { conflict, forbidden, invalid, notFound, type Actor } from "../domain";
import { requireEvent, requireEventRole, requireEventUser, type DbClient } from "../rbac";
import { actionItemSchema, meetingSchema, taskSchema, taskStatusSchema, parseInput } from "../validation";

async function assertTeam(db: DbClient, eventId: string, teamId?: string | null) {
  if (!teamId) return;
  const team = await db.team.findFirst({ where: { id: teamId, eventId } });
  if (!team) notFound("Team not found in this event");
}

function canManageTeam(access: Awaited<ReturnType<typeof requireEvent>>, teamId?: string | null) {
  return access.canManage || Boolean(access.teamMembership?.role === "LEAD" && access.teamMembership.teamId === teamId);
}

export async function createTeam(actor: Actor, eventId: string, input: unknown) {
  const data = parseInput(z.object({ name: z.string().trim().min(1).max(200), leadUserId: z.string().uuid().optional() }), input);
  return prisma.$transaction(async (db) => {
    const access = await requireEventRole(actor, eventId, "manage", db);
    const leadUserId = data.leadUserId ?? actor.id;
    await requireEventUser(db, access.event.organizationId, eventId, leadUserId);
    const team = await db.team.create({ data: { eventId, name: data.name, leadUserId } });
    await db.teamMembership.create({ data: { teamId: team.id, userId: leadUserId, role: "LEAD" } });
    const existingMembership = await db.membership.findFirst({ where: { userId: leadUserId, organizationId: access.event.organizationId, scopeType: "TEAM", scopeId: team.id, role: "TEAM_LEAD" } });
    if (!existingMembership) await db.membership.create({ data: { userId: leadUserId, organizationId: access.event.organizationId, scopeType: "TEAM", scopeId: team.id, role: "TEAM_LEAD", status: "ACTIVE", joinedAt: new Date() } });
    await recordAudit({ organizationId: access.event.organizationId, eventId, actorId: actor.id, action: "team.created", entityType: "Team", entityId: team.id, after: team }, db);
    return team;
  });
}

export async function addTeamMember(actor: Actor, teamId: string, userId: string) {
  return prisma.$transaction(async (db) => {
    const team = await db.team.findUnique({ where: { id: teamId }, include: { event: true } });
    if (!team) notFound("Team not found");
    const access = await requireEventRole(actor, team.eventId, "manage", db);
    await requireEventUser(db, access.event.organizationId, team.eventId, userId);
    const membership = await db.teamMembership.upsert({ where: { teamId_userId: { teamId, userId } }, create: { teamId, userId, role: "MEMBER" }, update: {} });
    const existing = await db.membership.findFirst({ where: { userId, organizationId: access.event.organizationId, scopeType: "TEAM", scopeId: teamId, role: "VOLUNTEER" } });
    if (!existing) await db.membership.create({ data: { userId, organizationId: access.event.organizationId, scopeType: "TEAM", scopeId: teamId, role: "VOLUNTEER", status: "ACTIVE", joinedAt: new Date() } });
    await recordAudit({ organizationId: access.event.organizationId, eventId: team.eventId, actorId: actor.id, action: "team.member_added", entityType: "TeamMembership", entityId: membership.id, after: membership }, db);
    return membership;
  });
}

async function createTaskInternal(db: DbClient, actor: Actor, eventId: string, input: z.infer<typeof taskSchema>) {
  const access = await requireEvent(actor, eventId, db);
  if (!canManageTeam(access, input.teamId)) forbidden("You cannot create tasks for this team");
  await assertTeam(db, eventId, input.teamId);
  await requireEventUser(db, access.event.organizationId, eventId, input.assigneeId);
  if (input.sourceMeetingId) {
    const meeting = await db.meeting.findFirst({ where: { id: input.sourceMeetingId, eventId } });
    if (!meeting) notFound("Source meeting not found in this event");
  }
  const status = input.status ?? "TODO";
  const task = await db.task.create({
    data: { eventId, teamId: input.teamId, title: input.title, description: input.description, assigneeId: input.assigneeId, priority: input.priority, dueAt: input.dueAt, sourceMeetingId: input.sourceMeetingId, createdById: actor.id, status },
  });
  await db.taskHistory.create({ data: { taskId: task.id, changedById: actor.id, oldStatus: null, newStatus: status, note: "Task created" } });
  if (input.assigneeId && input.assigneeId !== actor.id) {
    await createNotification({ recipientUserId: input.assigneeId, organizationId: access.event.organizationId, eventId, type: "task.assigned", title: "Task assigned", body: `${task.title} was assigned to you.` }, db);
  }
  await recordAudit({ organizationId: access.event.organizationId, eventId, actorId: actor.id, action: "task.created", entityType: "Task", entityId: task.id, after: task }, db);
  return task;
}

export async function createTask(actor: Actor, eventId: string, input: unknown) {
  const data = parseInput(taskSchema, input);
  return prisma.$transaction((db) => createTaskInternal(db, actor, eventId, data));
}

export async function updateTaskStatus(actor: Actor, taskId: string, input: unknown) {
  const data = parseInput(taskStatusSchema, input);
  return prisma.$transaction(async (db) => {
    const task = await db.task.findUnique({ where: { id: taskId }, include: { event: true } });
    if (!task) notFound("Task not found");
    const access = await requireEvent(actor, task.eventId, db);
    if (!canManageTeam(access, task.teamId) && task.assigneeId !== actor.id) notFound("Task not found");
    if (task.status === data.status) return task;
    const reopening = ["DONE", "CANCELLED"].includes(task.status) && !["DONE", "CANCELLED"].includes(data.status);
    if (reopening && !access.canManage) conflict("Only an event manager can reopen a closed task");
    if (reopening && !data.note.trim()) invalid("Reopening a closed task requires a reason");
    const updated = await db.task.update({ where: { id: taskId }, data: { status: data.status } });
    await db.taskHistory.create({ data: { taskId, changedById: actor.id, oldStatus: task.status, newStatus: data.status, note: data.note || null } });
    await recordAudit({ organizationId: access.event.organizationId, eventId: task.eventId, actorId: actor.id, action: "task.status_changed", entityType: "Task", entityId: taskId, before: { status: task.status }, after: { status: data.status, note: data.note || null } }, db);
    return updated;
  });
}

export async function addTaskComment(actor: Actor, taskId: string, input: unknown) {
  const data = parseInput(z.object({ body: z.string().trim().min(1).max(10000) }), input);
  return prisma.$transaction(async (db) => {
    const task = await db.task.findUnique({ where: { id: taskId }, include: { event: true } });
    if (!task) notFound("Task not found");
    const access = await requireEvent(actor, task.eventId, db);
    if (!canManageTeam(access, task.teamId) && task.assigneeId !== actor.id) notFound("Task not found");
    const comment = await db.taskComment.create({ data: { taskId, authorId: actor.id, body: data.body } });
    await recordAudit({ organizationId: access.event.organizationId, eventId: task.eventId, actorId: actor.id, action: "task.commented", entityType: "TaskComment", entityId: comment.id, after: comment }, db);
    return comment;
  });
}

export async function createMeeting(actor: Actor, eventId: string, input: unknown) {
  const data = parseInput(meetingSchema, input);
  return prisma.$transaction(async (db) => {
    const access = await requireEventRole(actor, eventId, "manage", db);
    for (const attendeeId of data.attendeeIds) await requireEventUser(db, access.event.organizationId, eventId, attendeeId);
    const meeting = await db.meeting.create({ data: { eventId, title: data.title, meetingAt: data.meetingAt, location: data.location, agenda: data.agenda, notes: data.notes, decisions: data.decisions, createdById: actor.id } });
    if (data.attendeeIds.length) await db.meetingAttendee.createMany({ data: data.attendeeIds.map((userId) => ({ meetingId: meeting.id, userId, attendanceStatus: "PRESENT" })) });
    await recordAudit({ organizationId: access.event.organizationId, eventId, actorId: actor.id, action: "meeting.created", entityType: "Meeting", entityId: meeting.id, after: meeting }, db);
    return meeting;
  });
}

export async function createActionItem(actor: Actor, meetingId: string, input: unknown) {
  const data = parseInput(actionItemSchema, input);
  return prisma.$transaction(async (db) => {
    const meeting = await db.meeting.findUnique({ where: { id: meetingId }, include: { event: true } });
    if (!meeting) notFound("Meeting not found");
    const access = await requireEventRole(actor, meeting.eventId, "manage", db);
    await requireEventUser(db, access.event.organizationId, meeting.eventId, data.ownerId);
    const task = await createTaskInternal(db, actor, meeting.eventId, { title: data.title, description: data.decisionText, teamId: null, assigneeId: data.ownerId, priority: "MEDIUM", dueAt: data.dueAt, sourceMeetingId: meeting.id, status: "TODO" });
    const actionItem = await db.actionItem.create({ data: { meetingId, taskId: task.id, decisionText: data.decisionText, ownerId: data.ownerId, dueAt: data.dueAt } });
    await recordAudit({ organizationId: access.event.organizationId, eventId: meeting.eventId, actorId: actor.id, action: "meeting.action_item_created", entityType: "ActionItem", entityId: actionItem.id, after: { actionItem, task } }, db);
    return { actionItem, task };
  });
}

export async function getEventWorkspace(actor: Actor, eventId: string) {
  const access = await requireEvent(actor, eventId);
  const privileged = access.canManage || access.canReview || access.canViewDepartment;
  const teamMemberships = privileged ? [] : await prisma.teamMembership.findMany({ where: { userId: actor.id, team: { eventId } }, select: { teamId: true } });
  const teamIds = teamMemberships.map((membership) => membership.teamId);
  const [teams, tasks, meetings, activity] = await Promise.all([
    prisma.team.findMany({ where: { eventId, ...(privileged ? {} : { memberships: { some: { userId: actor.id } } }) }, include: { memberships: privileged ? true : { where: { userId: actor.id } } }, orderBy: { name: "asc" } }),
    prisma.task.findMany({
      where: { eventId, ...(privileged ? {} : { OR: [{ assigneeId: actor.id }, ...(teamIds.length ? [{ teamId: { in: teamIds } }] : [])] }) },
      include: { team: true, histories: { orderBy: { createdAt: "desc" } }, comments: { orderBy: { createdAt: "desc" } } },
      orderBy: [{ dueAt: "asc" }, { createdAt: "desc" }],
    }),
    prisma.meeting.findMany({ where: { eventId, ...(privileged ? {} : { attendees: { some: { userId: actor.id } } }) }, include: { attendees: privileged ? true : { where: { userId: actor.id } }, actionItems: { include: { task: true } } }, orderBy: { meetingAt: "desc" } }),
    prisma.auditEvent.findMany({ where: { eventId, ...(privileged ? {} : { actorId: actor.id }) }, orderBy: { createdAt: "desc" }, take: 50 }),
  ]);
  const now = new Date();
  return { ...access, teams, tasks: tasks.map((task) => ({ ...task, overdue: Boolean(task.dueAt && task.dueAt < now && !["DONE", "CANCELLED"].includes(task.status)) })), meetings, activity };
}

export async function listAssignedTasks(actor: Actor, eventId: string) {
  const access = await requireEvent(actor, eventId);
  const privileged = access.canManage || access.canReview || access.canViewDepartment;
  const tasks = await prisma.task.findMany({
    where: { eventId, ...(privileged ? {} : { assigneeId: actor.id }) },
    include: { histories: { orderBy: { createdAt: "desc" }, take: 5 }, comments: { orderBy: { createdAt: "desc" }, take: 20 } },
    orderBy: [{ dueAt: "asc" }, { createdAt: "desc" }],
  });
  const now = new Date();
  return tasks.map((task) => ({ ...task, overdue: Boolean(task.dueAt && task.dueAt < now && !["DONE", "CANCELLED"].includes(task.status)) }));
}

export function assertTaskNotClosed(status: string, authorized = false) {
  if (["DONE", "CANCELLED"].includes(status) && !authorized) conflict("Closed tasks cannot be reopened without an authorized amendment");
  return status;
}
