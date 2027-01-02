import { notFound } from "next/navigation";
import { unstable_noStore as noStore } from "next/cache";
import { sql } from "@/lib/db";
import { money, signed, billNo as deriveBillNo, billDateTime } from "@/lib/format";
import { STORE_LOCATION } from "@/lib/store-mode";
import ReceiptActions from "./ReceiptActions";
import { lineNote } from "../bill";

export const dynamic = "force-dynamic";

// 3-inch thermal receipt for the store counter (80 mm roll, ~72 mm printable).
// Black only, no photos, big total. Store POS only; this store's bills only.
// ?print=1 opens the print dialog straight away (the Counter's "Print receipt").

type Item = { name: string; size: string; hsn: string | null; qty: number; unit_price: number; line_total: number;
               extra: number; extra_reason: string | null; to_order: boolean; handed_over: string | null };

const payLabel = (pm: string | null, creditUsed: number) =>
  pm === "none" ? (creditUsed > 0 ? "Credit note" : "Exchange") : (pm || "cash").split(/[^a-z]+/i).filter(Boolean)
    .map((t) => ({ cash: "Cash", card: "Card", upi: "UPI", other: "Other" } as Record<string, string>)[t.toLowerCase()] ?? t)
    .join(" + ");

export default async function ReceiptPage({ params, searchParams }: {
  params: { id: string }; searchParams: { print?: string };
}) {
  noStore();
  const loc = STORE_LOCATION;
  const id = Number(params.id);
  if (!loc || !Number.isInteger(id) || id < 1) notFound();

  const rows = (await sql`
    SELECT s.id, s.bill_no, s.subtotal::float8 AS subtotal, s.discount::float8 AS discount, s.total::float8 AS total,
           s.payment_method, s.customer_name, s.customer_phone, s.sold_by, s.status, s.created_at,
           l.address, l.bill_hours, l.bill_terms,
           s.credit_used::float8 AS credit_used, s.credit_issued::float8 AS credit_issued,
           (SELECT o.bill_no FROM sales o WHERE o.id = s.exchange_of) AS exchange_no,
           (SELECT c.note_no FROM store_credit_uses u JOIN store_credit_notes c ON c.id = u.credit_id WHERE u.sale_id = s.id LIMIT 1) AS used_no,
           (SELECT c.note_no FROM store_credit_notes c WHERE c.sale_id = s.id LIMIT 1) AS given_no,
           (SELECT to_char(c.valid_until, 'DD Mon YYYY') FROM store_credit_notes c WHERE c.sale_id = s.id LIMIT 1) AS given_till
    FROM sales s JOIN locations l ON l.code = s.location
    WHERE s.id = ${id} AND s.location = ${loc}`) as any[];
  const sale = rows[0];
  if (!sale) notFound();
  const items = (await sql`
    SELECT name, size, hsn, qty, unit_price::float8 AS unit_price, line_total::float8 AS line_total,
           extra::float8 AS extra, extra_reason, to_order, to_char(handed_over_at AT TIME ZONE 'Asia/Kolkata', 'DD Mon YYYY') AS handed_over
    FROM sale_items WHERE sale_id = ${id} ORDER BY id`) as Item[];

  const no = sale.bill_no ?? deriveBillNo(sale.id);
  const pieces = items.reduce((n, l) => n + Math.max(l.qty, 0), 0);
  const terms: string[] = (sale.bill_terms || "").split("\n").map((t: string) => t.trim()).filter(Boolean);

  return (
    <main className="min-h-screen bg-store-sunken py-6 print:bg-white print:py-0">
      <style>{`
        @page { margin: 0; }
        @media print {
          html, body { background: #fff !important; }
          .receipt { box-shadow: none !important; margin: 0 !important; }
        }
      `}</style>

      <ReceiptActions id={sale.id} autoPrint={searchParams.print === "1"} />

      <article className="receipt mx-auto w-[72mm] bg-white px-[3mm] py-[4mm] font-mono text-[11px] leading-[1.35] text-black shadow-md">
        <header className="text-center">
          <p className="text-[20px] font-bold tracking-[0.3em]">VHAGAR</p>
          <p className="mt-1 whitespace-pre-line text-[10px]">{sale.address}</p>
          {sale.bill_hours && <p className="text-[10px]">Open {sale.bill_hours}</p>}
          <p className="text-[10px]">+91-88303 97228 · vhagar.co</p>
        </header>

        <Rule />
        <p className="text-center text-[12px] font-bold">{sale.status === "void" ? "VOID — CANCELLED BILL" : "CASH BILL"}</p>
        <Row l="Bill" r={no} bold />
        <Row l="Date" r={billDateTime(sale.created_at)} />
        {sale.exchange_no && <Row l="Exchange of" r={sale.exchange_no} bold />}
        {sale.sold_by && <Row l="Sold by" r={sale.sold_by} />}
        {sale.customer_name && <Row l="Customer" r={sale.customer_name} />}
        {sale.customer_phone && <Row l="Mobile" r={sale.customer_phone} />}

        <Rule />
        <div className="flex text-[10px] font-bold">
          <span className="flex-1">ITEM</span><span className="w-[16mm] text-right">AMOUNT</span>
        </div>
        <Rule thin />
        {items.map((l, i) => (
          <div key={i} className="mb-1.5 break-inside-avoid">
            <p className="font-bold">{l.qty < 0 ? "RETURNED " : ""}{l.name}</p>
            <div className="flex">
              <span className="flex-1">
                Size {l.size}{l.hsn ? ` · HSN ${l.hsn}` : ""}<br />
                {l.qty < 0 ? `− ${-l.qty}` : l.qty} × {money(l.unit_price)}
                {lineNote(l).map((t) => <span key={t} className="block">{t}</span>)}
              </span>
              <span className="w-[16mm] self-end text-right tabular-nums">{signed(l.line_total)}</span>
            </div>
          </div>
        ))}

        <Rule />
        <Row l={`Items (${pieces} pc${pieces === 1 ? "" : "s"})`} r={signed(sale.subtotal)} />
        {sale.discount > 0 && <Row l="Discount" r={`− ${money(sale.discount)}`} />}
        {sale.credit_used > 0 && <Row l={`Credit note ${sale.used_no}`} r={`− ${money(sale.credit_used)}`} />}
        <div className="mt-1 flex items-baseline justify-between border-y-2 border-black py-1">
          <span className="text-[13px] font-bold">TOTAL</span>
          <span className="text-[18px] font-bold tabular-nums">{money(sale.total)}</span>
        </div>
        <Row l="Paid by" r={payLabel(sale.payment_method, sale.credit_used)} />
        {sale.credit_issued > 0 && sale.given_no && (
          <div className="mt-2 border-2 border-black px-2 py-1.5 text-center">
            <p className="text-[10px] font-bold">CREDIT NOTE</p>
            <p className="text-[15px] font-bold">{sale.given_no} · {money(sale.credit_issued)}</p>
            <p className="text-[10px]">Use it at this store by {sale.given_till}</p>
          </div>
        )}

        <Rule />
        <p className="text-[10px] font-bold">TERMS</p>
        <ul className="text-[10px]">
          {(terms.length ? terms : ["Only Exchange. No Return, No Refund."]).map((t) => <li key={t}>• {t}</li>)}
        </ul>
        <Rule />
        <p className="text-center text-[11px] font-bold">Thank you for shopping with Vhagar</p>
        <p className="mt-0.5 text-center text-[9px]">Keep this bill for an exchange.</p>
      </article>
    </main>
  );
}

function Row({ l, r, bold }: { l: string; r: string; bold?: boolean }) {
  return (
    <div className={`flex justify-between gap-2 ${bold ? "font-bold" : ""}`}>
      <span className="shrink-0">{l}</span>
      <span className="text-right">{r}</span>
    </div>
  );
}

function Rule({ thin }: { thin?: boolean }) {
  return <hr className={`my-1.5 border-0 border-t border-dashed border-black ${thin ? "my-1" : ""}`} />;
}
