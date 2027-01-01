import { withPageErrors } from "@/lib/page";
import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { formatDate } from "@/lib/format";
import { getActor } from "@/lib/session";
import { listProposals } from "@/lib/services/proposals";
import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";
export const metadata = { title: "Proposals" };

async function ProposalsPage() {
  const actor = await getActor();
  if (!actor) redirect("/login");
  const proposals = await listProposals(actor);
  return <div className="page-shell"><PageHeader eyebrow="F2 · Approvals" title="Proposals" description="Author, submit, and review event proposals with an immutable decision trail." actions={<Link href="/proposals/new" className="btn-primary">New proposal</Link>} />
    {proposals.length ? <div className="card overflow-hidden"><div className="table-wrap rounded-none border-0"><table className="data-table"><thead><tr><th>Proposal</th><th>Club / department</th><th>Proposed date</th><th>Version</th><th>Status</th><th /></tr></thead><tbody>{proposals.map((proposal) => <tr key={proposal.id}><td><Link href={`/proposals/${proposal.id}`} className="font-semibold text-slate-900 hover:text-blue-700">{proposal.title}</Link><div className="mt-1 max-w-md truncate text-xs text-slate-400">{proposal.summary}</div></td><td>{proposal.club.name}<div className="mt-1 text-xs text-slate-400">{proposal.department.name}</div></td><td>{formatDate(proposal.proposedStartAt)}</td><td>{proposal.versions[0]?.versionNumber ?? "—"}</td><td><StatusBadge status={proposal.status} /></td><td><Link href={`/proposals/${proposal.id}`} className="font-semibold text-blue-700">Open →</Link></td></tr>)}</tbody></table></div></div> : <div className="empty-state"><h2 className="text-base font-semibold text-slate-800">No proposals in your scopes</h2><p className="mx-auto mt-2 max-w-md text-sm text-slate-500">Start with a club proposal. Department reviewers and club administrators will see it in their respective queues.</p><Link href="/proposals/new" className="btn-primary mt-5">Create the first proposal</Link></div>}
  </div>;
}

export default withPageErrors(ProposalsPage);
