import NextAuth from "next-auth";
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

// compared against when the email is unknown, so a wrong email takes as long as a wrong password
// (a hash of a random throwaway string — it matches nothing)
const DUMMY_HASH = "$2b$10$pbzPOVs4nEvjMHGO/YFzzuInxgtyPbk9lO6/IrgSYCD1tudy9KFlW";

export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  providers: [
    Google,
    Credentials({
      credentials: { email: { label: "Email", type: "email" }, password: { label: "Password", type: "password" } },
      authorize: async (creds) => {
        const email = String(creds?.email ?? "").trim().toLowerCase();
        const password = String(creds?.password ?? "");
        if (!email || !password || password.length > 200) return null;
        const rows = (await sql`SELECT email, name, role, roles, active, password_hash FROM ims_users WHERE email = ${email}`) as any[];
        const u = rows[0];
        const ok = await bcrypt.compare(password, u?.password_hash || DUMMY_HASH);
        if (!u || !u.password_hash || !ok) {
          await new Promise((r) => setTimeout(r, 400)); // slow down guessing
          return null;
        }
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
