import { prisma } from "../db";
import { invalid, notFound, type Actor } from "../domain";
import { requireEvent, requireOrganization, requireProposal } from "../rbac";

async function activeRecipient(actor: Actor) {
  const user = await prisma.user.findFirst({ where: { id: actor.id, accountStatus: "ACTIVE", deletedAt: null }, select: { id: true } });
  if (!user) notFound("Account not found or inactive");
}

async function canReadNotification(actor: Actor, notification: { organizationId: string; eventId: string | null; proposalId: string | null; event?: { proposalId: string | null } | null }) {
  await requireOrganization(actor, notification.organizationId);
  if (notification.eventId) {
    const access = await requireEvent(actor, notification.eventId);
    if (notification.proposalId && access.event.proposalId !== notification.proposalId) notFound("Notification not found");
  }
  if (notification.proposalId) {
    const access = await requireProposal(actor, notification.proposalId);
    if (access.proposal.organizationId !== notification.organizationId) notFound("Notification not found");
  }
}

export type NotificationPageOptions = { unreadOnly?: boolean; limit?: number; cursor?: string };

/** Return one cursor page. Authorization is applied after retrieval so revoked
 * scopes never expose notification titles, bodies, or event metadata. */
export async function listNotificationsPage(actor: Actor, options: NotificationPageOptions = {}) {
  await activeRecipient(actor);
  const memberships = await prisma.membership.findMany({
    where: { userId: actor.id, status: "ACTIVE", organization: { status: "ACTIVE", deletedAt: null } },
    select: { organizationId: true },
  });
  const organizationIds = [...new Set(memberships.map((membership) => membership.organizationId))];
  const empty = { items: [], nextCursor: null, hasMore: false } as const;
  if (!organizationIds.length) return empty;
  const limit = Math.max(1, Math.min(options.limit ?? 100, 200));
  const notifications = await prisma.notification.findMany({
    where: { recipientUserId: actor.id, organizationId: { in: organizationIds }, ...(options.unreadOnly ? { readAt: null } : {}) },
    include: {
      organization: { select: { id: true, name: true } },
      event: { select: { id: true, title: true, proposalId: true } },
      proposal: { select: { id: true, title: true } },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit + 1,
    ...(options.cursor ? { cursor: { id: options.cursor }, skip: 1 } : {}),
  });
  const hasMore = notifications.length > limit;
  const page = notifications.slice(0, limit);
  const visible = [];
  for (const notification of page) {
    try {
      await canReadNotification(actor, notification);
      visible.push(notification);
    } catch { /* revoked scope or stale parent */ }
  }
  return { items: visible, nextCursor: hasMore ? page[page.length - 1]?.id ?? null : null, hasMore };
}

/** Backwards-compatible list API for callers that only need the first page. */
export async function listNotifications(actor: Actor, options: NotificationPageOptions = {}) {
  return (await listNotificationsPage(actor, options)).items;
}

export async function unreadNotificationCount(actor: Actor) {
  let cursor: string | undefined;
  let count = 0;
  do {
    const page = await listNotificationsPage(actor, { unreadOnly: true, limit: 200, cursor });
    count += page.items.length;
    cursor = page.nextCursor ?? undefined;
    if (!page.hasMore) break;
  } while (cursor);
  return count;
}

export async function markNotificationRead(actor: Actor, notificationId: string) {
  const notification = await prisma.notification.findUnique({ where: { id: notificationId } });
  if (!notification || notification.recipientUserId !== actor.id) notFound("Notification not found");
  await canReadNotification(actor, notification);
  if (notification.readAt) return notification;
  return prisma.notification.update({ where: { id: notification.id }, data: { readAt: new Date() } });
}

export async function markAllNotificationsRead(actor: Actor) {
  // Iterate the stable, unfiltered cursor stream. Updating readAt must not make
  // a subsequent unread-only cursor query skip rows.
  let cursor: string | undefined;
  let updated = 0;
  do {
    const page = await listNotificationsPage(actor, { limit: 200, cursor });
    const ids = page.items.map((notification) => notification.id);
    if (ids.length) {
      const result = await prisma.notification.updateMany({ where: { id: { in: ids }, recipientUserId: actor.id, readAt: null }, data: { readAt: new Date() } });
      updated += result.count;
    }
    cursor = page.nextCursor ?? undefined;
    if (!page.hasMore) break;
  } while (cursor);
  return { updated };
}

export function notificationInput(value: unknown): { notificationId: string } {
  if (typeof value !== "string" || !value) invalid("Notification identifier is required");
  return { notificationId: value };
}
