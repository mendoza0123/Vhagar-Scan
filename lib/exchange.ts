import { sql } from "@/lib/db";
import { STORE_LOCATION } from "@/lib/store-mode";

// Finding a store bill to exchange, and looking up credit notes. The rules (15 days,
// credit note 15 days, optional exchange hours) live on the store's row in `locations`;
// the database checks them again when the exchange is billed (store_checkout, v30).
// Blank exchange_from / exchange_to = exchanges any time of day (the store's rule since
// 26 Dec 2026, LD-586); store_checkout's hours check lets everything through on NULL.

export type ExchangeRules = { days: number; credit_days: number; from: string | null; to: string | null; open_now: boolean };
export type ExchangeLine = { item: number; sku: string; name: string; size: string; qty: number; left: number; price: number; image: string | null; scanned: string | null; to_order: boolean };
export type ExchangeBill = {
  id: number; bill_no: string; prev_bill_no: string | null; customer_name: string | null; customer_phone: string | null;
  customer_email: string | null; date: string; days_ago: number; too_old: boolean; lines: ExchangeLine[];
};
export type CreditNote = {
  note_no: string; customer_name: string | null; customer_phone: string | null; amount: number; balance: number;
  valid_until: string; issued: string; sale_id: number; bill_no: string; state: "open" | "used" | "expired" | "cancelled";
};

export async function exchangeRules(): Promise<ExchangeRules> {
  const [r] = (await sql`
    SELECT exchange_days AS days, credit_days, to_char(exchange_from, 'FMHH12 AM') AS from, to_char(exchange_to, 'FMHH12 AM') AS to,
           (exchange_from IS NULL OR exchange_to IS NULL OR
            ((now() AT TIME ZONE 'Asia/Kolkata')::time >= exchange_from AND (now() AT TIME ZONE 'Asia/Kolkata')::time < exchange_to)) AS open_now
    FROM locations WHERE code = ${STORE_LOCATION}`) as ExchangeRules[];
  return r;
}

// by bill number (also the old number of a bill moved over from the booth app),
// mobile, or a scanned piece code
export async function findExchangeBills(q: string): Promise<ExchangeBill[]> {
  const s = q.trim();
  if (s.length < 3) return [];
  const code = s.toUpperCase();
  const digits = s.replace(/\D/g, "").slice(-10);
  const like = `%${s.replace(/[\\%_]/g, "\\$&")}`;
  const bills = (await sql`
    SELECT s.id::int, s.bill_no, s.prev_bill_no, s.customer_name, s.customer_phone, s.customer_email,
           to_char(s.created_at AT TIME ZONE 'Asia/Kolkata', 'DD Mon YYYY') AS date,
           ((now() AT TIME ZONE 'Asia/Kolkata')::date - (s.created_at AT TIME ZONE 'Asia/Kolkata')::date)::int AS days_ago,
           (now() AT TIME ZONE 'Asia/Kolkata')::date - (s.created_at AT TIME ZONE 'Asia/Kolkata')::date > l.exchange_days AS too_old
    FROM sales s JOIN locations l ON l.code = s.location
    WHERE s.location = ${STORE_LOCATION} AND s.status = 'completed' AND NOT s.is_test
      AND (s.bill_no ILIKE ${like} OR s.prev_bill_no ILIKE ${like}
           OR (${digits.length === 10}::boolean AND s.customer_phone = ${digits})
           OR s.id = (SELECT sale_id FROM ims_units WHERE unit_code = ${code} AND status = 'sold'))
      AND EXISTS (SELECT 1 FROM sale_items i WHERE i.sale_id = s.id AND i.qty > 0)
    ORDER BY s.id DESC LIMIT 10`) as Omit<ExchangeBill, "lines">[];
  if (!bills.length) return [];
  // price = what was really paid for one piece (a bill discount is shared out, as store_checkout does),
  // without any extra charge — a service, not given back (v36). A piece stitched to order can't come back.
  const lines = (await sql`
    SELECT i.sale_id::int, i.id::int AS item, i.variant_sku AS sku, i.name, i.size, i.qty::int, returnable_qty(i.id)::int AS left,
           i.to_order, round((i.unit_price - i.extra) * (1 - COALESCE(s.discount / NULLIF((SELECT SUM(x.line_total) FROM sale_items x WHERE x.sale_id = s.id AND x.qty > 0), 0), 0)), 2)::float8 AS price,
           p.image_url AS image,
           (SELECT u.unit_code FROM ims_units u WHERE u.unit_code = ${code} AND u.sale_id = s.id AND u.variant_sku = i.variant_sku AND u.status = 'sold') AS scanned
    FROM sale_items i JOIN sales s ON s.id = i.sale_id
    LEFT JOIN variants v ON v.variant_sku = i.variant_sku LEFT JOIN products p ON p.style_code = v.style_code
    WHERE i.sale_id = ANY(${bills.map((b) => b.id)}::bigint[]) AND i.qty > 0
    ORDER BY i.id`) as (ExchangeLine & { sale_id: number })[];
  return bills.map((b) => ({ ...b, lines: lines.filter((l) => l.sale_id === b.id).map(({ sale_id: _, ...l }) => l) }));
}

// Credit notes of this store: newest first, or the ones matching a number / mobile.
export async function creditNotes(q: string | null): Promise<CreditNote[]> {
  const s = (q || "").trim();
  const digits = s.replace(/\D/g, "").slice(-10);
  return (await sql`
    SELECT c.note_no, c.customer_name, c.customer_phone, c.amount::float8 AS amount, c.balance::float8 AS balance,
           to_char(c.valid_until, 'DD Mon YYYY') AS valid_until, to_char(c.issued_at AT TIME ZONE 'Asia/Kolkata', 'DD Mon YYYY') AS issued,
           c.sale_id::int, s.bill_no,
           CASE WHEN c.voided_at IS NOT NULL THEN 'cancelled' WHEN c.balance <= 0 THEN 'used'
                WHEN c.valid_until < (now() AT TIME ZONE 'Asia/Kolkata')::date THEN 'expired' ELSE 'open' END AS state
    FROM store_credit_notes c JOIN sales s ON s.id = c.sale_id
    WHERE c.location = ${STORE_LOCATION}
      AND (${s === ""}::boolean OR c.note_no = upper(${s}) OR (${digits.length === 10}::boolean AND c.customer_phone = ${digits})
           OR c.customer_name ILIKE ${`%${s.replace(/[\\%_]/g, "\\$&")}%`})
    ORDER BY c.id DESC LIMIT 50`) as CreditNote[];
}
