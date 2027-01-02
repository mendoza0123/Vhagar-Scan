import { NextRequest, NextResponse } from "next/server";
import { sql } from "@/lib/db";
import { normalizePhone } from "@/lib/phone";
import { STORE_LOCATION, storeInfo } from "@/lib/store-mode";
import { storeUser, isManager } from "@/lib/store-user";
import { checkPassword } from "@/lib/password-login";
import { money } from "@/lib/format";

// One store bill: a sale, or an exchange (pieces back, pieces out), spending a credit note
// if the customer has one. No new credit notes are given: an exchange must come to the same or more.
// Everything happens in one database step, store_checkout() (e:\vhagar-ims\db\
// ims-store-exchange-v30.sql): sale + returned pieces + credit note + stickers +
// bill number, all or nothing. The counter's checkoutId makes a retry safe — the
// same id gives the same bill back.
// The store sells flat: prices come from the store price list here, whatever the
// screen sends — no discount, offers or gifts. The one thing the counter may add is an extra
// charge on a line (stitching, alteration…) with its reason, on top of the store price (v36, LD-686);
// and a line may be a piece stitched to order — billed now, no stock taken, handed over later.
const bad = (error: string, message: string, status = 400, extra: object = {}) =>
  NextResponse.json({ error, message, ...extra }, { status });

export async function storeCheckout(req: NextRequest, body: any) {
  const me = await storeUser();
  if (!me) return bad("unauthorized", "Signed out — sign in again.", 401);

  const name = body?.customer?.name?.toString().trim() || "";
  const phone = normalizePhone(body?.customer?.phone?.toString());
  if (name.length < 2) return bad("name_required", "Enter the customer's name.");
  if (!phone) return bad("invalid_phone", "Enter a valid 10-digit mobile number.");

  // ---- the new pieces ----
  const items: { sku: string; qty: number; price: number; units: string[]; extra: number; reason: string | null; to_order: boolean }[] = [];
  for (const it of Array.isArray(body?.items) ? body.items : []) {
    const sku = it?.sku?.toString().trim().toUpperCase();
    const qty = Math.trunc(Number(it?.qty));
    if (!sku) return bad("item_missing_sku", "An item has no code — remove it and scan again.");
    if (!Number.isFinite(qty) || qty < 1) return bad("bad_qty", "Check the quantities.", 400, { sku });
    // an extra charge per piece, with its reason (v36)
    const extra = it?.extra == null || it?.extra === "" ? 0 : Math.round(Number(it.extra) * 100) / 100;
    if (!Number.isFinite(extra) || extra < 0 || extra > 50000) return bad("bad_extra", "Check the extra charge — ₹0 to ₹50,000.", 400, { sku });
    const reason = extra > 0 ? String(it?.reason ?? "").trim().replace(/\s+/g, " ").slice(0, 40) : null;
    if (extra > 0 && (!reason || reason.length < 2)) return bad("extra_reason", "Pick or type a reason for the extra charge.", 400, { sku });
    const to_order = it?.to_order === true; // stitched to order: no stock, no sticker
    items.push({ sku, qty, price: 0, extra, reason, to_order,
                 units: (Array.isArray(it?.units) ? it.units : []).map((u: any) => String(u).trim().toUpperCase()).filter(Boolean) });
  }
  // ---- the pieces coming back ----
  const of = Math.trunc(Number(body?.exchange?.of)) || null;
  const returns: { item: number; qty: number; codes: string[] }[] = [];
  for (const r of Array.isArray(body?.exchange?.returns) ? body.exchange.returns : []) {
    const item = Math.trunc(Number(r?.item)), qty = Math.trunc(Number(r?.qty));
    if (!(item > 0) || !(qty > 0)) return bad("bad_return", "Pick the pieces that are coming back again.");
    returns.push({ item, qty, codes: (Array.isArray(r?.codes) ? r.codes : []).map((c: any) => String(c).trim().toUpperCase()).filter(Boolean) });
  }
  if (returns.length && !of) return bad("bad_return", "Pick the bill being exchanged again.");
  if (!items.length && !returns.length) return bad("empty_cart", "The bill is empty.");

  // ---- store prices, set here ----
  const skus = items.map((i) => i.sku);
  if (skus.length) {
    const meta = new Map(((await sql`SELECT variant_sku, needs_price, price::float8 AS price FROM variants WHERE variant_sku = ANY(${skus}::text[])`) as any[])
      .map((m) => [m.variant_sku, m]));
    const info = await storeInfo(skus);
    for (const it of items) {
      const m = meta.get(it.sku);
      if (!m) return bad("unknown_sku", `${it.sku} is not in the system.`, 400, { sku: it.sku });
      const p = info.get(it.sku)?.price ?? (m.needs_price ? null : Number(m.price));
      if (p == null || p <= 0) return bad("needs_price", `${it.sku} has no store price — ask the manager.`, 400, { sku: it.sku });
      it.price = Math.round((p + it.extra) * 100) / 100; // the store price, plus any extra charge
      // stitching to order is for a size that isn't there: a scanned sticker, or stock that covers the
      // line, means the piece exists — it is billed from stock (review of LD-686)
      if (it.to_order) {
        const s = info.get(it.sku);
        if (it.units.length) return bad("stitch_real_piece", `${it.sku}: a sticker was scanned, so the piece is here — bill it from stock, not stitched to order.`, 409, { sku: it.sku });
        if (s && s.here + s.main >= it.qty) return bad("stitch_in_stock", `${it.sku} is in stock (${s.here} in the store, ${s.main} in the warehouse) — bill it from stock, not stitched to order.`, 409, { sku: it.sku });
      }
    }
  }

  // ---- an exchange never leaves a balance: no credit notes, no refunds ----
  // The pieces coming back are valued as the database values them (what was paid, less a bill
  // discount, and never an extra charge — that was a service); the new pieces must come to the
  // same or more. The customer pays any extra.
  if (returns.length && of) {
    const rows = (await sql`
      SELECT si.id, (si.unit_price - si.extra)::float8 AS unit_price, COALESCE(s.discount, 0)::float8 AS discount,
             (SELECT COALESCE(SUM(line_total), 0) FROM sale_items WHERE sale_id = s.id AND qty > 0)::float8 AS gross
        FROM sale_items si JOIN sales s ON s.id = si.sale_id
       WHERE s.id = ${of} AND si.id = ANY(${returns.map((r) => r.item)}::bigint[]) AND si.qty > 0`) as any[];
    const line = new Map(rows.map((r) => [Number(r.id), r]));
    const qtyOf = new Map<number, number>();
    for (const r of returns) qtyOf.set(r.item, (qtyOf.get(r.item) ?? 0) + r.qty);
    let back = 0;
    for (const [item, q] of qtyOf) {
      const l = line.get(item);
      if (!l) continue; // not on that bill: store_checkout() says so
      back += Math.round(l.unit_price * (1 - (l.gross > 0 ? l.discount / l.gross : 0)) * 100) / 100 * q;
    }
    const taking = items.reduce((s, i) => s + i.price * i.qty, 0);
    if (taking < back - 0.01) {
      const more = Math.round((back - taking) * 100) / 100;
      return bad("exchange_short", `The pieces coming back are ${money(back)} and the new pieces ${money(taking)}. The store gives no credit note or refund — add pieces worth ${money(more)} more.`, 409, { back, taking, short: more });
    }
  }

  const pays = (body?.paymentMethod || "cash").toString().toLowerCase().split(/[^a-z]+/)
    .filter((t: string, i: number, a: string[]) => ["cash", "card", "upi", "other"].includes(t) && a.indexOf(t) === i);
  const request = typeof body?.checkoutId === "string" && /^[A-Za-z0-9-]{8,64}$/.test(body.checkoutId) ? body.checkoutId : crypto.randomUUID();

  // ---- a credit note belongs to the mobile number it was given to (its number runs in sequence, so it proves nothing) ----
  const note = body?.creditNote?.toString().trim().toUpperCase() || null;
  if (note) {
    const [c] = await sql`SELECT customer_phone FROM store_credit_notes WHERE note_no = ${note} AND location = ${STORE_LOCATION}`;
    if (c && c.customer_phone !== phone) return bad("credit", `${note} was given to another mobile number. Make the bill on that number to use it.`, 409);
  }

  // ---- a manager allowing an exchange outside the exchange hours ----
  let approved: string | null = null;
  if (returns.length && body?.approve === true) {
    if (!isManager(me)) return bad("manager_only", "Only a store manager can approve this.", 403);
    approved = me.name;
  } else if (returns.length && body?.approval) {
    const m = await checkPassword(body.approval.email, body.approval.password, req.headers);
    if (m === "too_many") return bad("too_many", "Too many wrong passwords — wait 15 minutes, or the manager can sign in and approve it.", 429);
    if (!m || !m.active) return bad("bad_login", "Wrong email or password.", 403);
    if (!m.roles.some((r) => r === "store_manager" || r === "admin")) return bad("manager_only", `${m.name} is not a store manager.`, 403);
    approved = m.name;
  }

  try {
    const [{ r }] = await sql`
      SELECT store_checkout(${request}, ${STORE_LOCATION}, ${JSON.stringify(items)}::jsonb, ${of}, ${JSON.stringify(returns)}::jsonb,
               ${note}, ${name}, ${phone}, ${body?.customer?.email?.toString().trim() || null},
               ${body?.customer?.address?.toString().trim() || null}, ${pays.join(" + ") || "cash"}, ${me.name},
               ${body?.note?.toString().trim() || null}, ${approved}) AS r`;
    return NextResponse.json({ ...r, id: Number(r.id), total: Number(r.total), credit_used: Number(r.credit_used) }, { status: 201 });
  } catch (err: any) {
    const msg = String(err?.message || "");
    const say = (p: string) => msg.slice(msg.indexOf(p) + p.length).trim();
    if (msg.includes("exchange_window:")) return bad("exchange_window", say("exchange_window:"), 403);
    if (msg.includes("exchange:")) return bad("exchange", cap(say("exchange:")), 409);
    if (msg.includes("extra:")) return bad("extra", cap(say("extra:")), 409);
    if (msg.includes("credit:")) return bad("credit", cap(say("credit:")), 409);
    if (err?.code === "23514" || /Not enough|qty_on_hand/i.test(msg)) {
      const stock = skus.length ? Array.from((await storeInfo(skus)).entries()).map(([variant_sku, i]) => ({ variant_sku, qty_on_hand: i.here })) : [];
      return bad("oversell", "Not enough stock for one or more items — adjust the quantities and try again.", 409, { stock });
    }
    console.error("store checkout failed:", err);
    return bad("checkout_failed", "Could not complete the sale. Please try again.", 500);
  }
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
