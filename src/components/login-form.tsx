"use client";

import { signIn } from "next-auth/react";
import { useState, type FormEvent } from "react";

export function LoginForm() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError("");
    const form = new FormData(event.currentTarget);
    try {
      const result = await signIn("credentials", {
        email: String(form.get("email") || ""),
        password: String(form.get("password") || ""),
        callbackUrl: "/dashboard",
        redirect: false,
      });
      if (result?.error) {
        setError("Email or password is incorrect, or the account is inactive.");
        return;
      }
      if (!result?.ok) {
        setError("Unable to sign in. Please try again.");
        return;
      }
      // A full navigation ensures the new session cookie is sent with the
      // dashboard request instead of reusing a prefetched logged-out route.
      window.location.assign("/dashboard");
    } catch {
      setError("Unable to sign in. Please try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={submit} className="mt-8 space-y-5">
      <div><label className="label" htmlFor="email">Work email</label><input className="input" id="email" name="email" type="email" autoComplete="email" placeholder="you@college.edu" required /></div>
      <div><label className="label" htmlFor="password">Password</label><input className="input" id="password" name="password" type="password" autoComplete="current-password" placeholder="Enter your password" required /></div>
      {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}
      <button className="btn-primary w-full" disabled={pending}>{pending ? "Signing in…" : "Sign in to EventOS"}</button>
      <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs leading-5 text-slate-500">
        <div className="font-semibold text-slate-700">Synthetic pilot account</div>
        <div className="mt-1">admin@eventos.demo · Password123!</div>
        <div>Reviewer: reviewer@eventos.demo · Club: club@eventos.demo</div>
      </div>
    </form>
  );
}
