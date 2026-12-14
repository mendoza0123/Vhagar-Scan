import bcrypt from "bcryptjs";
import { sql } from "@/lib/db";

// Checking a staff email + password (ims_users.password_hash). Used by the sign-in
// page (auth.ts) and by a manager approving an exchange at a cashier's counter —
// both count against the same wrong-password brake.

// Per 15 minutes: 8 misses for an email FROM ONE ADDRESS locks that pair (even the
// right password is refused there); 30 misses from one address lock the address; 50
// for an email from anywhere lock the email. Keyed on the pair so a stranger elsewhere
// can't lock a cashier out of the counter with a few tries.
// Kept in memory per server instance (instances are reused, so it holds for most
// requests); a lockout table in the DB would hold across all of them.
const WINDOW_MS = 15 * 60_000;
const MAX_PAIR = 8, MAX_PER_IP = 30, MAX_PER_EMAIL = 50;
// (on globalThis: the sign-in route, the login page's server action and the billing
// API are separate bundles, and all must count against the same misses)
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
// for the logs: "r***@vhagar.co", not the full address
const masked = (email: string) => email.replace(/^(.)[^@]*/, "$1***");

// compared against when the email is unknown, so a wrong email takes as long as a wrong password
// (a hash of a random throwaway string — it matches nothing)
const DUMMY_HASH = "$2b$10$pbzPOVs4nEvjMHGO/YFzzuInxgtyPbk9lO6/IrgSYCD1tudy9KFlW";

export type StaffLogin = { email: string; name: string; roles: string[]; active: boolean };

// The person, "too_many" (braked), or null (wrong email or password). The caller
// still decides whether their role is enough.
export async function checkPassword(rawEmail: unknown, rawPassword: unknown, h?: Headers | null): Promise<StaffLogin | "too_many" | null> {
  const email = String(rawEmail ?? "").trim().toLowerCase();
  const password = String(rawPassword ?? "");
  if (!email || !password || password.length > 200) return null;
  // the client address as Vercel sets it (x-real-ip; Vercel overwrites these headers,
  // so a client can't choose its own). No address → no per-address limit, or
  // everyone would share one bucket.
  const ip = (h?.get("x-real-ip") || h?.get("x-forwarded-for")?.split(",")[0] || "").trim();
  const pair = "p:" + email + "|" + ip;
  if (tooMany(pair, MAX_PAIR) || tooMany("e:" + email, MAX_PER_EMAIL) || (ip && tooMany("i:" + ip, MAX_PER_IP))) {
    console.warn("[store-login] too many tries, refused for now:", masked(email));
    return "too_many";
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
  return { email: u.email, name: u.name ?? u.email, roles: u.roles?.length ? u.roles : [u.role], active: !!u.active };
}
