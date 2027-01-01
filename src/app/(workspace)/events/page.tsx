import { withPageErrors } from "@/lib/page";
import Link from "next/link";
import { redirect } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { formatDate } from "@/lib/format";
import { getActor } from "@/lib/session";
import { listEvents } from "@/lib/services/events";

export const dynamic = "force-dynamic";
export const metadata = { title: "Events" };

async function EventsPage() {
  const actor = await getActor();
  if (!actor) redirect("/login");
  const events = await listEvents(actor);
  return <div className="page-shell"><PageHeader eyebrow="F3–F8 · Execution" title="Event workspaces" description="Plan the work, coordinate the day, and close the loop with impact." actions={<Link href="/proposals" className="btn-secondary">View proposals</Link>} />
    {events.length ? <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">{events.map((event) => <Link key={event.id} href={`/events/${event.id}`} className="card group overflow-hidden transition hover:-translate-y-0.5 hover:border-blue-300 hover:shadow-lg"><div className="h-1.5 bg-gradient-to-r from-blue-700 to-indigo-400" /><div className="card-pad"><div className="flex items-start justify-between gap-3"><div className="text-xs font-semibold uppercase tracking-wide text-slate-400">{event.eventCode}</div><StatusBadge status={event.status} /></div><h2 className="mt-3 text-lg font-bold leading-6 text-slate-900 group-hover:text-blue-700">{event.title}</h2><p className="mt-2 line-clamp-2 text-sm text-slate-500">{event.proposal.summary}</p><div className="mt-5 space-y-2 border-t border-slate-100 pt-4 text-xs text-slate-500"><div className="flex items-center gap-2"><span className="text-slate-400">📅</span>{formatDate(event.startAt)}</div><div className="flex items-center gap-2"><span className="text-slate-400">⌖</span><span className="truncate">{event.venue}</span></div><div className="flex items-center gap-2"><span className="text-slate-400">◉</span>{event.proposal.club.name}</div></div><div className="mt-5 text-xs font-semibold text-blue-700">Open workspace →</div></div></Link>)}</div> : <div className="empty-state"><h2 className="text-base font-semibold text-slate-800">No accessible events</h2><p className="mx-auto mt-2 max-w-md text-sm text-slate-500">Approved proposals appear here after their event workspace is activated.</p><Link href="/proposals" className="btn-primary mt-5">Go to proposals</Link></div>}
  </div>;
}

export default withPageErrors(EventsPage);
