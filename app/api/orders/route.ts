import { NextRequest, NextResponse } from "next/server";
import { unstable_noStore as noStore } from "next/cache";
import { sql } from "@/lib/db";
import { STORE_LOCATION } from "@/lib/store-mode";
import { storeUser } from "@/lib/store-user";

export const dynamic = "force-dynamic";

export type OpenOrder = {
  item: number; sale_id: number; bill_no: string | null; customer_name: string | null; customer_phone: string | null;
  name: string; size: string; qty: number; extra: number; extra_reason: string | null; billed: string; days: number;
};

// Pieces stitched to order at this store (v36, LD-686): billed and paid, no stock taken, handed over later.
// GET  /api/orders            → the ones not handed over yet, oldest first
// POST /api/orders {item}     → mark one handed over (any signed-in store staff)
export async function GET() {
  noStore();
  if (!STORE_LOCATION) return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (!(await storeUser())) return NextResponse.json({ error: "unauthorized", message: "Signed out — sign in again." }, { status: 401 });
  const orders = (await sql`
    SELECT si.id::int AS item, s.id::int AS sale_id, s.bill_no, s.customer_name, s.customer_phone, si.name, si.size, si.qty::int,
           si.extra::float8 AS extra, si.extra_reason,
           to_char(s.created_at AT TIME ZONE 'Asia/Kolkata', 'DD Mon') AS billed,
           ((now() AT TIME ZONE 'Asia/Kolkata')::date - (s.created_at AT TIME ZONE 'Asia/Kolkata')::date)::int AS days
    FROM sale_items si JOIN sales s ON s.id = si.sale_id
    WHERE si.to_order AND si.handed_over_at IS NULL AND s.location = ${STORE_LOCATION} AND s.status = 'completed' AND NOT s.is_test
    ORDER BY s.created_at, si.id`) as OpenOrder[];
  return NextResponse.json({ orders });
}

export async function POST(req: NextRequest) {
  noStore();
  if (!STORE_LOCATION) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const me = await storeUser();
  if (!me) return NextResponse.json({ error: "unauthorized", message: "Signed out — sign in again." }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const item = Math.trunc(Number(body?.item));
  if (!(item > 0)) return NextResponse.json({ error: "bad_item", message: "Pick the piece again." }, { status: 400 });
  const rows = (await sql`
    UPDATE sale_items si SET handed_over_at = now(), handed_over_by = ${me.name}
      FROM sales s
     WHERE si.id = ${item} AND s.id = si.sale_id AND s.location = ${STORE_LOCATION} AND s.status = 'completed'
       AND si.to_order AND si.handed_over_at IS NULL
    RETURNING si.id`) as any[];
  if (!rows.length) return NextResponse.json({ error: "gone", message: "Already handed over, or the bill was voided." }, { status: 409 });
  return NextResponse.json({ ok: true });
}
