import type { NextAuthConfig } from "next-auth";
import { sql } from "@/lib/db";

// Store POS sign-in (only where NEXT_PUBLIC_STORE_LOCATION is set; the booth POS
// has no login). The middleware imports this file, so everything here must run
// on the Edge runtime — the Neon HTTP driver (lib/db.ts) does.
// The Google provider and the first sign-in approval check live in auth.ts.
export const STORE_ROLES = ["admin", "store_manager", "cashier"] as const;

export const hasStoreRole = (roles: string[] | null | undefined) =>
  (roles ?? []).some((r) => (STORE_ROLES as readonly string[]).includes(r));

// How often a signed-in person is checked against the staff list again. Someone
// switched off (or moved off every store role) in IMS -> Admin -> Users is signed
// out within this time, not at the end of the 14-hour session.
const RECHECK_SECONDS = 120;

type StaffRow = { name: string | null; role: string; roles: string[] | null; active: boolean };
async function staffRow(email: string): Promise<StaffRow | null> {
  const rows = (await sql`SELECT name, role, roles, active FROM ims_users WHERE email = ${email.toLowerCase()}`) as StaffRow[];
  return rows[0] ?? null;
}

export const authConfig = {
  pages: { signIn: "/login", error: "/login" },
  // One shift: staff sign in again each day, so a phone left at the counter
  // doesn't stay signed in for weeks.
  session: { strategy: "jwt" as const, maxAge: 14 * 60 * 60 },
  trustHost: true,
  callbacks: {
    // Runs on sign-in and whenever the session is read (middleware + server).
    // Google carries no role: role, roles and the staff name come from ims_users,
    // and are re-read every RECHECK_SECONDS. Returning null signs the person out.
    async jwt({ token, user }) {
      const t = token as any;
      const now = Math.floor(Date.now() / 1000);
      if (!token.email) return null;
      if (user || !t.chk || now - t.chk >= RECHECK_SECONDS) {
        const r = await staffRow(String(token.email));
        const roles = r ? (r.roles?.length ? r.roles : [r.role]) : [];
        if (!r || !r.active || !hasStoreRole(roles)) return null;
        t.role = r.role;
        t.roles = roles;
        if (r.name) token.name = r.name;
        t.chk = now;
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
