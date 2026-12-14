import { NextRequest, NextResponse } from "next/server";
import { unstable_noStore as noStore } from "next/cache";
import { sql } from "@/lib/db";
import { billNo } from "@/lib/format";
import { normalizePhone } from "@/lib/phone";
import { STORE_LOCATION } from "@/lib/store-mode";
import { storeUser, isManager } from "@/lib/store-user";

export const dynamic = "force-dynamic";

// Store POS: a bill is reachable only if it was billed at THIS store (the booth's
// bills and other stores' stay out of reach). The booth POS sees what it always did.
const LOC = STORE_LOCATION ?? null;

// GET /api/sales/123 — one bill with its line items (for the bill view).
export async function GET(
  _req: NextRequest,
  { params }: { params: { id: string } }
) {
  noStore(); // live data — never serve a cached bill
  const id = Number(params.id);
  if (!Number.isInteger(id) || id < 1) {
    return NextResponse.json({ error: "bad_id" }, { status: 400 });
  }

  const saleRows = await sql`
    SELECT id, bill_no, subtotal::float8 AS subtotal, discount::float8 AS discount,
           total::float8 AS total, payment_method, customer_name, customer_phone,
           delivery_method, note, sold_by, status, created_at
    FROM sales WHERE id = ${id}
      AND CASE WHEN ${LOC}::text IS NULL THEN location NOT IN (SELECT code FROM locations WHERE kind = 'store')
               ELSE location = ${LOC}::text END`;

  if (saleRows.length === 0) {
    return NextResponse.json({ error: "not_found", id }, { status: 404 });
  }
  const sale = saleRows[0] as any;

  // image_url is joined live so a bill can be recognised visually when tallying
  const items = await sql`
    SELECT si.variant_sku, si.name, si.size, si.unit_price::float8 AS unit_price,
           si.qty, si.line_total::float8 AS line_total, p.image_url
    FROM sale_items si
    LEFT JOIN variants v ON v.variant_sku = si.variant_sku
    LEFT JOIN products p ON p.style_code = v.style_code
    WHERE si.sale_id = ${id} ORDER BY si.id`;

  return NextResponse.json({
    ...sale,
    bill_no: sale.bill_no ?? billNo(sale.id),
    items,
  });
}

// PATCH /api/sales/123 — { action:'void' } restocks + voids; otherwise edits
// the non-stock bill fields (name/phone/address/payment/note). Item/qty changes
// are done by voiding and re-selling — safer than mutating stock in place.
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const id = Number(params.id);
  if (!Number.isInteger(id) || id < 1) return NextResponse.json({ error: "bad_id" }, { status: 400 });
  const body = await req.json().catch(() => ({}));

  // Store POS: signed-in staff only, this store's bills only, and the name on
  // the record is the signed-in person's (never what the browser sends).
  let staff: Awaited<ReturnType<typeof storeUser>> = null;
  if (LOC) {
    staff = await storeUser();
    if (!staff) return NextResponse.json({ error: "unauthorized", message: "Signed out — sign in again." }, { status: 401 });
    const here = await sql`SELECT 1 FROM sales WHERE id = ${id} AND location = ${LOC}`;
    if (here.length === 0) return NextResponse.json({ error: "not_found", id }, { status: 404 });
  } else {
    // the booth app has no sign-in: a store's bill is changed on the store POS only
    const store = await sql`SELECT 1 FROM sales s JOIN locations l ON l.code = s.location WHERE s.id = ${id} AND l.kind = 'store'`;
    if (store.length) return NextResponse.json(
      { error: "store_bill", message: "This is a store bill. Edit or void it on storepos.vhagar.co." }, { status: 403 });
  }

  if (body?.action === "void") {
    if (LOC && !isManager(staff))
      return NextResponse.json(
        { error: "manager_only", message: "Only a store manager can void a bill." }, { status: 403 });
    try {
      const by = staff ? staff.name : body?.by?.toString().trim() || null;
      const [{ void_sale: ok }] = await sql`SELECT void_sale(${id}, ${by}) AS void_sale`;
      return NextResponse.json({ ok, status: "void" });
    } catch (e: any) {
      return NextResponse.json({ error: "void_failed", message: e?.message || "Could not void" }, { status: 400 });
    }
  }

  const name = body?.customer_name?.toString().trim() || null;
  // mobile is mandatory on every bill — reject an edit that would break it
  const phone = normalizePhone(body?.customer_phone?.toString());
  if (!phone)
    return NextResponse.json(
      { error: "invalid_phone", message: "Enter a valid 10-digit mobile number." }, { status: 400 });
  const email = body?.customer_email?.toString().trim() || null;
  const address = body?.address?.toString().trim() || null;
  const note = body?.note?.toString().trim() || null;
  // freebies can be granted after the sale (customer came back for the cap)
  const freebie = body?.freebie?.toString().trim() || null;
  // sold_by is correctable post-sale at the booth (wrong person picked at the
  // till). At the store it is the signed-in seller and stays as billed.
  const soldBy = LOC ? null : body?.sold_by?.toString().trim() || null;
  // payment can be split ("cash + upi") — keep known tokens only
  const pmTokens = (body?.payment_method || "").toString().toLowerCase().split(/[^a-z]+/)
    .filter((t: string, i: number, a: string[]) => ["cash", "card", "upi", "other"].includes(t) && a.indexOf(t) === i);
  const pm = pmTokens.length ? pmTokens.join(" + ") : null;

  await sql`UPDATE sales SET
      customer_name = ${name}, customer_phone = ${phone}, customer_email = ${email},
      delivery_method = ${address}, note = ${note},
      -- the store gives no gifts: a store bill's freebie stays empty
      freebie = CASE WHEN location IN (SELECT code FROM locations WHERE kind = 'store') THEN NULL ELSE ${freebie} END,
      sold_by = COALESCE(${soldBy}, sold_by),
      -- a bill with nothing to pay (an even exchange) stays that way
      payment_method = CASE WHEN payment_method = 'none' THEN payment_method ELSE COALESCE(${pm}, payment_method) END
    WHERE id = ${id} AND status = 'completed' AND (${LOC}::text IS NULL OR location = ${LOC}::text)`;
  return NextResponse.json({ ok: true });
}
