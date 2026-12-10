import NextAuth from "next-auth";
import Google from "next-auth/providers/google";
import { authConfig, hasStoreRole } from "./auth.config";
import { sql } from "@/lib/db";

// Store POS: Google sign-in, APPROVAL-GATED on the same staff list as the IMS
// (ims_users). A first sign-in registers the person as pending and is turned
// away; an admin approves them and gives a store role in IMS → Admin → Users.
// Store roles: store_manager, cashier (admins always get in).
// Env: AUTH_SECRET, AUTH_GOOGLE_ID, AUTH_GOOGLE_SECRET (optional ALLOWED_EMAIL_DOMAIN).
export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  providers: [Google],
  callbacks: {
    ...authConfig.callbacks,
    signIn: async ({ user, account }) => {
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
