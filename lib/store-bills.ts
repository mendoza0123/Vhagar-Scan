import { sql } from "@/lib/db";
import { STORE_LOCATION } from "@/lib/store-mode";
import type { BillFilters, BillRow } from "@/lib/bill-filters";

export const SEARCH_CAP = 200;
export const DATE_CAP = 2000;

// This store's bills only — the booth's are never shown here. A search looks
// across all dates; otherwise the chosen days. Paid / sold-by / type are applied
// afterwards (filterBills) so the sold-by list can offer everyone in the period.
export async function listStoreBills(f: BillFilters): Promise<BillRow[]> {
  const search = f.q.length >= 2;
  const like = `%${f.q}%`;
  return (await sql`
    SELECT s.id::int AS id, s.bill_no, s.customer_name, s.customer_phone, s.sold_by, s.payment_method,
           s.total::float8 AS total, s.status, s.exchange_of IS NOT NULL AS exchange,
           to_char(s.created_at AT TIME ZONE 'Asia/Kolkata', 'FMHH12:MI am') AS at,
           to_char(s.created_at AT TIME ZONE 'Asia/Kolkata', 'Dy, FMDD Mon') AS day,
           (SELECT COALESCE(SUM(qty), 0)::int FROM sale_items si WHERE si.sale_id = s.id) AS pcs
    FROM sales s
    WHERE s.location = ${STORE_LOCATION} AND NOT s.is_test
      AND CASE WHEN ${search}::boolean THEN
            (s.bill_no ILIKE ${like} OR s.prev_bill_no ILIKE ${like} OR s.customer_name ILIKE ${like} OR s.customer_phone ILIKE ${like}
             OR EXISTS (SELECT 1 FROM sale_items si WHERE si.sale_id = s.id AND (si.name ILIKE ${like} OR si.variant_sku ILIKE ${like})))
          ELSE (s.created_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN ${f.from}::date AND ${f.to}::date END
    ORDER BY s.id DESC
    LIMIT ${search ? SEARCH_CAP : DATE_CAP}`) as BillRow[];
}
