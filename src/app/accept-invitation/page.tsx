import Link from "next/link";
import { MutationForm } from "@/components/mutation-form";

export const metadata = { title: "Accept invitation" };

export default function AcceptInvitationPage({ searchParams }: { searchParams: { token?: string } }) {
  return <main className="flex min-h-screen items-center justify-center px-4 py-12"><div className="w-full max-w-md"><Link href="/login" className="text-sm font-semibold text-blue-700">← EventOS sign in</Link><div className="card card-pad mt-5"><div className="text-xs font-semibold uppercase tracking-wide text-blue-700">Organization invitation</div><h1 className="mt-2 text-2xl font-bold text-slate-950">Join your EventOS workspace</h1><p className="mt-2 text-sm text-slate-500">Choose your name and a password to accept the invitation.</p>{searchParams.token ? <MutationForm action="invitation.accept" hidden={{ token: searchParams.token }} submitLabel="Accept invitation" className="mt-6"><label className="label" htmlFor="fullName">Full name</label><input className="input" id="fullName" name="fullName" autoComplete="name" required minLength={2} /><label className="label mt-4" htmlFor="password">Password</label><input className="input" id="password" name="password" type="password" autoComplete="new-password" required minLength={12} /><p className="mt-2 text-xs text-slate-400">At least 12 characters.</p></MutationForm> : <div className="mt-6 rounded-xl bg-red-50 p-4 text-sm text-red-700">This invitation link is missing its token. Ask your administrator for a new invitation.</div>}</div></div></main>;
}
