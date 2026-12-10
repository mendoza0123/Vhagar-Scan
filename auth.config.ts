import type { NextAuthConfig } from "next-auth";

// Store POS sign-in (only where NEXT_PUBLIC_STORE_LOCATION is set; the booth POS
// has no login). Edge-safe: no database here — middleware imports this file.
// The provider and the approval check live in auth.ts (Node runtime).
export const STORE_ROLES = ["admin", "store_manager", "cashier"] as const;

export const authConfig = {
  pages: { signIn: "/login", error: "/login" },
  // One shift: staff sign in again each day, so a phone left at the counter
  // doesn't stay signed in for weeks.
  session: { strategy: "jwt" as const, maxAge: 14 * 60 * 60 },
  trustHost: true,
  callbacks: {
    jwt({ token, user }) {
      if (user) {
        (token as any).role = (user as any).role ?? (token as any).role;
        (token as any).roles = (user as any).roles ?? (token as any).roles;
      }
      return token;
    },
    session({ session, token }) {
      if (session.user) {
        (session.user as any).role = (token as any).role ?? "cashier";
        (session.user as any).roles = (token as any).roles ?? ["cashier"];
      }
      return session;
    },
  },
  providers: [],
} satisfies NextAuthConfig;
