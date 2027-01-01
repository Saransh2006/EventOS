"use client";

import Link from "next/link";

export default function WorkspaceError({ error, reset }: { error: Error & { status?: number; code?: string }; reset: () => void }) {
  const unavailable = error.status === 404 || error.status === 403 || /not found|permission|forbidden|unauthor/i.test(error.message);
  return <div className="page-shell"><div className="empty-state mx-auto max-w-2xl"><div className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-slate-100 text-xl text-slate-500">{unavailable ? "⌕" : "!"}</div><h1 className="mt-4 text-xl font-bold text-slate-900">{unavailable ? "This workspace is not available" : "Something went wrong"}</h1><p className="mx-auto mt-2 max-w-md text-sm leading-6 text-slate-500">{unavailable ? "The record may have moved, your scope may have changed, or you may not have permission to view it." : "The request could not be completed. Your data has not been changed by this error page."}</p><div className="mt-5 flex flex-wrap justify-center gap-2"><Link href="/dashboard" className="btn-secondary">Back to overview</Link><button onClick={reset} className="btn-primary">Try again</button></div></div></div>;
}
