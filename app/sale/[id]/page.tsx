import Link from "next/link";
import { notFound } from "next/navigation";
import BillActions from "./BillActions";
import { STORE_LOCATION } from "@/lib/store-mode";
import { storeUser, isManager } from "@/lib/store-user";
import { getSale, billNoOf, billActionProps, BillStyle, BillDoc, type SaleItem } from "./bill";

const STORE_LOC = STORE_LOCATION ?? null;

export const dynamic = "force-dynamic";

export default async function BillPage({ params }: { params: { id: string } }) {
  const id = Number(params.id);
  if (!Number.isInteger(id) || id < 1) notFound();

  const sale = await getSale(id);
  if (!sale) notFound();
  // store POS: voids are for managers; sold-by stays the signed-in seller
  const storeApp = !!STORE_LOC;
  const canVoid = !storeApp || isManager(await storeUser());
  const billNo = billNoOf(sale);
  const sold = (sale.items as SaleItem[]).filter((l) => l.qty > 0);
  const soldPcs = sold.reduce((n, l) => n + l.qty, 0);

  return (
    <main className="flex min-h-screen flex-col gap-4 bg-slate-100 p-4 print:bg-white print:p-0">
      {/* The bill is a customer document: readable spacing beats cramming it onto
          one sheet. An earlier version shrank everything to force a single page
          and the rows came out clipped — don't do that again.

          Two outputs, two mechanisms:
            1. Ctrl+P / Save-as-PDF -> the browser, via @media print
            2. the "Download PDF" button -> html2pdf.js (html2canvas + jsPDF),
               which RASTERISES THE LIVE DOM IN SCREEN MEDIA and therefore
               ignores @media print completely. BillActions tags the bill
               .pdf-export for the capture, so those rules sit OUTSIDE the query.
          Both only fix LAYOUT (full width, no page chrome, clean breaks). Neither
          changes type size or padding. */}
      <BillStyle />
      <header className="mx-auto flex w-full max-w-[820px] items-center justify-between print:hidden">
        <Link href={storeApp ? "/bills" : "/sales"} className="text-sm font-medium text-brand">{storeApp ? "← Bills" : "← Sales"}</Link>
        <Link href="/" className="text-sm text-slate-500">Home</Link>
      </header>

      {/* ---------- staff notes on a store bill (screen only) ---------- */}
      {storeApp && (sale.status === "completed" || sale.prev_bill_no) && (
        <div className="mx-auto flex w-full max-w-[820px] flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm shadow-sm print:hidden">
          <div className="space-y-0.5 text-slate-600">
            {sale.prev_bill_no && <p>First billed on the booth POS as <b className="font-mono text-slate-800">{sale.prev_bill_no}</b></p>}
            {sale.approved_by && <p>Exchange approved by <b className="text-slate-800">{sale.approved_by}</b></p>}
            {(sale.exchanged_on as { id: number; no: string }[] | null)?.map((x) => (
              <p key={x.id}>Exchanged on <Link href={`/sale/${x.id}`} className="font-mono font-semibold text-brand underline">{x.no}</Link></p>
            ))}
            {!sale.prev_bill_no && !sale.approved_by && !sale.exchanged_on && <p>Customer back with a piece?</p>}
          </div>
          {sale.status === "completed" && sold.length > 0 && (
            <Link href={`/exchange?bill=${encodeURIComponent(billNo)}`}
                  className="inline-flex min-h-[44px] items-center rounded-xl border border-slate-300 px-4 font-semibold text-slate-800 hover:bg-slate-50">
              Exchange
            </Link>
          )}
        </div>
      )}

      {/* ---------- WHAT SOLD (screen only — never printed, never in the PDF) ----------
          End-of-day tallying reads a list of style codes and can't picture the
          garment. This is the visual check; the bill document below is unchanged. */}
      {sold.length > 0 && (
        <section className="mx-auto w-full max-w-[820px] rounded-2xl border border-slate-200 bg-white p-3 shadow-sm print:hidden">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
            What sold · {soldPcs} pc{soldPcs === 1 ? "" : "s"}
          </p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4">
            {sold.map((l) => (
              <div key={l.variant_sku} className="flex items-center gap-2 rounded-xl border border-slate-200 p-2">
                <div className="relative h-16 w-14 shrink-0 overflow-hidden rounded-lg bg-slate-100">
                  {l.image_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={l.image_url} alt={l.name} referrerPolicy="no-referrer" className="h-full w-full object-cover" />
                  ) : (
                    <span className="flex h-full w-full items-center justify-center text-xl font-bold text-slate-300">
                      {(l.name || "?").charAt(0)}
                    </span>
                  )}
                  {l.qty > 1 && (
                    <span className="absolute right-0.5 top-0.5 rounded bg-black/70 px-1 text-[10px] font-bold text-white">
                      ×{l.qty}
                    </span>
                  )}
                </div>
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold leading-tight text-slate-800">{l.name}</p>
                  <p className="text-[11px] text-slate-500">
                    Size <b className="text-slate-700">{l.size}</b>
                  </p>
                  <p className="truncate font-mono text-[10px] text-slate-400">{l.variant_sku}</p>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* ---------- THE BILL ---------- */}
      <BillDoc sale={sale} />

      <div className="mx-auto w-full max-w-[820px]">
        <BillActions {...billActionProps(sale, canVoid)} />
      </div>
    </main>
  );
}
