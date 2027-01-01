"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { signOut } from "next-auth/react";
import type { ReactNode } from "react";

const navigation = [
  { href: "/dashboard", label: "Overview" },
  { href: "/proposals", label: "Proposals" },
  { href: "/events", label: "Events" },
  { href: "/notifications", label: "Notifications" },
  { href: "/audit", label: "Audit" },
  { href: "/admin", label: "Administration" },
];

function Logo() {
  return (
    <Link href="/dashboard" className="flex items-center gap-2.5" aria-label="EventOS overview">
      <span className="grid h-9 w-9 place-items-center rounded-xl bg-blue-700 text-white shadow-sm">
        <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M4 15.5V9m6 6.5V4.5m6 11V7" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"/><path d="M3 17h14" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"/></svg>
      </span>
      <span className="text-lg font-bold tracking-tight text-slate-950">EventOS</span>
    </Link>
  );
}

export function AppShell({ children, user, unread }: { children: ReactNode; user: { name?: string | null; email?: string | null }; unread: number }) {
  const pathname = usePathname();
  return (
    <div className="min-h-screen">
      <header className="border-b border-slate-200/80 bg-white/95 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          <Logo />
          <div className="flex items-center gap-2 sm:gap-4">
            <Link href="/notifications" className="relative rounded-lg p-2 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900" aria-label={`${unread} unread notifications`}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9ZM10 21h4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"/></svg>
              {unread > 0 && <span className="absolute right-0.5 top-0.5 grid min-h-4 min-w-4 place-items-center rounded-full bg-blue-700 px-1 text-[10px] font-bold text-white">{unread > 99 ? "99+" : unread}</span>}
            </Link>
            <div className="hidden text-right sm:block">
              <div className="max-w-40 truncate text-sm font-semibold text-slate-800">{user.name || "Signed in"}</div>
              <div className="max-w-40 truncate text-xs text-slate-400">{user.email}</div>
            </div>
            <button onClick={() => signOut({ callbackUrl: "/login" })} className="rounded-lg px-2.5 py-2 text-xs font-semibold text-slate-500 transition hover:bg-slate-100 hover:text-slate-900">Sign out</button>
          </div>
        </div>
        <nav className="mx-auto flex max-w-7xl gap-1 overflow-x-auto px-3 pb-3 sm:px-6 lg:px-8" aria-label="Main navigation">
          {navigation.map((item) => {
            const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
            return <Link key={item.href} href={item.href} className={`whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium transition ${active ? "bg-blue-50 text-blue-700" : "text-slate-500 hover:bg-slate-100 hover:text-slate-900"}`}>{item.label}</Link>;
          })}
        </nav>
      </header>
      <main>{children}</main>
      <footer className="mx-auto max-w-7xl px-4 pb-8 pt-4 text-xs text-slate-400 sm:px-6 lg:px-8">EventOS · Proposal to impact, with every decision in view.</footer>
    </div>
  );
}
