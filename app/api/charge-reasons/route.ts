import { NextResponse } from "next/server";
import { unstable_noStore as noStore } from "next/cache";
import { sql } from "@/lib/db";
import { STORE_LOCATION } from "@/lib/store-mode";
import { storeUser } from "@/lib/store-user";

export const dynamic = "force-dynamic";

// GET /api/charge-reasons → the reasons offered for an extra charge on a store bill line
// (store_charge_reasons, v36: the usual ones first, then every reason typed in at the counter).
export async function GET() {
  noStore();
  if (!STORE_LOCATION) return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (!(await storeUser())) return NextResponse.json({ error: "unauthorized", message: "Signed out — sign in again." }, { status: 401 });
  const rows = (await sql`SELECT name FROM store_charge_reasons ORDER BY sort, lower(name)`) as { name: string }[];
  return NextResponse.json({ reasons: rows.map((r) => r.name) });
}
