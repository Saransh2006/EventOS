import { withPageErrors } from "@/lib/page";
import Link from "next/link";
import { redirect } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { formatDateTime } from "@/lib/format";
import { getActor } from "@/lib/session";
import { listOrganizations } from "@/lib/services/identity";
import { listAuditEventsPage } from "@/lib/services/audit";

export const dynamic = "force-dynamic";
export const metadata = { title: "Audit history" };

function json(value: unknown) {
  if (value === null || value === undefined) return "No payload";
  try { return JSON.stringify(value, null, 2); } catch { return "Payload unavailable"; }
}

async function AuditPage({ searchParams }: { searchParams: { organization?: string; action?: string; cursor?: string } }) {
  const actor = await getActor();
  if (!actor) redirect("/login");
  const organizations = await listOrganizations(actor);
  const organization = organizations.find((item) => item.id === searchParams.organization) ?? organizations[0];
  if (!organization) return <div className="page-shell"><PageHeader title="Audit history" /><div className="empty-state">No organization is available in your active memberships.</div></div>;
  const page = await listAuditEventsPage(actor, organization.id, { action: searchParams.action, cursor: searchParams.cursor, limit: 100 });
  const nextQuery = page.nextCursor ? `/audit?${new URLSearchParams({ organization: organization.id, ...(searchParams.action ? { action: searchParams.action } : {}), cursor: page.nextCursor }).toString()}` : null;
  return <div className="page-shell"><PageHeader eyebrow="Accountability" title="Audit history" description="Sanitized, append-only records for the scopes you can access." />
    <form method="get" className="card card-pad mb-5"><div className="form-grid items-end"><div><label className="label" htmlFor="audit-organization">Organization</label><select className="select" id="audit-organization" name="organization" defaultValue={organization.id}>{organizations.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></div><div><label className="label" htmlFor="audit-action">Action contains</label><input className="input" id="audit-action" name="action" defaultValue={searchParams.action} placeholder="e.g. proposal.reviewed" /></div><div><button className="btn-primary" type="submit">Apply filters</button></div></div></form>
    <div className="mb-4 flex items-center justify-between"><div className="text-sm font-semibold text-slate-800">{organization.name}</div><span className="text-xs text-slate-400">{page.items.length} records shown</span></div>
    {page.items.length ? <div className="space-y-3">{page.items.map((entry) => <article key={entry.id} className="card card-pad"><div className="flex flex-col justify-between gap-3 sm:flex-row"><div><div className="text-sm font-semibold text-slate-900">{entry.action}</div><div className="mt-1 text-xs text-slate-400">{entry.entityType} · {entry.entityId}</div></div><div className="text-xs text-slate-400">{formatDateTime(entry.createdAt)}{entry.eventId && <><br /><Link href={`/events/${entry.eventId}`} className="font-semibold text-blue-700">Open event →</Link></>}</div></div><div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-500"><span>Actor: {entry.actorId || "System"}</span><span>Organization: {organization.name}</span></div><details className="mt-3"><summary className="cursor-pointer text-xs font-semibold text-blue-700">View sanitized payload</summary><div className="mt-3 grid gap-3 lg:grid-cols-2">{entry.beforeJson !== null && <div><div className="label">Before</div><pre className="max-h-72 overflow-auto rounded-xl bg-slate-950 p-3 text-xs leading-5 text-slate-200">{json(entry.beforeJson)}</pre></div>}{entry.afterJson !== null && <div><div className="label">After</div><pre className="max-h-72 overflow-auto rounded-xl bg-slate-950 p-3 text-xs leading-5 text-slate-200">{json(entry.afterJson)}</pre></div>}</div></details></article>)}</div> : <div className="empty-state"><h2 className="font-semibold text-slate-800">No audit records in this scope</h2><p className="mt-2 text-sm text-slate-500">Try another organization or action filter.</p></div>}
    <div className="mt-6 flex justify-between">{searchParams.cursor && <Link href={`/audit?organization=${organization.id}`} className="btn-secondary btn-sm">← Newer records</Link>}<span />{nextQuery && <Link href={nextQuery} className="btn-secondary btn-sm">Older records →</Link>}</div>
  </div>;
}

export default withPageErrors(AuditPage);
