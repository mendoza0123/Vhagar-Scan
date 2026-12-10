import { auth } from "@/auth";
import { STORE_LOCATION } from "@/lib/store-mode";

// Who is signed in to the store POS (null on the booth, or when signed out).
// The middleware already turned away anyone without an approved store role.
export type StoreUser = { name: string; email: string; role: string; roles: string[] };

export async function storeUser(): Promise<StoreUser | null> {
  if (!STORE_LOCATION) return null;
  // local screenshots only — `next dev` with STORE_DEV_USER (see middleware.ts)
  if (process.env.NODE_ENV === "development" && process.env.STORE_DEV_USER)
    return { name: process.env.STORE_DEV_USER, email: "dev@localhost", role: "store_manager", roles: ["store_manager"] };
  const s = await auth();
  const u = s?.user as (StoreUser & { email?: string | null }) | undefined;
  if (!u?.email) return null;
  return { name: u.name || u.email, email: u.email, role: u.role ?? "cashier", roles: u.roles ?? [] };
}

export const isManager = (u: StoreUser | null) =>
  !!u && (u.roles.includes("admin") || u.roles.includes("store_manager") || u.role === "admin" || u.role === "store_manager");
