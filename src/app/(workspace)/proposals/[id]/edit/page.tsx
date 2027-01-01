import { withPageErrors } from "@/lib/page";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { ProposalForm } from "@/components/proposal-form";
import { getActor } from "@/lib/session";
import { getProposal } from "@/lib/services/proposals";

export const dynamic = "force-dynamic";
export const metadata = { title: "Edit proposal" };

async function EditProposalPage({ params }: { params: { id: string } }) {
  const actor = await getActor();
  if (!actor) redirect("/login");
  const access = await getProposal(actor, params.id);
  if (!access.canManage) notFound();
  if (!["DRAFT", "CHANGES_REQUESTED"].includes(access.proposal.status)) redirect(`/proposals/${params.id}`);
  return <div className="page-shell"><PageHeader eyebrow="Proposal revision" title={access.proposal.title} description="Saving creates a new draft version; submitted versions remain unchanged." actions={<Link href={`/proposals/${params.id}`} className="btn-secondary">Cancel</Link>} /><ProposalForm proposal={access.proposal} proposalId={params.id} /></div>;
}

export default withPageErrors(EditProposalPage);
