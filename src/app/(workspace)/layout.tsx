import { withPageErrors } from "@/lib/page";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { getActor } from "@/lib/session";
import { unreadNotificationCount } from "@/lib/services/notifications";

export const dynamic = "force-dynamic";

async function WorkspaceLayout({ children }: { children: React.ReactNode }) {
  const actor = await getActor();
  if (!actor) redirect("/login");
  const unread = await unreadNotificationCount(actor).catch(() => 0);
  return <AppShell user={{ name: actor.name, email: actor.email }} unread={unread}>{children}</AppShell>;
}

export default withPageErrors(WorkspaceLayout);
