import Link from "next/link";
import { MutationForm } from "@/components/mutation-form";

export const metadata = { title: "Reset password" };

export default function ResetPasswordPage({ searchParams }: { searchParams: { token?: string } }) {
  return <main className="flex min-h-screen items-center justify-center px-4 py-12"><div className="w-full max-w-md"><Link href="/login" className="text-sm font-semibold text-blue-700">← Back to sign in</Link><div className="card card-pad mt-5"><h1 className="text-2xl font-bold text-slate-950">Choose a new password</h1><p className="mt-2 text-sm text-slate-500">Resetting your password revokes existing sessions.</p>{searchParams.token ? <MutationForm action="password.reset" hidden={{ token: searchParams.token }} submitLabel="Update password" className="mt-6"><label className="label" htmlFor="password">New password</label><input className="input" id="password" name="password" type="password" autoComplete="new-password" required minLength={12} /><p className="mt-2 text-xs text-slate-400">At least 12 characters.</p></MutationForm> : <div className="mt-6 rounded-xl bg-red-50 p-4 text-sm text-red-700">This recovery link is missing its token. Request a new link.</div>}</div></div></main>;
}
