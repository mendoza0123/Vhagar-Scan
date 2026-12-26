// Vhagar Retail Store selling price (price chart of 9 Dec 2026).
// The IMS price stays the MRP — it is also the online price. The store sells at the
// chart's "50% Off" column, which goes by category, not by each product's own MRP.
// ponytail: the chart lives in code; move it to a table if prices start changing often.

import { isBottom, isTshirt } from "@/lib/product-type";

// chart row → selling price. `mrp` is the chart's "Original Price", kept for reference.
const CHART = {
  tee180: { kind: "180 GSM", mrp: 799, price: 400 },
  digital: { kind: "Digital Print", mrp: 999, price: 500 },
  tee280: { kind: "280 GSM", mrp: 1199, price: 600 },
  plain: { kind: "", mrp: 1299, price: 650 }, // Plain / Checks / Stripe — kind = the product's own category
  flatKnit: { kind: "Flat Knit", mrp: 1499, price: 750 },
  embroidery: { kind: "Embroidery", mrp: 1879, price: 940 },
  // 26 Dec 2026: trousers sell at ₹949 in the store (not a 50%-off row — the user's price)
  trousers: { kind: "Trousers", mrp: 949, price: 949 },
} as const;

// What the tag prints as Category, and the store selling price. null = not on the chart.
export function storePrice(category: string | null, pattern: string | null): { kind: string; price: number } | null {
  const c = (category ?? "").trim().toLowerCase();
  const p = (pattern ?? "").toLowerCase();
  if (isTshirt(category)) {
    // patterns: "180 GSM - Regular Fit T-shirt", "Boxy Fit T-shirt", "Flat Knit", "SLIM FIT FLATKNITS", "REGULAR SLIM FIT"
    if (p.includes("180")) return CHART.tee180;
    if (p.includes("boxy")) return CHART.tee280;
    if (p.includes("flat") || p.includes("slim")) return CHART.flatKnit;
    return null;
  }
  if (c === "plain" || c === "checks" || c === "stripe") return { kind: category!.trim(), price: CHART.plain.price };
  if (c.startsWith("digital")) return CHART.digital;
  if (c.startsWith("embroider")) return CHART.embroidery;
  if (/\btrousers?\b/.test(c)) return CHART.trousers;
  return null; // not on the chart (other bottoms too, for now): the store sells at the MRP
}

// What the Retail tag prints as PRODUCT — the generic name, from the category.
export function productName(category: string | null): string {
  if (isTshirt(category)) return "T-shirt";
  if (isBottom(category)) return /\btrousers?\b/i.test(category ?? "") ? "Trousers" : (category ?? "").trim();
  return "Shirt";
}
