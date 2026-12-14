import { sql } from "@/lib/db";
import { STORE_LOCATION } from "@/lib/store-mode";
import { storePrice } from "@/lib/store-price";
import { matchesType, type ProductType } from "@/lib/product-type";

// The store's Inventory screens: what STORE-01A holds, straight from stock_levels.
// Stock gets here by itself when stickers are printed (label_print_log, v29) or when a
// manager adds warehouse pieces; it leaves with a sale.

const SIZE_ORDER = ["XS", "S", "M", "L", "XL", "XXL", "2XL", "3XL", "4XL", "5XL"];

export type InvStyle = {
  style_code: string; name: string; color: string | null; category: string | null; image: string | null;
  price: number; pcs: number; sizes: { size: string; qty: number }[];
};

export async function inventoryTotals() {
  const [k] = (await sql`
    SELECT
      (SELECT COALESCE(SUM(l.qty), 0)::int FROM ims_transfers t JOIN ims_transfer_lines l ON l.transfer_id = t.id
        WHERE t.to_loc = ${STORE_LOCATION} AND t.voided_at IS NULL
          AND (t.created_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date) AS added_today,
      (SELECT COALESCE(SUM(i.qty), 0)::int FROM sales s JOIN sale_items i ON i.sale_id = s.id
        WHERE s.location = ${STORE_LOCATION} AND s.status = 'completed' AND NOT s.is_test
          AND (s.created_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date) AS sold_today,
      (SELECT COALESCE(SUM(i.qty), 0)::int FROM sales s JOIN sale_items i ON i.sale_id = s.id
        WHERE s.location = ${STORE_LOCATION} AND s.status = 'completed' AND NOT s.is_test) AS sold_ever`) as { added_today: number; sold_today: number; sold_ever: number }[];
  return k;
}

// Every product the store holds or ever held, with its sizes.
export async function inventoryStyles(): Promise<InvStyle[]> {
  const rows = (await sql`
    SELECT v.style_code, p.name, p.color, p.category, p.sub_category, p.image_url AS image, MAX(v.price)::float8 AS mrp,
           SUM(s.qty)::int AS pcs,
           jsonb_agg(jsonb_build_object('size', v.size, 'qty', s.qty)
             ORDER BY COALESCE(array_position(${SIZE_ORDER}::text[], upper(v.size)), 99), v.size) AS sizes
    FROM stock_levels s JOIN variants v ON v.variant_sku = s.variant_sku JOIN products p ON p.style_code = v.style_code
    WHERE s.location = ${STORE_LOCATION}
    GROUP BY 1, 2, 3, 4, 5, 6
    ORDER BY p.name, v.style_code`) as any[];
  return rows.map(({ mrp, sub_category, ...r }) => ({ ...r, price: storePrice(r.category, sub_category)?.price ?? mrp ?? 0 }));
}

// Counted (re-stuck) but its stickers were never printed as a store piece: these sit
// in the warehouse and are the usual reason a shelf piece is "not in stock".
export async function notInStore() {
  return (await sql`
    SELECT v.style_code, p.name, p.image_url AS image, SUM(s.qty)::int AS pcs,
           string_agg(v.size || ' ' || s.qty, ' · ' ORDER BY COALESCE(array_position(${SIZE_ORDER}::text[], upper(v.size)), 99)) AS sizes
    FROM stock_levels s JOIN variants v ON v.variant_sku = s.variant_sku JOIN products p ON p.style_code = v.style_code
    WHERE s.location = 'MAIN' AND s.qty > 0 AND v.style_code NOT LIKE 'VH-TEST%'
      AND EXISTS (SELECT 1 FROM ims_restick_lines l JOIN ims_restick r ON r.id = l.restick_id WHERE l.variant_sku = v.variant_sku AND r.voided_at IS NULL)
    GROUP BY 1, 2, 3 ORDER BY 2, 1`) as { style_code: string; name: string; image: string | null; pcs: number; sizes: string }[];
}

// A scanned tag (piece code or size QR) or a product code → its product
export async function resolveCode(q: string) {
  const c = q.trim().toUpperCase();
  if (!c || c.includes(" ")) return null;
  const [r] = (await sql`
    SELECT v.style_code FROM variants v WHERE v.variant_sku = variant_of(${c})
    UNION ALL SELECT p.style_code FROM products p WHERE p.style_code = ${c} LIMIT 1`) as { style_code: string }[];
  return r?.style_code ?? null;
}

export type DetailSize = { sku: string; size: string; here: number; warehouse: number; codes: string[] };
export async function styleDetail(style: string) {
  const s = style.trim().toUpperCase();
  const [p] = (await sql`
    SELECT p.style_code, p.name, p.color, p.category, p.sub_category, p.image_url AS image,
           (SELECT MAX(price) FROM variants v WHERE v.style_code = p.style_code)::float8 AS mrp
    FROM products p WHERE p.style_code = ${s}`) as any[];
  if (!p) return null;
  const [sizes, moves] = await Promise.all([
    sql`
      SELECT v.variant_sku AS sku, v.size,
             COALESCE((SELECT qty FROM stock_levels WHERE location = ${STORE_LOCATION} AND variant_sku = v.variant_sku), 0)::int AS here,
             COALESCE((SELECT qty FROM stock_levels WHERE location = 'MAIN' AND variant_sku = v.variant_sku), 0)::int AS warehouse,
             COALESCE((SELECT array_agg(unit_code ORDER BY unit_code) FROM ims_units u
                        WHERE u.variant_sku = v.variant_sku AND u.status = 'in_stock' AND u.location = ${STORE_LOCATION}), '{}') AS codes
      FROM variants v WHERE v.style_code = ${s}
      ORDER BY COALESCE(array_position(${SIZE_ORDER}::text[], upper(v.size)), 99), v.size`,
    sql`
      SELECT m.id::int, to_char(m.created_at AT TIME ZONE 'Asia/Kolkata', 'DD Mon, HH24:MI') AS at, v.size, m.delta, m.reason, m.note, m.created_by,
             m.sale_id::int, b.bill_no
      FROM stock_movements m JOIN variants v ON v.variant_sku = m.variant_sku LEFT JOIN sales b ON b.id = m.sale_id
      WHERE v.style_code = ${s} AND m.location = ${STORE_LOCATION}
      ORDER BY m.id DESC LIMIT 60`,
  ]);
  const { sub_category, mrp, ...head } = p;
  return {
    ...head, mrp: mrp ?? 0, price: storePrice(p.category, sub_category)?.price ?? mrp ?? 0,
    sizes: sizes as DetailSize[],
    moves: moves as { id: number; at: string; size: string; delta: number; reason: string; note: string | null; created_by: string | null; sale_id: number | null; bill_no: string | null }[],
  } as {
    style_code: string; name: string; color: string | null; category: string | null; image: string | null; mrp: number; price: number;
    sizes: DetailSize[]; moves: { id: number; at: string; size: string; delta: number; reason: string; note: string | null; created_by: string | null; sale_id: number | null; bill_no: string | null }[];
  };
}

// Where one scanned piece is now
export async function pieceStatus(code: string) {
  const [u] = (await sql`
    SELECT u.unit_code, u.status, u.location, v.size, lo.name AS loc_name, s.id::int AS sale_id, s.bill_no, s.location AS sale_loc
    FROM ims_units u JOIN variants v ON v.variant_sku = u.variant_sku
    LEFT JOIN locations lo ON lo.code = u.location LEFT JOIN sales s ON s.id = u.sale_id
    WHERE u.unit_code = ${code.trim().toUpperCase()}`) as any[];
  return u as { unit_code: string; status: string; location: string; size: string; loc_name: string; sale_id: number | null; bill_no: string | null; sale_loc: string | null } | undefined;
}

export const filterStyles = (all: InvStyle[], o: { q: string; type: "all" | ProductType; out: boolean }) => {
  const words = o.q.toLowerCase().split(/\s+/).filter(Boolean);
  return all.filter((s) => {
    if (o.out ? s.pcs > 0 : s.pcs === 0) return false;
    if (!matchesType(o.type, s.category)) return false;
    const hay = `${s.name} ${s.style_code} ${s.color ?? ""} ${s.category ?? ""}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
};
