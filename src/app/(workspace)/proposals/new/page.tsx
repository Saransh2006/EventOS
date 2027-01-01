import { withPageErrors } from "@/lib/page";
import Link from "next/link";
import { redirect } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { ProposalForm } from "@/components/proposal-form";
import { getActor } from "@/lib/session";
import { listClubs } from "@/lib/services/identity";

export const dynamic = "force-dynamic";
export const metadata = { title: "New proposal" };

async function NewProposalPage({ searchParams }: { searchParams: { club?: string } }) {
  const actor = await getActor();
  if (!actor) redirect("/login");
  const clubs = await listClubs(actor);
  if (!clubs.length) return <div className="page-shell"><PageHeader title="New proposal" /><div className="empty-state"><h2 className="font-semibold text-slate-800">A club scope is required</h2><p className="mt-2 text-sm text-slate-500">Ask an organization or department administrator to create a club and assign you to it.</p><Link href="/admin" className="btn-secondary mt-5">Open administration</Link></div></div>;
  const selected = clubs.find((club) => club.id === searchParams.club) ?? (clubs.length === 1 ? clubs[0] : null);
  if (!selected) return <div className="page-shell"><PageHeader eyebrow="F2 · Approvals" title="Choose a club" description="Proposals are authored within a club scope." /><div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{clubs.map((club) => <Link key={club.id} href={`/proposals/new?club=${club.id}`} className="card card-pad transition hover:border-blue-300 hover:shadow-md"><div className="text-base font-semibold text-slate-900">{club.name}</div><div className="mt-2 text-sm text-slate-500">{club.department.name}</div><div className="mt-5 text-xs font-semibold text-blue-700">Start proposal →</div></Link>)}</div></div>;
  return <div className="page-shell"><PageHeader eyebrow="F2 · Approvals" title="New proposal" description={`${selected.name} · ${selected.department.name}`} actions={<Link href="/proposals" className="btn-secondary">Back to proposals</Link>} /><ProposalForm clubId={selected.id} /></div>;
}

export default withPageErrors(NewProposalPage);
