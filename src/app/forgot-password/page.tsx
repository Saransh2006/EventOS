import Link from "next/link";
import { MutationForm } from "@/components/mutation-form";

export const metadata = { title: "Recover password" };

export default function ForgotPasswordPage() {
  return <main className="flex min-h-screen items-center justify-center px-4 py-12"><div className="w-full max-w-md"><Link href="/login" className="text-sm font-semibold text-blue-700">← Back to sign in</Link><div className="card card-pad mt-5"><h1 className="text-2xl font-bold text-slate-950">Recover your password</h1><p className="mt-2 text-sm text-slate-500">If the account is active, a recovery link will be generated. The response does not reveal whether an email exists.</p><MutationForm action="password.request" submitLabel="Request recovery link" className="mt-6"><label className="label" htmlFor="email">Work email</label><input className="input" id="email" name="email" type="email" autoComplete="email" required /></MutationForm></div></div></main>;
}
