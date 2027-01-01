import { getServerSession } from "next-auth";
import { authOptions } from "./auth";
import { prisma } from "./db";
import { actorFromUser } from "./rbac";
import type { Actor } from "./domain";

/** Resolve the actor from the verified session and re-check revocation/status. */
export async function getActor(): Promise<Actor | null> {
  const session = await getServerSession(authOptions);
  const userId = session?.user?.id;
  if (!userId) return null;
  const user = await prisma.user.findFirst({
    where: { id: userId, accountStatus: "ACTIVE", deletedAt: null },
  });
  if (!user || user.sessionVersion !== session.user?.sessionVersion) return null;
  return actorFromUser(user);
}

export async function requireActor(): Promise<Actor> {
  const actor = await getActor();
  if (!actor) {
    const { DomainError } = await import("./domain");
    throw new DomainError("UNAUTHENTICATED", "Sign in to continue", 401);
  }
  return actor;
}
