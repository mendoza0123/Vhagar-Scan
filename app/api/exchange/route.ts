import { NextRequest, NextResponse } from "next/server";
import { unstable_noStore as noStore } from "next/cache";
import { STORE_LOCATION } from "@/lib/store-mode";
import { storeUser } from "@/lib/store-user";
import { exchangeRules, findExchangeBills } from "@/lib/exchange";

export const dynamic = "force-dynamic";

// GET /api/exchange?q=<bill no | mobile | piece code> → this store's bills with what
// can still be exchanged, and the exchange rules. Store POS only, signed-in staff.
export async function GET(req: NextRequest) {
  noStore();
  if (!STORE_LOCATION) return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (!(await storeUser())) return NextResponse.json({ error: "unauthorized", message: "Signed out — sign in again." }, { status: 401 });
  const [rules, bills] = await Promise.all([exchangeRules(), findExchangeBills(req.nextUrl.searchParams.get("q") || "")]);
  return NextResponse.json({ rules, bills });
}
