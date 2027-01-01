import { withPageErrors } from "@/lib/page";
import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { formatDate, formatDateTime } from "@/lib/format";
import { getActor } from "@/lib/session";
import { listEvents } from "@/lib/services/events";
import { listNotifications } from "@/lib/services/notifications";
import { listProposals } from "@/lib/services/proposals";
import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";
export const metadata = { title: "Overview" };

async function DashboardPage() {
  const actor = await getActor();
  if (!actor) redirect("/login");
  const [events, proposals, notifications] = await Promise.all([listEvents(actor), listProposals(actor), listNotifications(actor, { limit: 5 })]);
  const submitted = proposals.filter((proposal) => proposal.status === "SUBMITTED");
  const activeEvents = events.filter((event) => !["CLOSED", "CANCELLED"].includes(event.status));
  return (
    <div className="page-shell">
      <PageHeader eyebrow="Your workspace" title={`Good to see you, ${actor.name?.split(" ")[0] || "there"}.`} description="A single view of the proposals, events, and decisions that need your attention." actions={<><Link href="/proposals/new" className="btn-secondary">New proposal</Link><Link href="/events" className="btn-primary">View events</Link></>} />
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { label: "Accessible events", value: events.length, note: `${activeEvents.length} active or planned` },
          { label: "Proposals in view", value: proposals.length, note: `${submitted.length} awaiting review` },
          { label: "Recent notifications", value: notifications.length, note: "Your latest updates" },
          { label: "Workspace", value: "F1–F9", note: "Proposal to impact" },
        ].map((stat) => <div key={stat.label} className="card card-pad"><div className="stat-label">{stat.label}</div><div className="stat-value">{stat.value}</div><div className="mt-1 text-xs text-slate-400">{stat.note}</div></div>)}
      </section>
      <div className="mt-6 grid gap-6 lg:grid-cols-[1.35fr_0.65fr]">
        <section className="card card-pad">
          <div className="flex items-center justify-between gap-3"><div><h2 className="section-title">Event workspaces</h2><p className="mt-1 text-xs text-slate-400">Jump back into planning, attendance, operations, or reporting.</p></div><Link href="/events" className="text-xs font-semibold text-blue-700 hover:text-blue-900">View all →</Link></div>
          {events.length ? <div className="mt-5 divide-y divide-slate-100">{events.slice(0, 5).map((event) => <Link key={event.id} href={`/events/${event.id}`} className="group flex items-center gap-4 py-4 first:pt-0 last:pb-0"><div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-blue-50 text-blue-700"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5 20V10m7 10V4m7 16v-7" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/></svg></div><div className="min-w-0 flex-1"><div className="truncate text-sm font-semibold text-slate-900 group-hover:text-blue-700">{event.title}</div><div className="mt-0.5 truncate text-xs text-slate-400">{event.eventCode} · {event.venue} · {formatDate(event.startAt)}</div></div><StatusBadge status={event.status} /><span className="text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-blue-600">→</span></Link>)}</div> : <div className="empty-state mt-5"><div className="text-sm font-semibold text-slate-700">No event workspaces yet</div><p className="mx-auto mt-2 max-w-sm text-xs text-slate-500">Create a proposal, get it approved, and activate its event workspace.</p><Link href="/proposals/new" className="btn-primary btn-sm mt-4">Start a proposal</Link></div>}
        </section>
        <section className="card card-pad">
          <div className="flex items-center justify-between"><h2 className="section-title">Latest updates</h2><Link href="/notifications" className="text-xs font-semibold text-blue-700">All notifications →</Link></div>
          {notifications.length ? <div className="mt-4 space-y-4">{notifications.map((notification) => <div key={notification.id} className="border-l-2 border-blue-100 pl-3"><div className="text-sm font-medium text-slate-800">{notification.title}</div><p className="mt-1 line-clamp-2 text-xs leading-5 text-slate-500">{notification.body}</p><div className="mt-1 text-[11px] text-slate-400">{formatDateTime(notification.createdAt)}</div></div>)}</div> : <div className="mt-6 rounded-xl bg-slate-50 p-5 text-center text-xs text-slate-500">You’re all caught up.</div>}
        </section>
      </div>
      {submitted.length > 0 && <section className="card card-pad mt-6"><div className="flex items-center justify-between"><div><h2 className="section-title">Review queue</h2><p className="mt-1 text-xs text-slate-400">Submitted proposals with a decision still to make.</p></div><Link href="/proposals" className="text-xs font-semibold text-blue-700">Open proposals →</Link></div><div className="table-wrap mt-5"><table className="data-table"><thead><tr><th>Proposal</th><th>Club</th><th>Updated</th><th>Status</th><th /></tr></thead><tbody>{submitted.slice(0, 6).map((proposal) => <tr key={proposal.id}><td className="font-medium text-slate-900">{proposal.title}</td><td>{proposal.club.name}</td><td>{formatDate(proposal.updatedAt)}</td><td><StatusBadge status={proposal.status} /></td><td><Link href={`/proposals/${proposal.id}`} className="font-semibold text-blue-700">Review →</Link></td></tr>)}</tbody></table></div></section>}
    </div>
  );
}

export default withPageErrors(DashboardPage);
