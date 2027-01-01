import { withPageErrors } from "@/lib/page";
import Link from "next/link";
import { redirect } from "next/navigation";
import { StatusBadge } from "@/components/status-badge";
import { formatDate } from "@/lib/format";
import { getActor } from "@/lib/session";
import { getEvent } from "@/lib/services/events";

export const dynamic = "force-dynamic";

async function EventLayout({ children, params }: { children: React.ReactNode; params: { id: string } }) {
  const actor = await getActor();
  if (!actor) redirect("/login");
  const access = await getEvent(actor, params.id);
  const canFinance = access.canManage || access.canReview || access.canViewDepartment;
  const links = [
    { href: `/events/${params.id}`, label: "Overview", show: true },
    { href: `/events/${params.id}/planning`, label: "Planning", show: !access.isParticipant },
    { href: `/events/${params.id}/participants`, label: "Participants", show: access.canManage },
    { href: `/events/${params.id}/operations`, label: "Operations", show: !access.isParticipant },
    { href: `/events/${params.id}/finance`, label: "Finance", show: canFinance },
    { href: `/events/${params.id}/reporting`, label: "Impact & closure", show: access.canAudit },
  ].filter((link) => link.show);
  return <div className="page-shell">
    <div className="mb-5"><Link href="/events" className="text-xs font-semibold text-blue-700 hover:text-blue-900">← All events</Link><div className="mt-3 flex flex-col justify-between gap-4 sm:flex-row sm:items-start"><div><div className="flex flex-wrap items-center gap-3"><h1 className="page-title">{access.event.title}</h1><StatusBadge status={access.event.status} /></div><p className="page-subtitle">{access.event.eventCode} · {formatDate(access.event.startAt)} · {access.event.venue}</p></div><div className="text-xs text-slate-400">{access.event.proposal.club.name}<br />{access.event.proposal.department.name}</div></div></div>
    <nav className="mb-6 flex gap-1 overflow-x-auto rounded-xl border border-slate-200 bg-white p-1.5" aria-label="Event workspace">{links.map((link) => <Link key={link.href} href={link.href} className="whitespace-nowrap rounded-lg px-3.5 py-2 text-sm font-medium text-slate-500 transition hover:bg-slate-100 hover:text-slate-900">{link.label}</Link>)}</nav>
    {children}
  </div>;
}

export default withPageErrors(EventLayout);
