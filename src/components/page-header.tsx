import type { ReactNode } from "react";

export function PageHeader({ eyebrow, title, description, actions }: { eyebrow?: string; title: string; description?: string; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
      <div>{eyebrow && <div className="mb-1 text-xs font-semibold uppercase tracking-[0.16em] text-blue-700">{eyebrow}</div>}<h1 className="page-title">{title}</h1>{description && <p className="page-subtitle">{description}</p>}</div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}
