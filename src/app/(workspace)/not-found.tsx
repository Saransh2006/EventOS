import Link from "next/link";

export default function WorkspaceNotFound() {
  return <div className="page-shell"><div className="empty-state mx-auto max-w-2xl"><div className="text-xs font-semibold uppercase tracking-[0.18em] text-blue-700">404</div><h1 className="mt-2 text-xl font-bold text-slate-900">Page not found</h1><p className="mx-auto mt-2 max-w-md text-sm text-slate-500">The page or record is not available in your current workspace.</p><Link href="/dashboard" className="btn-primary mt-5">Back to overview</Link></div></div>;
}
