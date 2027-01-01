import { withPageErrors } from "@/lib/page";
import Link from "next/link";
import { redirect } from "next/navigation";
import { MutationForm } from "@/components/mutation-form";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { formatDate, formatDateTime } from "@/lib/format";
import { getActor } from "@/lib/session";
import { getProposal } from "@/lib/services/proposals";

export const dynamic = "force-dynamic";
export const metadata = { title: "Proposal" };

function Detail({ label, value }: { label: string; value?: unknown }) {
  return <div><dt className="text-xs font-semibold uppercase tracking-wide text-slate-400">{label}</dt><dd className="mt-1 whitespace-pre-wrap text-sm leading-6 text-slate-700">{value === null || value === undefined || value === "" ? "Not provided" : String(value)}</dd></div>;
}

async function ProposalDetailPage({ params }: { params: { id: string } }) {
  const actor = await getActor();
  if (!actor) redirect("/login");
  const access = await getProposal(actor, params.id);
  const { proposal, versions, actions, comments, canManage, canReview } = access;
  const editable = canManage && ["DRAFT", "CHANGES_REQUESTED"].includes(proposal.status);
  return <div className="page-shell">
    <PageHeader eyebrow={`${proposal.club.name} · ${proposal.department.name}`} title={proposal.title} description={proposal.summary} actions={<><a href={`/api/proposals/${proposal.id}/pdf`} className="btn-secondary">Proposal PDF</a>{editable && <Link href={`/proposals/${proposal.id}/edit`} className="btn-primary">Revise draft</Link>}</>} />
    <div className="mb-5 flex flex-wrap items-center gap-2"><StatusBadge status={proposal.status} />{proposal.currentVersionId && <span className="text-xs text-slate-400">Current version: {versions.find((version) => version.id === proposal.currentVersionId)?.versionNumber ?? "—"}</span>}</div>
    <div className="grid gap-6 lg:grid-cols-[1.25fr_0.75fr]">
      <div className="space-y-6">
        <section className="card card-pad"><h2 className="section-title">Proposal brief</h2><dl className="mt-5 grid gap-5 sm:grid-cols-2"><Detail label="Event type" value={proposal.eventType} /><Detail label="Venue" value={proposal.venue} /><Detail label="Organizer" value={proposal.organizer} /><Detail label="Proposed schedule" value={`${formatDateTime(proposal.proposedStartAt)} → ${formatDateTime(proposal.proposedEndAt)}`} /><Detail label="Target audience" value={proposal.targetAudience} /><Detail label="Expected attendance" value={proposal.expectedAttendance} /><Detail label="Capacity" value={proposal.capacity} /><Detail label="Eligibility" value={proposal.eligibility} /></dl><div className="mt-6 grid gap-5 border-t border-slate-100 pt-5 sm:grid-cols-2"><Detail label="Description" value={proposal.description} /><Detail label="Objectives" value={proposal.objectives} /><Detail label="Student benefits" value={proposal.benefits} /><Detail label="Learning outcomes" value={proposal.learningOutcomes} /><Detail label="Resources requested" value={proposal.resourcesRequested} /><Detail label="Institutional benefits" value={proposal.institutionalBenefits} /><Detail label="Risk and logistics" value={proposal.riskLogistics} /></div></section>
        <section className="card card-pad"><div className="flex items-center justify-between"><h2 className="section-title">Version history</h2><span className="text-xs text-slate-400">{versions.length} versions</span></div><div className="mt-4 space-y-3">{versions.map((version) => <div key={version.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-100 bg-slate-50/60 p-4"><div><div className="text-sm font-semibold text-slate-800">Version {version.versionNumber}</div><div className="mt-1 text-xs text-slate-400">{version.submittedAt ? `Submitted ${formatDateTime(version.submittedAt)}` : `Created ${formatDateTime(version.createdAt)}`}</div></div><div className="flex items-center gap-3"><StatusBadge status={version.status} /><a href={`/api/proposals/${proposal.id}/pdf?version=${version.id}`} className="text-xs font-semibold text-blue-700">PDF</a></div></div>)}</div></section>
      </div>
      <div className="space-y-6">
        {editable && <section className="card card-pad"><h2 className="section-title">Ready for review?</h2><p className="mt-2 text-sm leading-6 text-slate-500">Submission validates the required sections and freezes this version for the department reviewer.</p><MutationForm action="proposal.submit" hidden={{ proposalId: proposal.id }} submitLabel="Submit for review" className="mt-4" ><p /></MutationForm></section>}
        {canReview && proposal.status === "SUBMITTED" && <section className="card card-pad"><h2 className="section-title">Department review</h2><p className="mt-2 text-sm text-slate-500">A decision is recorded against this exact submitted version.</p><MutationForm action="proposal.review" hidden={{ proposalId: proposal.id }} submitLabel="Record decision" className="mt-4"><div><label className="label" htmlFor="decision">Decision</label><select className="select" id="decision" name="decision" defaultValue="APPROVED"><option value="APPROVED">Approve</option><option value="CHANGES_REQUESTED">Request changes</option><option value="REJECTED">Reject</option></select></div><div className="mt-4"><label className="label" htmlFor="comments">Comments</label><textarea className="textarea" id="comments" name="comments" rows={4} placeholder="Required when requesting changes or rejecting" /></div></MutationForm></section>}
        {canManage && proposal.status === "APPROVED" && <section className="card card-pad"><h2 className="section-title">Approved and ready</h2><p className="mt-2 text-sm text-slate-500">Activate the event workspace to start planning, registrations, and operations.</p><MutationForm action="proposal.activate" hidden={{ proposalId: proposal.id }} submitLabel="Activate event workspace" className="mt-4"><p /></MutationForm></section>}
        {(canManage || canReview) && <section className="card card-pad"><h2 className="section-title">Discussion</h2><MutationForm action="proposal.comment" hidden={{ proposalId: proposal.id }} submitLabel="Add comment" className="mt-4"><label className="label" htmlFor="body">Comment</label><textarea className="textarea" id="body" name="body" rows={4} required placeholder="Add context for the proposal owner or reviewer" /></MutationForm>{comments.length > 0 && <div className="mt-5 space-y-3">{comments.slice(0, 8).map((comment) => <div key={comment.id} className="rounded-xl bg-slate-50 p-3"><div className="text-xs text-slate-400">{formatDateTime(comment.createdAt)}</div><p className="mt-1 whitespace-pre-wrap text-sm text-slate-700">{comment.body}</p></div>)}</div>}</section>}
        <section className="card card-pad"><h2 className="section-title">Approval trail</h2><div className="mt-4 space-y-3">{actions.length ? actions.map((action) => <div key={action.id} className="border-l-2 border-slate-200 pl-3"><div className="flex flex-wrap items-center gap-2"><StatusBadge status={action.decision} /><span className="text-xs text-slate-400">{formatDateTime(action.decidedAt)}</span></div>{action.comments && <p className="mt-1 text-sm text-slate-600">{action.comments}</p>}</div>) : <p className="text-sm text-slate-400">No decisions recorded yet.</p>}</div></section>
      </div>
    </div>
  </div>;
}

export default withPageErrors(ProposalDetailPage);
