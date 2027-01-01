import Link from "next/link";
import { redirect } from "next/navigation";
import { LoginForm } from "@/components/login-form";
import { getActor } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  if (await getActor()) redirect("/dashboard");
  return (
    <main className="grid min-h-screen lg:grid-cols-[1.05fr_0.95fr]">
      <section className="relative hidden overflow-hidden bg-slate-950 p-12 text-white lg:flex lg:flex-col lg:justify-between">
        <div className="absolute -right-24 -top-24 h-96 w-96 rounded-full bg-blue-600/20 blur-3xl" />
        <div className="absolute -bottom-32 -left-20 h-96 w-96 rounded-full bg-indigo-500/10 blur-3xl" />
        <div className="relative flex items-center gap-3"><span className="grid h-10 w-10 place-items-center rounded-xl bg-blue-600 text-lg font-bold">E</span><span className="text-xl font-bold tracking-tight">EventOS</span></div>
        <div className="relative max-w-lg">
          <div className="mb-5 text-xs font-semibold uppercase tracking-[0.2em] text-blue-300">Proposal to impact</div>
          <h1 className="text-4xl font-bold leading-tight tracking-tight sm:text-5xl">One workspace for every campus event.</h1>
          <p className="mt-6 text-lg leading-8 text-slate-300">From the first proposal to the final impact report, keep people, plans, money, and evidence connected.</p>
          <div className="mt-10 grid grid-cols-3 gap-4 border-t border-white/10 pt-8 text-sm text-slate-300"><div><div className="text-2xl font-bold text-white">01</div><div className="mt-1">Plan with context</div></div><div><div className="text-2xl font-bold text-white">02</div><div className="mt-1">Run with clarity</div></div><div><div className="text-2xl font-bold text-white">03</div><div className="mt-1">Prove the impact</div></div></div>
        </div>
        <div className="relative text-xs text-slate-500">Secure, role-scoped collaboration for campus teams.</div>
      </section>
      <section className="flex items-center justify-center px-5 py-12 sm:px-10">
        <div className="w-full max-w-md">
          <div className="mb-10 flex items-center gap-3 lg:hidden"><span className="grid h-10 w-10 place-items-center rounded-xl bg-blue-700 text-lg font-bold text-white">E</span><span className="text-xl font-bold">EventOS</span></div>
          <div className="text-sm font-semibold text-blue-700">Welcome back</div>
          <h2 className="mt-2 text-3xl font-bold tracking-tight text-slate-950">Sign in to your workspace</h2>
          <p className="mt-2 text-sm text-slate-500">Use your organization account to continue.</p>
          <LoginForm />
          <div className="mt-5 flex flex-wrap justify-between gap-3 text-xs font-semibold"><Link href="/forgot-password" className="text-blue-700">Forgot password?</Link><Link href="/accept-invitation" className="text-slate-500">Have an invitation?</Link></div>
        </div>
      </section>
    </main>
  );
}
