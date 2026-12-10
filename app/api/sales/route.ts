import { NextRequest, NextResponse } from "next/server";
import { unstable_noStore as noStore } from "next/cache";
import { sql } from "@/lib/db";
import { billNo, dayFilter } from "@/lib/format";
import { normalizePhone } from "@/lib/phone";
import { OFFER_SET } from "@/lib/offers";
import { STORE_LOCATION, storeInfo } from "@/lib/store-mode";
import { storeUser } from "@/lib/store-user";

export const dynamic = "force-dynamic";

type IncomingItem = { sku: string; qty: number; price: number; src: string };
const SOURCES = ["rack", "carton", "display"];

// POST /api/sales — atomic checkout through process_sale().
// Body: { items:[{sku,qty,price}], discount?, customer?, soldBy?, note? }
export async function POST(req: NextRequest) {
  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "bad_json" }, { status: 400 });
  }

  // The phone works the offer discount out, so a phone still holding an older
  // sell screen would bill with that screen's offers (a booth phone stays open
  // for days). Make it reload first; its cart lives in localStorage, so a
  // reload loses nothing. Every older screen sends no offerSet at all.
  if (body?.offerSet !== OFFER_SET)
    return NextResponse.json(
      {
        error: "stale_offers",
        message: "The offers have changed. Tap Reload at the top (or close and reopen the app), then charge again — the scanned items are kept.",
      },
      { status: 409 });

  const rawItems: any[] = Array.isArray(body?.items) ? body.items : [];
  // The store sells flat (store selling price, no offers, gifts or discount) —
  // enforced here, whatever a screen sends.
  const discount = STORE_LOCATION ? 0 : Math.max(0, Number(body?.discount) || 0);
  let soldBy: string | null = body?.soldBy?.toString().trim() || null;
  // the store: whoever is signed in sold it (middleware already required a login)
  if (STORE_LOCATION) {
    const u = await storeUser();
    if (!u) return NextResponse.json({ error: "unauthorized", message: "Signed out — sign in again." }, { status: 401 });
    soldBy = u.name;
  }
  const note: string | null = body?.note?.toString().trim() || null;
  const customerName: string | null =
    body?.customer?.name?.toString().trim() || null;
  // Server-side guard, not just UI: a sale needs a name and a REAL mobile —
  // it's the customer's ID on the bill and where the bill gets WhatsApped.
  const customerPhone = normalizePhone(body?.customer?.phone?.toString());
  if (!customerName || customerName.length < 2)
    return NextResponse.json(
      { error: "name_required", message: "Enter the customer's name." }, { status: 400 });
  if (!customerPhone)
    return NextResponse.json(
      { error: "invalid_phone", message: "Enter a valid 10-digit mobile number." }, { status: 400 });
  const address: string | null = body?.customer?.address?.toString().trim() || null;
  const customerEmail: string | null = body?.customer?.email?.toString().trim() || null;
  const channel: string | null = STORE_LOCATION ? "Retail Store" : body?.channel?.toString().trim() || null;
  const freebie: string | null = STORE_LOCATION ? null : body?.freebie?.toString().trim() || null;
  const offer: string | null = STORE_LOCATION ? null : body?.offer?.toString().trim() || null;
  // Payment can be split ("cash + upi") — keep only known tokens, joined stably.
  const pmTokens = (body?.paymentMethod || "cash").toString().toLowerCase().split(/[^a-z]+/)
    .filter((t: string, i: number, a: string[]) => ["cash", "card", "upi", "other"].includes(t) && a.indexOf(t) === i);
  const paymentMethod = pmTokens.length ? pmTokens.join(" + ") : "cash";

  // ---- validate the cart ----
  const items: IncomingItem[] = [];
  for (const it of rawItems) {
    const sku = it?.sku?.toString().trim().toUpperCase();
    const qty = Math.trunc(Number(it?.qty));
    const price = Number(it?.price);
    if (!sku) return NextResponse.json({ error: "item_missing_sku" }, { status: 400 });
    if (!Number.isFinite(qty) || qty < 1)
      return NextResponse.json({ error: "bad_qty", sku }, { status: 400 });
    if (!Number.isFinite(price) || price < 0)
      return NextResponse.json({ error: "bad_price", sku }, { status: 400 });
    // where the piece came from (rack default) — process_sale ignores this
    // field; cartons_consume_src uses it to deduct the right index
    const src = SOURCES.includes(it?.src) ? it.src : "rack";
    items.push({ sku, qty, price, src });
  }
  if (items.length === 0)
    return NextResponse.json({ error: "empty_cart" }, { status: 400 });

  // Unique per-piece t-shirt stickers scanned onto this cart. Flat across lines
  // — mark_units_sold only moves units that are still 'in_stock', so a stale or
  // repeated code is a no-op rather than an error.
  const unitCodes = Array.from(new Set(rawItems.flatMap((it: any) =>
    Array.isArray(it?.units)
      ? it.units.map((u: any) => String(u).trim().toUpperCase()).filter(Boolean)
      : [])));

  // ---- defensive needs_price guard (the UI enforces this too) ----
  const skus = items.map((i) => i.sku);
  const meta = await sql`
    SELECT variant_sku, needs_price, qty_on_hand, price::float8 AS price
    FROM variants WHERE variant_sku = ANY(${skus}::text[])`;
  const metaBySku = new Map(meta.map((m: any) => [m.variant_sku, m]));

  // Store: every line is charged the store selling price (else the MRP), set here.
  if (STORE_LOCATION) {
    const info = await storeInfo(skus);
    for (const it of items) {
      const m: any = metaBySku.get(it.sku);
      if (!m) continue; // reported as unknown_sku just below
      const p = info.get(it.sku)?.price ?? (m.needs_price ? null : Number(m.price));
      if (p == null || p <= 0) return NextResponse.json({ error: "needs_price", sku: it.sku }, { status: 400 });
      it.price = p;
      m.needs_price = false;
    }
  }

  for (const it of items) {
    const m = metaBySku.get(it.sku);
    if (!m) return NextResponse.json({ error: "unknown_sku", sku: it.sku }, { status: 400 });
    if (m.needs_price && it.price <= 0)
      return NextResponse.json({ error: "needs_price", sku: it.sku }, { status: 400 });
  }

  // A rehearsal bill (TEST FABRIC only) is not business: it gets its own
  // VH-2026-TestNN series and is kept out of the Sales log + CSV, so staff can
  // practise mid-exhibition without polluting takings.
  const isTest = items.every((i) => i.sku.startsWith("VH-TEST"));

  // One-time key per bill from the counter: a double tap or a retry after the
  // signal drops gets the SAME bill back instead of a second one (v28).
  const checkoutId: string | null =
    typeof body?.checkoutId === "string" && /^[A-Za-z0-9-]{8,64}$/.test(body.checkoutId) ? body.checkoutId : null;

  // ---- atomic checkout ----
  try {
    const payload = JSON.stringify(items);
    // after the sale: bill number, box index, stickers, bill details (all best effort)
    const finish = async (id: number) => {
      // nextval, not a row count — two counters billing at once must never be
      // handed the same number. Keeps the real series gapless despite test bills.
      // The store has its own series (VRS-0001…), apart from the booth's VH-2026-…
      let bill_no: string;
      if (STORE_LOCATION && !isTest) {
        const [{ no }] = await sql`SELECT next_bill_no(${STORE_LOCATION}) AS no`;
        bill_no = no;
      } else {
        const [{ n }] = await sql`
          SELECT nextval(${isTest ? "sales_test_seq" : "sales_bill_seq"}::regclass)::int AS n`;
        bill_no = isTest
          ? `VH-2026-Test${String(n).padStart(2, "0")}`
          : `VH-2026-${String(n).padStart(4, "0")}`;
      }

      // Deduct the sold pieces from the index STAFF SAID they came from (rack /
      // carton / display). Best-effort: a failure here never blocks the sale;
      // qty_on_hand was already handled atomically above.
      // One statement, not two: on the HTTP driver a separate UPDATE could fail
      // after the deduct landed, and then a void could never give the piece back.
      // ponytail: a 'display' pick with nothing indexed in the Display box
      // deducts nothing. Left as-is — guessing a carton instead would make THAT
      // box wrong, and the index only ever under-claims, never oversells.
      try {
        // the box index (cartons / booth rack / display) is the warehouse's; the store has none
        if (!STORE_LOCATION) await sql`UPDATE sales SET loc_taken = cartons_consume_src(${payload}::jsonb) WHERE id = ${id}`;
      } catch {
        /* location index is a locator; the sale itself already succeeded */
      }

      // Retire the unique stickers that were scanned, so a tee's QR carries its
      // own history instead of only moving the style+size total.
      if (unitCodes.length) {
        try {
          await sql`SELECT mark_units_sold(${unitCodes}::text[], ${id})`;
        } catch {
          /* same: a locator, never a reason to lose the bill */
        }
      }

      // Stamp a human-friendly bill number + address (delivery_method) — best
      // effort; both are derivable/optional so a failure here never blocks the sale.
      try {
        await sql`UPDATE sales SET bill_no = ${bill_no}, delivery_method = ${address}, channel = ${channel}, freebie = ${freebie}, offer = ${offer}, customer_email = ${customerEmail}, is_test = ${isTest} WHERE id = ${id}`;
      } catch {
        /* ignore — bill_no is derivable from id at read time */
      }

      return NextResponse.json({ id, bill_no }, { status: 201 });
    };

    // until v28 is in the database the function doesn't exist (42883): bill the
    // old way — nothing was written by the failed call, so this is safe
    const r = checkoutId
      ? await sql`
        SELECT out_id, out_replay FROM process_sale_once(${checkoutId}, ${STORE_LOCATION ?? null}, ${payload}::jsonb, NULL,
          ${discount}, ${customerName}, ${customerPhone}, ${paymentMethod}, ${soldBy}, ${note})`
          .then((rows: any[]) => rows[0])
          .catch((e: any) => { if (e?.code === "42883") return null; throw e; })
      : null;
    if (r) {
      if (r.out_replay) {
        const [s] = await sql`SELECT bill_no, total::float8 AS total FROM sales WHERE id = ${r.out_id}`;
        return NextResponse.json({ id: Number(r.out_id), bill_no: s?.bill_no ?? null, total: s?.total ?? null, replay: true }, { status: 201 });
      }
      return await finish(Number(r.out_id));
    }
    // the store sells ITS stock (process_sale_at books the sale + stock + ledger there)
    const rows = STORE_LOCATION
      ? await sql`
      SELECT process_sale_at(${STORE_LOCATION}, ${payload}::jsonb, NULL, ${discount}, ${customerName},
                             ${customerPhone}, ${paymentMethod}, ${soldBy}, ${note}) AS id`
      : await sql`
      SELECT process_sale(
        ${payload}::jsonb,
        NULL,
        ${discount},
        ${customerName},
        ${customerPhone},
        ${paymentMethod},
        ${soldBy},
        ${note}
      ) AS id`;
    return await finish(Number(rows[0].id));
  } catch (err: any) {
    // 23514 = check_violation → qty_on_hand would go negative (oversell).
    const code = err?.code;
    const msg: string = err?.message || "";
    const isOversell = code === "23514" || /qty_on_hand|check constraint/i.test(msg);

    if (code === "55P03")
      return NextResponse.json(
        { error: "in_progress", message: "That bill is still going through — wait a moment, then press Charge again." },
        { status: 409 });

    if (isOversell) {
      // Return current stock for the cart so the client can show exactly
      // which lines are short, and keep the cart intact for a retry.
      // the store's own count when selling at the store
      const stock = STORE_LOCATION
        ? Array.from((await storeInfo(skus)).entries()).map(([variant_sku, i]) => ({ variant_sku, qty_on_hand: i.here }))
        : await sql`
        SELECT variant_sku, qty_on_hand
        FROM variants WHERE variant_sku = ANY(${skus}::text[])`;
      return NextResponse.json(
        {
          error: "oversell",
          message: "Not enough stock for one or more items — adjust the quantities and try again.",
          stock,
        },
        { status: 409 }
      );
    }

    console.error("checkout failed:", err);
    return NextResponse.json(
      { error: "checkout_failed", message: "Could not complete the sale. Please try again." },
      { status: 500 }
    );
  }
}

// GET /api/sales?date=today|yesterday|YYYY-MM-DD&q=lio — bills, newest first (India local day).
// A search (`q`) matches the bill no, customer, phone, staff, or any item
// name/SKU/size on the bill — and deliberately searches ALL bills, ignoring the
// today filter, since "was LIO LINEN 03 ever sold?" is the question being asked.
export async function GET(req: NextRequest) {
  noStore();
  const date = req.nextUrl.searchParams.get("date");
  const qRaw = req.nextUrl.searchParams.get("q")?.trim() || "";
  const q = qRaw.length >= 2 ? qRaw : null;
  const qLike = q ? `%${q}%` : null;
  const qSize = q ? q.toUpperCase() : null;

  if (q) {
    const rows = await sql`
      SELECT s.id, s.bill_no, s.subtotal::float8 AS subtotal,
             s.discount::float8 AS discount, s.total::float8 AS total,
             s.payment_method, s.customer_name, s.sold_by, s.status, s.created_at,
             (SELECT count(*)::int FROM sale_items si WHERE si.sale_id = s.id) AS item_count,
             (SELECT string_agg(DISTINCT si.name || ' ' || si.size, ', ')
                FROM sale_items si WHERE si.sale_id = s.id
                 AND (si.name ILIKE ${qLike} OR si.variant_sku ILIKE ${qLike} OR si.size = ${qSize})) AS matched
      FROM sales s
      WHERE NOT s.is_test AND s.status = 'completed'
          AND CASE WHEN ${STORE_LOCATION}::text IS NULL
                   THEN s.location NOT IN (SELECT code FROM locations WHERE kind = 'store')
                   ELSE s.location = ${STORE_LOCATION}::text END
        AND (s.bill_no ILIKE ${qLike} OR s.customer_name ILIKE ${qLike}
             OR s.customer_phone ILIKE ${qLike} OR s.sold_by ILIKE ${qLike}
             OR EXISTS (SELECT 1 FROM sale_items si WHERE si.sale_id = s.id
                         AND (si.name ILIKE ${qLike} OR si.variant_sku ILIKE ${qLike} OR si.size = ${qSize})))
      ORDER BY s.id DESC
      LIMIT 200`;
    const live = rows.filter((r: any) => r.status === "completed");
    const voided = rows.filter((r: any) => r.status === "void");
    return NextResponse.json({
      sales: rows,
      grandTotal: live.reduce((s: number, r: any) => s + Number(r.total), 0),
      count: live.length,
      voidCount: voided.length,
      voidValue: voided.reduce((s: number, r: any) => s + Number(r.total), 0),
      searched: q,
    });
  }

  // Voided bills are hidden from the POS log entirely (kept in IMS Void History
  // for the record). Test bills never appear here either.
  const day = dayFilter(date); // today / yesterday / a picked date; none = latest 200
  const rows = day
    ? await sql`
        SELECT s.id, s.bill_no, s.subtotal::float8 AS subtotal,
               s.discount::float8 AS discount, s.total::float8 AS total,
               s.payment_method, s.customer_name, s.sold_by, s.status, s.created_at,
               (SELECT count(*)::int FROM sale_items si WHERE si.sale_id = s.id) AS item_count
        FROM sales s
        WHERE (s.created_at AT TIME ZONE 'Asia/Kolkata')::date
              = COALESCE(${day.exact}::date, (now() AT TIME ZONE 'Asia/Kolkata')::date - ${day.back}::int)
          AND NOT s.is_test AND s.status = 'completed'
          AND CASE WHEN ${STORE_LOCATION}::text IS NULL
                   THEN s.location NOT IN (SELECT code FROM locations WHERE kind = 'store')
                   ELSE s.location = ${STORE_LOCATION}::text END
        ORDER BY s.id DESC`
    : await sql`
        SELECT s.id, s.bill_no, s.subtotal::float8 AS subtotal,
               s.discount::float8 AS discount, s.total::float8 AS total,
               s.payment_method, s.customer_name, s.sold_by, s.status, s.created_at,
               (SELECT count(*)::int FROM sale_items si WHERE si.sale_id = s.id) AS item_count
        FROM sales s
        WHERE NOT s.is_test AND s.status = 'completed'
          AND CASE WHEN ${STORE_LOCATION}::text IS NULL
                   THEN s.location NOT IN (SELECT code FROM locations WHERE kind = 'store')
                   ELSE s.location = ${STORE_LOCATION}::text END
        ORDER BY s.id DESC
        LIMIT 200`;

  const live = rows.filter((r: any) => r.status === "completed");
  const grandTotal = live.reduce((sum: number, r: any) => sum + Number(r.total), 0);
  const voided = rows.filter((r: any) => r.status === "void");
  return NextResponse.json({
    sales: rows,
    grandTotal,
    count: live.length,
    voidCount: voided.length,
    voidValue: voided.reduce((sum: number, r: any) => sum + Number(r.total), 0),
  });
}
