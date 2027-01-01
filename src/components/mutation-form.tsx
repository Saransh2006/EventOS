"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { useState, type FormEvent, type ReactNode } from "react";

type PreviewRow = { name?: string; registrationId?: string; category?: string; errors?: string[] };
type MutationResult = {
  message?: string;
  preview?: { counts?: Record<string, number>; rows?: PreviewRow[] };
  batchId?: string;
  qrDataUrl?: string;
  tokenId?: string;
  inviteUrl?: string;
  devResetUrl?: string;
};

export function MutationForm({
  action,
  children,
  submitLabel = "Save",
  className = "",
  hidden = {},
  redirectTo,
  resultView = "default",
  resetOnSuccess = true,
}: {
  action: string;
  children?: ReactNode;
  submitLabel?: string;
  className?: string;
  hidden?: Record<string, string>;
  redirectTo?: string;
  resultView?: "default" | "import" | "qr";
  resetOnSuccess?: boolean;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [result, setResult] = useState<MutationResult | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setPending(true);
    setError("");
    setMessage("");
    setResult(null);
    const body = new FormData(form);
    for (const [key, value] of Object.entries(hidden)) body.set(key, value);
    try {
      const response = await fetch(`/api/actions/${encodeURIComponent(action)}`, { method: "POST", body, headers: { Accept: "application/json" } });
      const payload = await response.json().catch(() => ({})) as { error?: string; message?: string; redirectTo?: string } & MutationResult;
      if (!response.ok) {
        setError(payload.error || "The operation could not be completed.");
        return;
      }
      setMessage(payload.message || "Saved successfully.");
      setResult(payload);
      if (payload.redirectTo || redirectTo) {
        router.push(payload.redirectTo || redirectTo!);
        router.refresh();
        return;
      }
      if (resetOnSuccess) form.reset();
      router.refresh();
    } catch {
      setError("The operation could not be completed. Check your connection and try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <form onSubmit={submit} className={className}>
        {children}
        {error && <div role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}
        {message && !result?.preview && !result?.qrDataUrl && <div role="status" className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">{message}</div>}
        <button type="submit" disabled={pending} className="btn-primary mt-4 w-full sm:w-auto">{pending ? "Working…" : submitLabel}</button>
      </form>
      {result?.preview && (
        <div className="mt-5 rounded-xl border border-blue-100 bg-blue-50/50 p-4" aria-live="polite">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div><div className="text-sm font-semibold text-blue-950">Import preview</div><div className="mt-1 text-xs text-blue-700">Review the rows before committing. Duplicate and invalid rows are not imported.</div></div>
            <div className="flex flex-wrap gap-2">{Object.entries(result.preview.counts ?? {}).map(([key, value]) => <span key={key} className="badge bg-white text-blue-700">{key}: {value}</span>)}</div>
          </div>
          {result.preview.rows && result.preview.rows.length > 0 && <div className="table-wrap mt-4 bg-white"><table className="data-table min-w-[520px]"><thead><tr><th>Participant</th><th>Registration ID</th><th>Status</th></tr></thead><tbody>{result.preview.rows.slice(0, 12).map((row, index) => <tr key={`${row.registrationId ?? "row"}-${index}`}><td>{row.name || "—"}</td><td>{row.registrationId || "—"}</td><td><span className={row.category === "accepted" ? "badge-green" : row.category === "duplicate" ? "badge-amber" : "badge-red"}>{row.category || "invalid"}</span>{row.errors?.length ? <div className="mt-1 text-xs text-red-600">{row.errors.join("; ")}</div> : null}</td></tr>)}</tbody></table></div>}
          {result.batchId && <MutationForm action="registration.commit" hidden={{ batchId: result.batchId }} submitLabel="Commit accepted rows" className="mt-4" />}
        </div>
      )}
      {(result?.inviteUrl || result?.devResetUrl) && <div className="mt-4 rounded-xl border border-blue-100 bg-blue-50 p-4 text-sm text-blue-800"><div className="font-semibold">Development handoff link</div><p className="mt-1 text-xs">Email delivery is not configured in this local environment. Use this single-use link to continue.</p><a href={result.inviteUrl || result.devResetUrl} className="mt-3 inline-flex font-semibold text-blue-700 underline">Open secure link →</a></div>}
      {result?.qrDataUrl && (
        <div className="mt-5 rounded-xl border border-slate-200 bg-slate-50 p-4 text-center" aria-live="polite">
          <div className="text-sm font-semibold text-slate-800">Check-in pass ready</div>
          <Image src={result.qrDataUrl} alt="Participant check-in QR code" width={192} height={192} unoptimized className="mx-auto mt-3 h-48 w-48 rounded-lg bg-white" />
          <p className="mt-2 text-xs text-slate-500">Scan this pass at the event checkpoint. The token is stored only as a hash.</p>
          {result.tokenId && <div className="mt-2 text-xs text-slate-400">Pass ID: {result.tokenId}</div>}
        </div>
      )}
    </>
  );
}
