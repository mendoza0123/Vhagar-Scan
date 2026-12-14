import { NextRequest, NextResponse } from "next/server";
import { sql } from "@/lib/db";
import { STORE_LOCATION } from "@/lib/store-mode";
import { storeUser, isManager } from "@/lib/store-user";
import { isUuid, restickError } from "@/lib/restick";

export const dynamic = "force-dynamic";

// Changing the store's stock by hand — store managers only.
//   POST {action:"add", id, lines:[{sku, qty}]}  warehouse → this store (numbered move, id = one-time key)
//   POST {action:"undo", id}                     put a move (a print, or an add) back in the warehouse
// Both are moves: the company total never changes.
export async function POST(req: NextRequest) {
  if (!STORE_LOCATION) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const me = await storeUser();
  if (!me) return NextResponse.json({ error: "unauthorized", message: "Signed out — sign in again." }, { status: 401 });
  if (!isManager(me)) return NextResponse.json({ error: "manager_only", message: "Only a store manager can change the stock." }, { status: 403 });
  const b = await req.json().catch(() => ({}));
  const id = String(b?.id ?? "");
  if (!isUuid(id)) return NextResponse.json({ error: "bad_id", message: "Reload the page and try again." }, { status: 400 });
  try {
    if (b?.action === "undo") {
      // only moves INTO this store, so another location's moves can't be touched from here
      const [t] = await sql`SELECT 1 AS ok FROM ims_transfers WHERE id = ${id}::uuid AND to_loc = ${STORE_LOCATION}`;
      if (!t) return NextResponse.json({ error: "not_found", message: "That move isn't one of this store's." }, { status: 404 });
      const [{ r }] = await sql`SELECT stock_transfer_void(${id}::uuid, ${me.name}) AS r`;
      return NextResponse.json({ ok: true, transfer_no: r.transfer_no, pcs: r.pcs });
    }
    if (b?.action === "add") {
      const lines = (Array.isArray(b?.lines) ? b.lines : []).map((l: any) => ({ sku: String(l?.sku ?? "").trim().toUpperCase(), qty: Math.trunc(Number(l?.qty)) }))
        .filter((l: any) => l.qty !== 0);
      if (!lines.length || lines.length > 50 || lines.some((l: any) => !l.sku || !(l.qty > 0 && l.qty < 1000)))
        return NextResponse.json({ error: "bad_lines", message: "Pick how many pieces to add." }, { status: 400 });
      const [{ r }] = await sql`
        SELECT stock_transfer(${id}::uuid, 'MAIN', ${STORE_LOCATION}, ${JSON.stringify(lines)}::jsonb, NULL, 'Added from the store''s Inventory', ${me.name}) AS r`;
      return NextResponse.json({ ok: true, transfer_no: r.transfer_no, pcs: r.pcs });
    }
    return NextResponse.json({ error: "bad_action" }, { status: 400 });
  } catch (err) {
    const e = restickError(err);
    return NextResponse.json(e, { status: e.status });
  }
}
