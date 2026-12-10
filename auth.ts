import NextAuth, { CredentialsSignin } from "next-auth";
import Google from "next-auth/providers/google";
import Credentials from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { authConfig, hasStoreRole } from "./auth.config";
import { sql } from "@/lib/db";

// Store POS sign-in, gated on the same staff list as the IMS (ims_users).
//  • Google: a first sign-in registers the person as pending and is turned away;
//    an admin approves them and gives a store role in IMS → Admin → Users.
//  • Email + password: for staff an admin created with a password in IMS →
//    Admin → Users (no Google account needed). Same checks: active + a store role.
// Store roles: store_manager, cashier (admins always get in).
// Env: AUTH_SECRET, AUTH_GOOGLE_ID, AUTH_GOOGLE_SECRET (optional ALLOWED_EMAIL_DOMAIN).

// Wrong-password brake, per 15 minutes: 8 misses for an email FROM ONE ADDRESS locks
// that pair (even the right password is refused there); 30 misses from one address
// lock the address; 50 for an email from anywhere lock the email. Keyed on the pair
// so a stranger elsewhere can't lock a cashier out of the counter with a few tries.
// Kept in memory per server instance (instances are reused, so it holds for most
// requests); a lockout table in the DB would hold across all of them.
const WINDOW_MS = 15 * 60_000;
const MAX_PAIR = 8, MAX_PER_IP = 30, MAX_PER_EMAIL = 50;
// (on globalThis: the sign-in route and the login page's server action are separate
// bundles, and both must count against the same misses)
const G = globalThis as unknown as { __storeLoginMisses?: Map<string, { n: number; first: number }> };
const misses = (G.__storeLoginMisses ??= new Map());
function tooMany(key: string, max: number) {
  const m = misses.get(key);
  if (!m) return false;
  if (Date.now() - m.first > WINDOW_MS) { misses.delete(key); return false; }
  return m.n >= max;
}
function miss(key: string) {
  const now = Date.now();
  const m = misses.get(key);
  if (!m || now - m.first > WINDOW_MS) misses.set(key, { n: 1, first: now });
  else m.n++;
  if (misses.size > 5000) misses.forEach((v, k) => { if (now - v.first > WINDOW_MS) misses.delete(k); });
}
class TooManyTries extends CredentialsSignin { code = "too_many"; }
// for the logs: "r***@vhagar.co", not the full address
const masked = (email: string) => email.replace(/^(.)[^@]*/, "$1***");

// compared against when the email is unknown, so a wrong email takes as long as a wrong password
// (a hash of a random throwaway string — it matches nothing)
const DUMMY_HASH = "$2b$10$pbzPOVs4nEvjMHGO/YFzzuInxgtyPbk9lO6/IrgSYCD1tudy9KFlW";

export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  providers: [
    Google,
    Credentials({
      credentials: { email: { label: "Email", type: "email" }, password: { label: "Password", type: "password" } },
      authorize: async (creds, request) => {
        const email = String(creds?.email ?? "").trim().toLowerCase();
        const password = String(creds?.password ?? "");
        if (!email || !password || password.length > 200) return null;
        // the client address as Vercel sets it (x-real-ip; Vercel overwrites these headers,
        // so a client can't choose its own). No address → no per-address limit, or
        // everyone would share one bucket.
        const h = request?.headers;
        const ip = (h?.get("x-real-ip") || h?.get("x-forwarded-for")?.split(",")[0] || "").trim();
        const pair = "p:" + email + "|" + ip;
        if (tooMany(pair, MAX_PAIR) || tooMany("e:" + email, MAX_PER_EMAIL) || (ip && tooMany("i:" + ip, MAX_PER_IP))) {
          console.warn("[store-login] too many tries, refused for now:", masked(email));
          throw new TooManyTries();
        }
        const rows = (await sql`SELECT email, name, role, roles, active, password_hash FROM ims_users WHERE email = ${email}`) as any[];
        const u = rows[0];
        const ok = await bcrypt.compare(password, u?.password_hash || DUMMY_HASH);
        if (!u || !u.password_hash || !ok) {
          miss(pair);
          miss("e:" + email);
          if (ip) miss("i:" + ip);
          console.warn("[store-login] wrong email or password:", masked(email));
          await new Promise((r) => setTimeout(r, 400)); // slow down guessing
          return null;
        }
        misses.delete(pair);
        if (!u.active || !hasStoreRole(u.roles?.length ? u.roles : [u.role])) return null;
        return { id: u.email, email: u.email, name: u.name ?? u.email };
      },
    }),
  ],
  callbacks: {
    ...authConfig.callbacks,
    signIn: async ({ user, account }) => {
      // the password was already checked (with active + store role) in authorize()
      if (account?.provider === "credentials") return true;
      if (account?.provider !== "google") return false;
      const email = user.email?.toLowerCase();
      if (!email) return "/login?error=no_email";
      const domain = process.env.ALLOWED_EMAIL_DOMAIN;
      if (domain && !email.endsWith("@" + domain)) return "/login?error=domain";

      const rows = (await sql`SELECT active, role, roles FROM ims_users WHERE email = ${email}`) as any[];
      if (rows.length === 0) {
        // register as a pending cashier; before the store-roles DB update the
        // role list doesn't know "cashier" yet, so fall back to a plain pending row
        try {
          await sql`INSERT INTO ims_users (email, name, role, roles, active)
                    VALUES (${email}, ${user.name ?? null}, 'cashier', ARRAY['cashier'], false)
                    ON CONFLICT (email) DO NOTHING`;
        } catch {
          await sql`INSERT INTO ims_users (email, name, role, active)
                    VALUES (${email}, ${user.name ?? null}, 'inventory', false)
                    ON CONFLICT (email) DO NOTHING`;
        }
        return "/login?error=pending";
      }
      const u = rows[0];
      if (!u.active) return "/login?error=pending";
      if (!hasStoreRole(u.roles?.length ? u.roles : [u.role])) return "/login?error=no_store";
      return true;
    },
    // jwt + session come from auth.config.ts (shared with the middleware): they
    // read role/name from ims_users and re-check the person every 2 minutes.
  },
});
