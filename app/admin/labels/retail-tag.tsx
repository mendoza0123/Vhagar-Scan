"use client";

// The RETAIL hang-tag — the statutory label that goes on a garment going to a
// shop, as opposed to the plain booth sticker (brand + name + size + QR).
//
// India's Legal Metrology (Packaged Commodities) Rules want six things on a
// pre-packed garment: the generic name, net quantity, month & year of
// manufacture, the MRP marked "incl. of all taxes", the manufacturer's name and
// address, and a consumer-care contact. Every one of those is a field below —
// none of them is decoration, so none of them should be dropped to win space —
// except the month of manufacture, left off on management's call (9 Dec 2026).

import { isTshirt } from "@/lib/product-type";
import { shortColour } from "@/lib/short-colour";
import { storePrice } from "@/lib/store-price";

export type TagRow = {
  variant_sku: string;
  style_code: string;
  name: string;
  color: string | null;
  size: string;
  price: number;
  category: string | null;
  pattern: string | null; // products.sub_category — t-shirt GSM / fit
};

// Fixed on the tag — the declared manufacturer and the consumer-care contact.
// These are legal text: change them here and they change on every tag at once.
export const MAKER = {
  name: "LD Cotton Mills",
  lines: ["AC Building, Raj Laxmi Complex", "2nd Floor"],
  email: "business@vhagar.co",
};

// The barcode carries the same thing as the QR: the piece's own code, so a 2D
// scanner fetches the exact piece whichever of the two it reads. A piece code is
// 16-22 characters — too long for 2-dot bars on a 45mm tag at 203 dpi — so the
// bars are drawn ONE printer dot per module (DOT_MM wide) and never stretched.
export const DOT_MM = 25.4 / 203;
export type Bar = { url: string; modules: number };

const money = (n: number) =>
  new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);

function Field({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex gap-[0.8mm] leading-[1.25]">
      <span className="w-[13mm] shrink-0 text-black/70">{k}</span>
      {/* one line, clipped: several products carry a whole sentence in `color`,
          and a wrapping value would push the maker block off the bottom edge */}
      <span className="line-clamp-1 min-w-0 flex-1 break-all font-semibold text-black">: {v}</span>
    </div>
  );
}

export function RetailTag({
  row,
  code,
  qrUrl,
  bar,
}: {
  row: TagRow;
  code: string; // what the QR and the barcode hold: the piece's own code once it has one, else the SKU
  qrUrl?: string;
  bar?: Bar;
}) {
  // PRODUCT is the generic name the rules ask for, derived from the category the
  // whole system already splits on — never hand-typed per style.
  const product = isTshirt(row.category) ? "T-shirt" : "Shirt";
  // the store sells at the price chart's price; the MRP (= the online price) stays as it is
  const store = storePrice(row.category, row.pattern);

  return (
    <div className="flex h-full w-full flex-col text-black">
      {/* brand + style code */}
      <div className="text-center">
        <p className="text-[9pt] font-extrabold uppercase leading-none tracking-[0.3em]">Vhagar</p>
        <p className="mt-[0.6mm] font-mono text-[6.5pt] font-bold leading-none tracking-wide">
          {row.style_code}
        </p>
      </div>

      <div className="my-[1mm] border-t border-black" />

      {/* the declared particulars */}
      <div className="space-y-[0.4mm] text-[5.6pt]">
        <Field k="PRODUCT" v={product} />
        {store?.kind && <Field k="Category" v={store.kind} />}
        <Field k="Size" v={row.size} />
        {shortColour(row.color) && <Field k="Colour" v={shortColour(row.color)} />}
        <Field k="Net Qty" v="1 N" />
      </div>

      {/* MRP, then the store's selling price — the number the customer pays, so it gets the big type */}
      <div className="mt-[1mm] border-y border-black py-[0.8mm] text-center">
        {store ? (
          <>
            <p className="text-[6.2pt] font-semibold leading-none">MRP ₹ {money(row.price)}</p>
            <p className="mt-[0.7mm] text-[8.5pt] font-extrabold leading-none">Selling Price ₹ {money(store.price)}</p>
          </>
        ) : (
          <p className="text-[8.5pt] font-extrabold leading-none">MRP ₹ {money(row.price)}</p>
        )}
        <p className="mt-[0.4mm] text-[4.6pt] leading-none text-black/70">(Incl. of all taxes)</p>
      </div>

      {/* barcode — the piece's code, one printer dot per module */}
      <div className="mt-[1.2mm] flex flex-col items-center">
        {bar ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={bar.url} alt={code} className="tag-img h-[13mm]"
               style={{ width: `${bar.modules * DOT_MM}mm`, imageRendering: "pixelated" }} />
        ) : (
          <div className="h-[13mm] w-[30mm] bg-slate-100" aria-hidden />
        )}
      </div>

      {/* QR — the code our own POS and IMS scan; unchanged from the booth sticker */}
      <div className="mt-[1.5mm] flex flex-col items-center">
        {qrUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={qrUrl} alt={code} className="tag-img h-[20mm] w-[20mm]" />
        ) : (
          <div className="h-[20mm] w-[20mm] bg-slate-100" aria-hidden />
        )}
        {/* the code belongs to the QR: it is exactly what the QR holds, and what
            anyone keys in by hand when a scan won't take — the piece's own code, so a
            hand-keyed sale still retires that piece */}
        <p className="mt-[0.4mm] font-mono text-[5.4pt] font-bold leading-none tracking-[0.06em]">
          {code}
        </p>
      </div>

      {/* manufacturer + consumer care — pushed to the foot of the tag */}
      <div className="mt-auto pt-[1mm] text-[4.8pt] leading-[1.3]">
        <div className="border-t border-black pt-[0.8mm]">
          <p className="font-bold uppercase">Mfd. &amp; Mktd. by {MAKER.name}</p>
          {MAKER.lines.map((l) => (
            <p key={l}>{l}</p>
          ))}
          <p className="mt-[0.5mm]">
            <span className="font-semibold">Customer care: </span>
            {MAKER.email}
          </p>
        </div>
      </div>
    </div>
  );
}
