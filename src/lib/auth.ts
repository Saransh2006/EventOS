import type { NextAuthOptions } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "./db";

const credentialsSchema = z.object({
  email: z.string().trim().email().transform((value) => value.toLowerCase()),
  password: z.string().min(1).max(200),
});

// A small in-memory guard is sufficient for the single-process MVP. Production
// deployments should replace it with a shared/Redis rate limiter.
const attempts = new Map<string, { count: number; resetAt: number }>();

function tooManyAttempts(key: string): boolean {
  const now = Date.now();
  const current = attempts.get(key);
  if (!current || current.resetAt < now) {
    attempts.set(key, { count: 1, resetAt: now + 60_000 });
    return false;
  }
  current.count += 1;
  return current.count > 10;
}

function recordFailure(key: string) {
  const current = attempts.get(key);
  if (current) current.count += 1;
}

function previewCookie(name: string, maxAge?: number) {
  return {
    name,
    options: {
      httpOnly: true,
      sameSite: "none" as const,
      path: "/",
      secure: true,
      ...(maxAge === undefined ? {} : { maxAge }),
    },
  };
}

export const authOptions: NextAuthOptions = {
  secret: process.env.NEXTAUTH_SECRET ?? process.env.AUTH_SECRET,
  session: { strategy: "jwt", maxAge: 8 * 60 * 60 },
  pages: { signIn: "/login" },
  // Arena embeds the preview in a cross-origin iframe. Lax cookies are not
  // sent with its auth fetches, so use Secure None cookies only for that
  // HTTPS preview. The getter is evaluated by NextAuth at request time.
  get cookies() {
    if (!process.env.E2B_SANDBOX_ID || !process.env.NEXTAUTH_URL?.startsWith("https://")) {
      return undefined;
    }
    return {
      sessionToken: previewCookie("__Secure-next-auth.session-token"),
      callbackUrl: previewCookie("__Secure-next-auth.callback-url"),
      csrfToken: previewCookie("__Host-next-auth.csrf-token"),
      pkceCodeVerifier: previewCookie("__Secure-next-auth.pkce.code_verifier", 60 * 15),
      state: previewCookie("__Secure-next-auth.state", 60 * 15),
      nonce: previewCookie("__Secure-next-auth.nonce", 60 * 15),
    };
  },
  providers: [
    CredentialsProvider({
      name: "Email and password",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      async authorize(credentials) {
        const parsed = credentialsSchema.safeParse(credentials);
        if (!parsed.success) return null;
        const { email, password } = parsed.data;
        if (tooManyAttempts(email)) return null;
        const user = await prisma.user.findFirst({
          where: { email, accountStatus: "ACTIVE", deletedAt: null },
        });
        if (!user?.passwordHash || !(await bcrypt.compare(password, user.passwordHash))) {
          recordFailure(email);
          return null;
        }
        attempts.delete(email);
        return {
          id: user.id,
          email: user.email,
          name: user.fullName,
          sessionVersion: user.sessionVersion,
        };
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.uid = user.id;
        token.sessionVersion = (user as { sessionVersion?: number }).sessionVersion ?? 0;
      }
      return token;
    },
    async session({ session, token }) {
      if (session.user && token.uid) {
        session.user.id = String(token.uid);
        session.user.sessionVersion = Number(token.sessionVersion ?? 0);
      }
      return session;
    },
  },
};

declare module "next-auth" {
  interface Session {
    user?: {
      id: string;
      email?: string | null;
      name?: string | null;
      sessionVersion: number;
    };
  }
  interface User {
    sessionVersion?: number;
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    uid?: string;
    sessionVersion?: number;
  }
}
