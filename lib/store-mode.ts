import { sql } from "@/lib/db";
import { storePrice } from "@/lib/store-price";

// The store POS (storepos.linkdprints.com) is THIS app with one setting:
//   NEXT_PUBLIC_STORE_LOCATION=STORE-01A
// It then sells that location's stock, at the store selling price (lib/store-price.ts),
// flat — no offers, no gifts, no discount — and prints the store bill. Unset = the booth.
export const STORE_LOCATION = process.env.NEXT_PUBLIC_STORE_LOCATION?.trim().toUpperCase() || null;

type Row = { variant_sku: string; price: number; needs_price: boolean; qty_on_hand: number };

// Booth: rows unchanged. Store: price = the store selling price (when the chart has
// one; else the MRP), and qty_on_hand = what THIS store holds, not the company total.
export async function forStore<T extends Row>(rows: T[]): Promise<T[]> {
  if (!STORE_LOCATION || rows.length === 0) return rows;
  const info = await storeInfo(rows.map((r) => r.variant_sku));
  return rows.map((r) => {
    const i = info.get(r.variant_sku);
    if (!i) return r;
    return { ...r, qty_on_hand: i.here, ...(i.price != null ? { price: i.price, needs_price: false } : {}) };
  });
}

// sku → { store price (null = not on the chart), pieces at this store }
export async function storeInfo(skus: string[]) {
  const rows = (await sql`
    SELECT v.variant_sku, p.category, p.sub_category, COALESCE(s.qty, 0)::int AS here
    FROM variants v
    JOIN products p ON p.style_code = v.style_code
    LEFT JOIN stock_levels s ON s.variant_sku = v.variant_sku AND s.location = ${STORE_LOCATION}
    WHERE v.variant_sku = ANY(${skus}::text[])`) as { variant_sku: string; category: string | null; sub_category: string | null; here: number }[];
  return new Map(rows.map((r) => [r.variant_sku, { price: storePrice(r.category, r.sub_category)?.price ?? null, here: r.here }]));
}
