import NextAuth from "next-auth";
import Google from "next-auth/providers/google";
import { authConfig, STORE_ROLES } from "./auth.config";
import { sql } from "@/lib/db";

// Store POS: Google sign-in, APPROVAL-GATED on the same staff list as the IMS
// (ims_users). A first sign-in registers the person as pending and is turned
// away; an admin approves them and gives a store role in IMS → Admin → Users.
// Store roles: store_manager, cashier (admins always get in).
// Env: AUTH_SECRET, AUTH_GOOGLE_ID, AUTH_GOOGLE_SECRET (optional ALLOWED_EMAIL_DOMAIN).
const hasStoreRole = (roles: string[] | null | undefined) =>
  (roles ?? []).some((r) => (STORE_ROLES as readonly string[]).includes(r));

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
    jwt: async ({ token, user }) => {
      // Google carries no role: read it (and the staff name) from ims_users once.
      if (user && token.email) {
        const rows = (await sql`SELECT name, role, roles FROM ims_users WHERE email = ${String(token.email).toLowerCase()}`) as any[];
        const r = rows[0];
        (token as any).role = r?.role ?? "cashier";
        (token as any).roles = r?.roles?.length ? r.roles : [(token as any).role];
        if (r?.name) token.name = r.name;
      }
      return token;
    },
  },
});
