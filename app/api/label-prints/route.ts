import { NextRequest, NextResponse } from "next/server";
import { unstable_noStore as noStore } from "next/cache";
import { parsePrint, logPrint, restickError } from "@/lib/restick";
import { storeUser } from "@/lib/store-user";
import { STORE_LOCATION } from "@/lib/store-mode";

export const dynamic = "force-dynamic";

// POST /api/label-prints {print_id, restick_id?, style_code?, what, labels, by?, lines:[{sku,n,codes}], to_store}
// The label sheet records every print here; Admin → QR Re-stick (POS), QR Labels
// (IMS) and the store's Inventory show the log. With to_store the printed pieces
// also go into the store's stock — they move from the warehouse, the company total
// never changes, and a manager can undo it from the store's Inventory.
// Only logging a print needs no PIN. Moving stock does: the booth PIN on the booth app;
// on the store POS, being signed in (any staff — printing a sticker is the stock-in).
export async function POST(req: NextRequest) {
  noStore();
  const b = await req.json().catch(() => ({}));
  const p = parsePrint(b);
  if (typeof p === "string") return NextResponse.json({ error: "bad_input", message: p }, { status: 400 });
  const me = await storeUser(); // store POS: whoever is signed in printed it
  if (p.to_store && !me && (STORE_LOCATION || !process.env.ADMIN_PIN || b?.pin?.toString() !== process.env.ADMIN_PIN))
    return NextResponse.json({ error: "bad_pin", message: STORE_LOCATION ? "Signed out — sign in again." : "Booth PIN needed. Reload this page, enter the PIN, then answer again." }, { status: 401 });
  try {
    return NextResponse.json({ ok: true, ...(await logPrint(me ? { ...p, by: me.name } : p)) });
  } catch (err) {
    const e = restickError(err);
    return NextResponse.json(e, { status: e.status });
  }
}
