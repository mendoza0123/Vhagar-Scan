import type { NextAuthConfig } from "next-auth";
import { sql } from "@/lib/db";

// Store POS sign-in (only where NEXT_PUBLIC_STORE_LOCATION is set; the booth POS
// has no login). The middleware imports this file, so everything here must run
// on the Edge runtime — the Neon HTTP driver (lib/db.ts) and Web Crypto do.
// The providers and the first sign-in approval check live in auth.ts.
export const STORE_ROLES = ["admin", "store_manager", "cashier"] as const;

export const hasStoreRole = (roles: string[] | null | undefined) =>
  (roles ?? []).some((r) => (STORE_ROLES as readonly string[]).includes(r));

// How often a signed-in person is checked against the staff list again. Someone
// switched off (or moved off every store role) in IMS -> Admin -> Users — or whose
// password was reset, if they signed in with it — is signed out within this time,
// not at the end of the 14-hour session. (STAFF_RECHECK_SECONDS only for tests.)
const RECHECK_SECONDS = Math.min(600, Math.max(5, Number(process.env.STAFF_RECHECK_SECONDS) || 120));
// If the staff list can't be read, a session rides it out for at most this long
// after its last good check — then it is signed out.
const OUTAGE_GRACE_SECONDS = 10 * 60;

type StaffRow = { name: string | null; role: string; roles: string[] | null; active: boolean; password_hash: string | null };
async function staffRow(email: string): Promise<StaffRow | null> {
  const rows = (await sql`SELECT name, role, roles, active, password_hash FROM ims_users WHERE email = ${email.toLowerCase()}`) as StaffRow[];
  return rows[0] ?? null;
}

// A short fingerprint of the stored password hash: a password session remembers it,
// so setting a new password in IMS -> Admin -> Users ends the sessions of the old one.
export async function pwFingerprint(hash: string | null): Promise<string> {
  if (!hash) return "";
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(hash));
  return Array.from(new Uint8Array(d).slice(0, 8), (b) => b.toString(16).padStart(2, "0")).join("");
}

export const authConfig = {
  pages: { signIn: "/login", error: "/login" },
  // One shift: staff sign in again each day, so a phone left at the counter
  // doesn't stay signed in for weeks.
  session: { strategy: "jwt" as const, maxAge: 14 * 60 * 60 },
  trustHost: true,
  callbacks: {
    // Runs on sign-in and whenever the session is read (middleware + server).
    // Role, roles and the staff name come from ims_users and are re-read every
    // RECHECK_SECONDS. Returning null signs the person out.
    async jwt({ token, user, account }) {
      const t = token as any;
      const now = Math.floor(Date.now() / 1000);
      if (!token.email) return null;
      if (user || !t.chk || now - t.chk >= RECHECK_SECONDS) {
        let r: StaffRow | null;
        try {
          r = await staffRow(String(token.email));
        } catch {
          // a database blip mustn't sign the counter out mid-shift: keep the session
          // and try again next request — but only for OUTAGE_GRACE_SECONDS after the
          // last good check (a fresh sign-in always needs the staff list)
          if (user) throw new Error("staff list unavailable");
          if (!t.chk || now - t.chk > OUTAGE_GRACE_SECONDS) return null;
          return token;
        }
        const roles = r ? (r.roles?.length ? r.roles : [r.role]) : [];
        if (!r || !r.active || !hasStoreRole(roles)) return null;
        const fp = await pwFingerprint(r.password_hash);
        if (user) {
          t.via = account?.provider ?? "unknown";
          if (t.via === "credentials") t.pwv = fp;
        } else if (t.via === "credentials" && t.pwv !== fp) {
          return null; // the password was changed (or removed) since this sign-in
        }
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
