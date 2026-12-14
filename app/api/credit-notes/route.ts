import { NextRequest, NextResponse } from "next/server";
import { unstable_noStore as noStore } from "next/cache";
import { STORE_LOCATION } from "@/lib/store-mode";
import { storeUser } from "@/lib/store-user";
import { creditNotes } from "@/lib/exchange";

export const dynamic = "force-dynamic";

// GET /api/credit-notes[?q=VCN-0001 | mobile | name] → this store's credit notes
export async function GET(req: NextRequest) {
  noStore();
  if (!STORE_LOCATION) return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (!(await storeUser())) return NextResponse.json({ error: "unauthorized", message: "Signed out — sign in again." }, { status: 401 });
  return NextResponse.json({ notes: await creditNotes(req.nextUrl.searchParams.get("q")) });
}
