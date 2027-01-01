import { afterEach, describe, expect, it, vi } from "vitest";
import { authOptions } from "@/lib/auth";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("authentication cookie compatibility", () => {
  it("allows secure cross-origin auth cookies in an HTTPS Arena preview", () => {
    vi.stubEnv("E2B_SANDBOX_ID", "preview-test");
    vi.stubEnv("NEXTAUTH_URL", "https://preview.eventos.test");

    expect(authOptions.cookies?.sessionToken).toMatchObject({
      name: "__Secure-next-auth.session-token",
      options: { httpOnly: true, sameSite: "none", secure: true, path: "/" },
    });
    expect(authOptions.cookies?.csrfToken).toMatchObject({
      name: "__Host-next-auth.csrf-token",
      options: { httpOnly: true, sameSite: "none", secure: true, path: "/" },
    });
    expect(authOptions.cookies?.callbackUrl?.options.sameSite).toBe("none");
  });

  it("leaves local development cookies at the NextAuth defaults", () => {
    vi.stubEnv("E2B_SANDBOX_ID", "");
    vi.stubEnv("NEXTAUTH_URL", "http://localhost:3000");

    expect(authOptions.cookies).toBeUndefined();
  });
});
