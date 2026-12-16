import Link from "next/link";
import { billDateTime, money } from "@/lib/format";
import { billFilters, filterBills, sumBills, payName } from "@/lib/bill-filters";
import { listStoreBills, SEARCH_CAP, DATE_CAP } from "@/lib/store-bills";
import { storeUser, isManager } from "@/lib/store-user";
import BillsScreen from "@/components/store/BillsScreen";
import FitBill from "@/components/store/FitBill";
import BillActions from "@/app/sale/[id]/BillActions";
import { getSale, billNoOf, billActionProps, BillStyle, BillDoc, type Sale, type SaleItem } from "@/app/sale/[id]/bill";

export const dynamic = "force-dynamic";

export default async function BillsPage({ searchParams }: { searchParams: Record<string, string | undefined> }) {
  const f = billFilters(searchParams);
  const all = await listStoreBills(f);
  const rows = filterBills(all, f);
  const sellers = [...new Set([...all.map((r) => r.sold_by), f.by].filter(Boolean) as string[])].sort();
  const cap = f.q ? SEARCH_CAP : DATE_CAP;

  // the bill asked for, else the newest in the list
  const asked = Number(searchParams.bill);
  const linked = Number.isInteger(asked) && asked > 0 ? asked : null;
  const sale = (linked ? await getSale(linked) : null) ?? (rows[0] ? await getSale(rows[0].id) : null);

  return (
    <BillsScreen filters={f} rows={rows} totals={sumBills(rows)} sellers={sellers} selectedId={sale ? Number(sale.id) : null}
                 linkedBill={linked} capped={all.length >= cap ? cap : null}>
      {sale ? <BillDetail sale={sale} canVoid={isManager(await storeUser())} />
            : <p className="m-auto text-sm text-store-muted">No bill to show.</p>}
    </BillsScreen>
  );
}

function BillDetail({ sale, canVoid }: { sale: Sale; canVoid: boolean }) {
  const billNo = billNoOf(sale);
  const items = sale.items as SaleItem[];
  const sold = items.filter((l) => l.qty > 0);
  const pcs = sold.reduce((n, l) => n + l.qty, 0);
  const exchangedOn = (sale.exchanged_on as { id: number; no: string }[] | null) ?? [];
  const given = sale.credit_issued > 0 ? (sale.given as { no: string; till: string } | null) : null;
  const open = (
    <Link href={`/sale/${sale.id}`} className="inline-flex h-11 shrink-0 items-center rounded-lg border border-store-line bg-store-panel px-3 text-sm font-medium hover:bg-store-sunken">
      Open full size
    </Link>
  );
  const label = "mb-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-store-muted";
  const row = (k: string, v: React.ReactNode) => (
    <><dt className="text-store-muted">{k}</dt><dd className="min-w-0 break-words">{v || "—"}</dd></>
  );

  return (
    <>
      <BillStyle />
      <section aria-label="Bill preview" className="hidden min-w-0 flex-1 flex-col gap-2 p-3 xl:flex print:flex print:p-0">
        <div className="flex items-center gap-3 print:hidden">
          <h2 className="flex-1 truncate text-base font-semibold">{billNo} · {billDateTime(sale.created_at)}</h2>
          {open}
        </div>
        <FitBill><BillDoc sale={sale} /></FitBill>
      </section>

      <aside aria-label="Bill actions and details" className="flex min-h-0 min-w-0 flex-1 flex-col bg-store-panel p-3 xl:w-[280px] xl:flex-none xl:border-l xl:border-store-line 2xl:w-[340px] print:hidden">
        <div className="mb-2 flex items-center gap-2 xl:hidden">
          <h2 className="flex-1 truncate text-base font-semibold">{billNo}</h2>
          {open}
        </div>
        <BillActions key={sale.id} {...billActionProps(sale, canVoid)} panel
                     exchangeHref={sale.status === "completed" && sold.length > 0 ? `/exchange?bill=${encodeURIComponent(billNo)}` : undefined}>
          <p className={label}>Sold · {pcs} pc{pcs === 1 ? "" : "s"}</p>
          <ul className="space-y-1.5">
            {items.map((l, i) => (
              <li key={l.variant_sku + i} className="flex items-center gap-2.5 rounded-xl border border-store-line p-1.5">
                {l.image_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={l.image_url} alt="" referrerPolicy="no-referrer" className="h-14 w-11 shrink-0 rounded-md bg-store-sunken object-cover [@media(max-height:720px)]:h-11 [@media(max-height:720px)]:w-9" />
                ) : (
                  <span className="flex h-14 w-11 shrink-0 items-center justify-center rounded-md bg-store-sunken font-bold text-store-muted [@media(max-height:720px)]:h-11 [@media(max-height:720px)]:w-9">{(l.name || "?").charAt(0)}</span>
                )}
                <span className="min-w-0 text-sm leading-tight">
                  <span className="block truncate font-semibold">{l.qty < 0 && "Returned: "}{l.name}</span>
                  <span className="block">Size {l.size} · {Math.abs(l.qty)} × {money(l.unit_price)}</span>
                  <span className="block truncate font-mono text-[11px] text-store-muted">{l.variant_sku}</span>
                </span>
              </li>
            ))}
          </ul>

          <p className={`${label} mt-3`}>Customer</p>
          <dl className="grid grid-cols-[4.5rem_1fr] gap-x-2 gap-y-0.5 text-sm">
            {row("Name", sale.customer_name)}
            {row("Mobile", sale.customer_phone)}
            {row("Email", sale.customer_email)}
            {row("Paid by", payName(sale.payment_method))}
            {row("Sold by", sale.sold_by)}
            {sale.note && row("Note", sale.note)}
          </dl>

          {(sale.prev_bill_no || sale.approved_by || exchangedOn.length > 0 || given) && (
            <div className="mt-3 space-y-0.5 rounded-xl bg-store-sunken p-2.5 text-xs">
              {sale.prev_bill_no && <p>First billed on the booth POS as <b className="font-mono">{sale.prev_bill_no}</b></p>}
              {sale.approved_by && <p>Exchange approved by <b>{sale.approved_by}</b></p>}
              {exchangedOn.map((x) => (
                <p key={x.id}>Exchanged on <Link href={`/bills?bill=${x.id}`} className="font-mono font-semibold underline">{x.no}</Link></p>
              ))}
              {given && <p>Credit note <b className="font-mono">{given.no}</b> · {money(sale.credit_issued)} · till {given.till}</p>}
            </div>
          )}
        </BillActions>
      </aside>
    </>
  );
}
