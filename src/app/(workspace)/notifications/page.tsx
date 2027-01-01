import { withPageErrors } from "@/lib/page";
import Link from "next/link";
import { redirect } from "next/navigation";
import { MutationForm } from "@/components/mutation-form";
import { PageHeader } from "@/components/page-header";
import { formatDateTime } from "@/lib/format";
import { getActor } from "@/lib/session";
import { listNotificationsPage } from "@/lib/services/notifications";

export const dynamic = "force-dynamic";
export const metadata = { title: "Notifications" };

async function NotificationsPage({ searchParams }: { searchParams: { cursor?: string; unread?: string } }) {
  const actor = await getActor();
  if (!actor) redirect("/login");
  const page = await listNotificationsPage(actor, { cursor: searchParams.cursor, unreadOnly: searchParams.unread === "true", limit: 50 });
  const query = (cursor?: string) => `/notifications?${new URLSearchParams({ ...(searchParams.unread ? { unread: "true" } : {}), ...(cursor ? { cursor } : {}) }).toString()}`;
  return <div className="page-shell"><PageHeader eyebrow="F9 · Notifications" title="Notifications" description="Workflow updates, assignments, review requests, and decisions in one place." actions={<MutationForm action="notification.readAll" submitLabel="Mark all as read"><p /></MutationForm>} />
    <div className="mb-5 flex items-center justify-between"><form method="get" className="flex items-center gap-2"><input type="hidden" name="unread" value={searchParams.unread === "true" ? "false" : "true"} /><button className="btn-secondary btn-sm" type="submit">{searchParams.unread === "true" ? "Show all notifications" : "Show unread only"}</button></form><span className="text-xs text-slate-400">{page.items.length} shown</span></div>
    {page.items.length ? <div className="space-y-3">{page.items.map((notification) => {
      const href = notification.eventId ? `/events/${notification.eventId}` : notification.proposalId ? `/proposals/${notification.proposalId}` : null;
      return <article key={notification.id} className={`card card-pad ${notification.readAt ? "opacity-75" : "border-blue-200"}`}><div className="flex flex-col justify-between gap-3 sm:flex-row"><div className="min-w-0"><div className="flex flex-wrap items-center gap-2">{!notification.readAt && <span className="h-2 w-2 rounded-full bg-blue-600" />}<h2 className="text-sm font-semibold text-slate-900">{notification.title}</h2></div><p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-slate-600">{notification.body}</p><div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-400"><span>{notification.organization.name}</span><span>{formatDateTime(notification.createdAt)}</span>{notification.event && <span>Event: {notification.event.title}</span>}{notification.proposal && <span>Proposal: {notification.proposal.title}</span>}</div></div><div className="flex shrink-0 flex-wrap gap-2">{href && <Link href={href} className="btn-secondary btn-sm">Open</Link>}{!notification.readAt && <MutationForm action="notification.read" hidden={{ notificationId: notification.id }} submitLabel="Mark read"><p /></MutationForm>}</div></div></article>;
    })}</div> : <div className="empty-state"><h2 className="font-semibold text-slate-800">No notifications in this view</h2><p className="mt-2 text-sm text-slate-500">New workflow updates will appear here.</p></div>}
    <div className="mt-6 flex justify-between">{searchParams.cursor && <Link href={query()} className="btn-secondary btn-sm">← Newer notifications</Link>}<span />{page.hasMore && page.nextCursor && <Link href={query(page.nextCursor)} className="btn-secondary btn-sm">Older notifications →</Link>}</div>
  </div>;
}

export default withPageErrors(NotificationsPage);
