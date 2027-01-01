import { describe, expect, it } from "vitest";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/db";
import { acceptInvitation, inviteUser, requestPasswordReset, resetPassword } from "@/lib/services/identity";
import { createFixture } from "./fixtures";

function tokenFromUrl(url: string): string {
  const token = new URL(url, "http://eventos.test").searchParams.get("token");
  if (!token) throw new Error("Expected a token in the development handoff URL");
  return token;
}

describe("public identity workflows", () => {
  it("accepts a scoped invitation once and creates only the requested membership", async () => {
    const fixture = await createFixture();
    const email = `invited-${crypto.randomUUID()}@test.local`;
    const invitation = await inviteUser(fixture.actors.admin, fixture.organization.id, {
      email,
      role: "VOLUNTEER",
      scopeType: "CLUB",
      scopeId: fixture.club.id,
    });
    if (!("rawToken" in invitation)) throw new Error("Expected a development invitation token");
    const accepted = await acceptInvitation({ token: invitation.rawToken, fullName: "Invited User", password: "InitialPass123!" });
    expect(accepted.user.email).toBe(email);
    expect(accepted.membership).toMatchObject({
      organizationId: fixture.organization.id,
      scopeType: "CLUB",
      scopeId: fixture.club.id,
      role: "VOLUNTEER",
      status: "ACTIVE",
    });
    expect(await prisma.membership.count({ where: { userId: accepted.user.id } })).toBe(1);
    await expect(acceptInvitation({ token: invitation.rawToken, fullName: "Invited User", password: "InitialPass123!" })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });

  it("invalidates recovery tokens and revokes sessions after a password reset", async () => {
    const fixture = await createFixture();
    const user = fixture.admin;
    const before = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    const unknown = await requestPasswordReset({ email: `missing-${crypto.randomUUID()}@test.local` });
    expect(unknown).not.toHaveProperty("devResetUrl");

    const requested = await requestPasswordReset({ email: user.email });
    const devResetUrl = "devResetUrl" in requested ? requested.devResetUrl : undefined;
    if (!devResetUrl) throw new Error("Expected a development recovery URL");
    const token = tokenFromUrl(devResetUrl);
    await resetPassword({ token, password: "UpdatedPass123!" });
    const after = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(after.sessionVersion).toBe(before.sessionVersion + 1);
    expect(after.passwordHash).not.toBe(before.passwordHash);
    expect(await bcrypt.compare("UpdatedPass123!", after.passwordHash!)).toBe(true);
    expect(await bcrypt.compare("Password123!", after.passwordHash!)).toBe(false);
    expect(await prisma.passwordResetToken.findFirst({ where: { userId: user.id, usedAt: null } })).toBeNull();
    await expect(resetPassword({ token, password: "UpdatedPass123!" })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });
});
