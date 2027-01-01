import { titleCase } from "@/lib/format";

const styles: Record<string, string> = {
  APPROVED: "badge-green", ACCEPTED: "badge-green", DONE: "badge-green", COMPLETED: "badge-green", RESOLVED: "badge-green", CHECKED_IN: "badge-green", ACTIVE: "badge-green", VERIFIED: "badge-green",
  SUBMITTED: "badge-blue", READY: "badge-blue", LIVE: "badge-blue", REGISTERED: "badge-blue", IN_PROGRESS: "badge-blue",
  DRAFT: "badge-slate", PLANNING: "badge-slate", BACKLOG: "badge-slate", TODO: "badge-slate", PLANNED: "badge-slate", OPEN: "badge-slate", NOT_PROVIDED: "badge-slate",
  CHANGES_REQUESTED: "badge-amber", INCOMPLETE: "badge-amber", WAITLISTED: "badge-amber", BLOCKED: "badge-amber", ACKNOWLEDGED: "badge-amber", SELF_REPORTED: "badge-amber", ESTIMATED: "badge-amber",
  REJECTED: "badge-red", CANCELLED: "badge-red", CLOSED: "badge-red", WONT_FIX: "badge-red", CRITICAL: "badge-red", HIGH: "badge-red", ABSENT: "badge-red",
};

export function StatusBadge({ status }: { status: string }) {
  return <span className={styles[status] ?? "badge-slate"}>{titleCase(status)}</span>;
}
