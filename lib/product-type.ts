// Shirt / T-shirt / Bottoms is DERIVED from the free-text category:
//  - "any category containing T-SHIRT" (PRINTED / PLAIN / POLO T-SHIRT, "T SHIRT", "tshirt", …)
//    is a t-shirt — punctuation/spacing-insensitive;
//  - a category NAMING a bottom — the word Trousers, Bottoms, Joggers, Shorts, Pants, Chinos,
//    Jeans or Cargo — is a bottom (trousers arrived 26 Dec 2026);
//  - everything else is a shirt.
// (Kept in sync with the IMS copy — same rule both sides of the shared DB.)
export type ProductType = "shirt" | "tshirt" | "bottom";

export const isTshirt = (category?: string | null): boolean =>
  /tshirt/.test((category ?? "").toLowerCase().replace(/[^a-z]/g, ""));

const BOTTOM_WORD = /^(trousers?|bottoms?|joggers?|shorts|pants?|chinos?|jeans|cargos?)$/;
export const isBottom = (category?: string | null): boolean =>
  !isTshirt(category) && (category ?? "").toLowerCase().split(/[^a-z]+/).some((w) => BOTTOM_WORD.test(w));

export const productType = (category?: string | null): ProductType =>
  isTshirt(category) ? "tshirt" : isBottom(category) ? "bottom" : "shirt";

export const TYPE_LABEL: Record<ProductType, string> = { shirt: "Shirts", tshirt: "T-shirts", bottom: "Bottoms" };

export const matchesType = (filter: "all" | ProductType, category?: string | null): boolean =>
  filter === "all" || productType(category) === filter;
export const parseType = (v?: string | null): "all" | ProductType =>
  v === "shirt" || v === "tshirt" || v === "bottom" ? v : "all";
