import { NextRequest, NextResponse } from "next/server";
import { sql } from "@/lib/db";
import { normalizePhone } from "@/lib/phone";
import { STORE_LOCATION, storeInfo } from "@/lib/store-mode";
import { storeUser, isManager } from "@/lib/store-user";
import { checkPassword } from "@/lib/password-login";

// One store bill: a sale, an exchange, or both, with an optional credit note.
// Everything happens in one database step, store_checkout() (e:\vhagar-ims\db\
// ims-store-exchange-v30.sql): sale + returned pieces + credit note + stickers +
// bill number, all or nothing. The counter's checkoutId makes a retry safe — the
// same id gives the same bill back.
// The store sells flat: prices come from the store price list here, whatever the
// screen sends — no discount, offers or gifts.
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
  const items: { sku: string; qty: number; price: number; units: string[] }[] = [];
  for (const it of Array.isArray(body?.items) ? body.items : []) {
    const sku = it?.sku?.toString().trim().toUpperCase();
    const qty = Math.trunc(Number(it?.qty));
    if (!sku) return bad("item_missing_sku", "An item has no code — remove it and scan again.");
    if (!Number.isFinite(qty) || qty < 1) return bad("bad_qty", "Check the quantities.", 400, { sku });
    items.push({ sku, qty, price: 0, units: (Array.isArray(it?.units) ? it.units : []).map((u: any) => String(u).trim().toUpperCase()).filter(Boolean) });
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
      it.price = p;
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
