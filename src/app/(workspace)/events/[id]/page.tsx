import { withPageErrors } from "@/lib/page";
import Link from "next/link";
import { redirect } from "next/navigation";
import { StatusBadge } from "@/components/status-badge";
import { formatDateTime } from "@/lib/format";
import { getActor } from "@/lib/session";
import { getEventDayOverview } from "@/lib/services/operations";
import { eventStatusTransitions, getEvent } from "@/lib/services/events";
import { MutationForm } from "@/components/mutation-form";

export const dynamic = "force-dynamic";
export const metadata = { title: "Event overview" };

async function EventOverviewPage({ params }: { params: { id: string } }) {
  const actor = await getActor();
  if (!actor) redirect("/login");
  const [overview, access] = await Promise.all([getEventDayOverview(actor, params.id), getEvent(actor, params.id)]);
  const { event } = overview;
  return <div>
    {overview.restricted && <div className="mb-5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">You have read-only event access. Operational details and participant records are limited to your assigned scope.</div>}
    <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {[
        { label: "Registered participants", value: overview.attendance?.registered ?? "—", note: overview.attendance ? `${overview.attendance.checkedIn} checked in` : "Participant summary restricted" },
        { label: "Tasks", value: overview.tasks.total, note: `${overview.tasks.done} done · ${overview.tasks.overdue} overdue` },
        { label: "Open incidents", value: overview.incidents.open, note: `${overview.incidents.unassignedHigh} high priority unassigned` },
        { label: "Run-of-show", value: overview.schedule.length, note: overview.attendance ? `${overview.attendance.checkpoints} attendance checkpoints` : "Attendance summary restricted" },
      ].map((stat) => <div key={stat.label} className="card card-pad"><div className="stat-label">{stat.label}</div><div className="stat-value">{stat.value}</div><div className="mt-1 text-xs text-slate-400">{stat.note}</div></div>)}
    </section>
    {access.canManage && (eventStatusTransitions[event.status]?.length ?? 0) > 0 && <section className="card card-pad mt-6"><div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end"><div><h2 className="section-title">Event lifecycle</h2><p className="mt-1 text-xs text-slate-400">Move the workspace forward as registration and delivery progress.</p></div><MutationForm action="event.status" hidden={{ eventId: event.id }} submitLabel="Update status" className="flex items-end gap-2"><div><label className="label" htmlFor="event-next-status">Next status</label><select className="select" id="event-next-status" name="status">{(eventStatusTransitions[event.status] ?? []).map((status) => <option key={status} value={status}>{status.replaceAll("_", " ")}</option>)}</select></div></MutationForm></div></section>}
    <div className="mt-6 grid gap-6 lg:grid-cols-2">
      <section className="card card-pad"><div className="flex items-center justify-between"><div><h2 className="section-title">Today’s run-of-show</h2><p className="mt-1 text-xs text-slate-400">Planned sequence and ownership</p></div>{!overview.restricted && <Link href={`/events/${event.id}/operations`} className="text-xs font-semibold text-blue-700">Manage →</Link>}</div>{overview.schedule.length ? <div className="mt-5 space-y-4">{overview.schedule.slice(0, 6).map((item) => <div key={item.id} className="flex gap-3"><div className="w-24 shrink-0 text-xs font-medium text-slate-500">{formatDateTime(item.plannedStartAt)}</div><div className="border-l border-slate-200 pl-3"><div className="text-sm font-semibold text-slate-800">{item.title}</div><div className="mt-1 text-xs text-slate-400">{item.location || "Location not set"}</div></div></div>)}</div> : <div className="mt-5 rounded-xl bg-slate-50 p-5 text-center text-sm text-slate-500">No schedule items yet.</div>}</section>
      <section className="card card-pad"><div className="flex items-center justify-between"><div><h2 className="section-title">Needs attention</h2><p className="mt-1 text-xs text-slate-400">Open incidents in your visible scope</p></div>{!overview.restricted && <Link href={`/events/${event.id}/operations`} className="text-xs font-semibold text-blue-700">Operations →</Link>}</div>{overview.incidents.items.length ? <div className="mt-5 space-y-3">{overview.incidents.items.slice(0, 5).map((incident) => <div key={incident.id} className="rounded-xl border border-slate-100 p-3"><div className="flex items-center justify-between gap-2"><div className="text-sm font-semibold text-slate-800">{incident.title}</div><StatusBadge status={incident.severity} /></div><div className="mt-1 text-xs text-slate-400">{incident.category.replaceAll("_", " ")} · {formatDateTime(incident.reportedAt)}</div></div>)}</div> : <div className="mt-5 rounded-xl bg-emerald-50 p-5 text-center text-sm text-emerald-700">No open incidents in your scope.</div>}</section>
    </div>
    <section className="card card-pad mt-6"><div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center"><div><h2 className="section-title">Keep the event moving</h2><p className="mt-1 text-sm text-slate-500">The workspace follows the event from approved proposal to final report.</p></div><div className="flex flex-wrap gap-2">{!overview.restricted && <Link href={`/events/${event.id}/planning`} className="btn-secondary btn-sm">Update plan</Link>}{!overview.restricted && <Link href={`/events/${event.id}/operations`} className="btn-secondary btn-sm">Run of show</Link>}{event.status !== "CLOSED" && <Link href={`/events/${event.id}/reporting`} className="btn-primary btn-sm">Impact report</Link>}</div></div></section>
  </div>;
}

export default withPageErrors(EventOverviewPage);
