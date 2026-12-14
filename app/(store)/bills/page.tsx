import Link from "next/link";
import { Search, Download } from "lucide-react";
import { sql } from "@/lib/db";
import { money, dayFilter } from "@/lib/format";
import { STORE_LOCATION } from "@/lib/store-mode";
import { PageHeader } from "@/components/store/StoreShell";

export const dynamic = "force-dynamic";

// Store bills: one day at a time (today by default), or a search across all of the
// store's bills. Only this store's bills — the booth's are never shown here.
type Row = { id: number; bill_no: string; customer_name: string | null; customer_phone: string | null; sold_by: string | null;
  payment_method: string | null; total: number; status: string; exchange: boolean; at: string; day: string; pcs: number };

const Tag = () => <span className="ml-2 inline-block rounded-full bg-amber-100 px-2 py-0.5 font-sans text-[11px] font-semibold text-amber-900">Exchange</span>;

export default async function BillsPage({ searchParams }: { searchParams: { date?: string; q?: string } }) {
  const loc = STORE_LOCATION!;
  const q = (searchParams.q || "").trim();
  const date = searchParams.date || "today";
  const day = dayFilter(date);
  const like = `%${q}%`;
  const rows = (q.length >= 2
    ? await sql`
        SELECT s.id, s.bill_no, s.customer_name, s.customer_phone, s.sold_by, s.payment_method, s.total::float8 AS total, s.status, s.exchange_of IS NOT NULL AS exchange,
               to_char(s.created_at AT TIME ZONE 'Asia/Kolkata', 'HH24:MI') AS at,
               to_char(s.created_at AT TIME ZONE 'Asia/Kolkata', 'DD Mon') AS day,
               (SELECT COALESCE(SUM(qty), 0)::int FROM sale_items si WHERE si.sale_id = s.id) AS pcs
        FROM sales s
        WHERE s.location = ${loc} AND NOT s.is_test
          AND (s.bill_no ILIKE ${like} OR s.prev_bill_no ILIKE ${like} OR s.customer_name ILIKE ${like} OR s.customer_phone ILIKE ${like}
               OR EXISTS (SELECT 1 FROM sale_items si WHERE si.sale_id = s.id AND (si.name ILIKE ${like} OR si.variant_sku ILIKE ${like})))
        ORDER BY s.id DESC LIMIT 200`
    : await sql`
        SELECT s.id, s.bill_no, s.customer_name, s.customer_phone, s.sold_by, s.payment_method, s.total::float8 AS total, s.status, s.exchange_of IS NOT NULL AS exchange,
               to_char(s.created_at AT TIME ZONE 'Asia/Kolkata', 'HH24:MI') AS at,
               to_char(s.created_at AT TIME ZONE 'Asia/Kolkata', 'DD Mon') AS day,
               (SELECT COALESCE(SUM(qty), 0)::int FROM sale_items si WHERE si.sale_id = s.id) AS pcs
        FROM sales s
        WHERE s.location = ${loc} AND NOT s.is_test
          AND (s.created_at AT TIME ZONE 'Asia/Kolkata')::date
              = COALESCE(${day?.exact ?? null}::date, (now() AT TIME ZONE 'Asia/Kolkata')::date - ${day?.back ?? 0}::int)
        ORDER BY s.id DESC`) as Row[];

  const live = rows.filter((r) => r.status === "completed");
  const total = live.reduce((n, r) => n + r.total, 0);
  const pcs = live.reduce((n, r) => n + r.pcs, 0);
  const label = q.length >= 2 ? `Search “${q}”` : date === "today" ? "Today" : date === "yesterday" ? "Yesterday" : day?.exact ?? date;
  const chip = (d: string, text: string) => (
    <Link href={`/bills?date=${d}`} aria-current={!q && date === d ? "page" : undefined}
          className={`inline-flex h-10 items-center rounded-lg px-4 text-sm font-medium ${!q && date === d ? "bg-store-nomad text-white" : "border border-store-line bg-store-panel hover:bg-store-sunken"}`}>
      {text}
    </Link>
  );

  return (
    <>
      <PageHeader
        title="Bills"
        subtitle={`${label} · ${live.length} bill${live.length === 1 ? "" : "s"} · ${pcs} pcs · ${money(total)}`}
        actions={
          <a href={`/api/sales/export?date=${encodeURIComponent(date)}`}
             className="inline-flex h-10 items-center gap-2 rounded-lg border border-store-line bg-store-panel px-4 text-sm font-medium hover:bg-store-sunken">
            <Download className="h-4 w-4" aria-hidden /> CSV
          </a>
        }
      />
      <div className="space-y-3 px-4 pb-6 lg:px-6">
        <div className="flex flex-wrap items-center gap-2">
          {chip("today", "Today")}
          {chip("yesterday", "Yesterday")}
          <form action="/bills" className="flex items-center gap-2">
            <label className="sr-only" htmlFor="bill-date">Pick a day</label>
            <input id="bill-date" type="date" name="date" defaultValue={day?.exact ?? ""}
                   className="h-10 rounded-lg border border-store-line bg-store-panel px-3 text-sm" />
            <button className="h-10 rounded-lg border border-store-line bg-store-panel px-3 text-sm font-medium hover:bg-store-sunken">Show</button>
          </form>
          <form action="/bills" className="relative ml-auto w-full sm:w-72">
            <label className="sr-only" htmlFor="bill-q">Search bills</label>
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-store-muted" aria-hidden />
            <input id="bill-q" name="q" defaultValue={q} placeholder="Bill no, customer, mobile, item…"
                   className="h-10 w-full rounded-lg border border-store-line bg-store-panel pl-9 pr-3 text-sm outline-none focus-visible:border-store-nomad" />
          </form>
        </div>

        {rows.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-store-line bg-store-panel px-4 py-14 text-center text-sm text-store-muted">
            {q ? "No bill matches that." : "No bills for this day."}
          </p>
        ) : (
          <>
            {/* PC: a table */}
            <div className="hidden overflow-hidden rounded-2xl border border-store-line bg-store-panel md:block">
              <table className="w-full text-sm">
                <thead className="bg-store-sunken text-left text-[11px] uppercase tracking-[0.12em] text-store-muted">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold">Bill</th>
                    <th className="px-4 py-2.5 font-semibold">Time</th>
                    <th className="px-4 py-2.5 font-semibold">Customer</th>
                    <th className="px-4 py-2.5 font-semibold">Mobile</th>
                    <th className="px-4 py-2.5 font-semibold">By</th>
                    <th className="px-4 py-2.5 font-semibold">Paid</th>
                    <th className="px-4 py-2.5 text-right font-semibold">Pcs</th>
                    <th className="px-4 py-2.5 text-right font-semibold">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-store-line">
                  {rows.map((r) => (
                    <tr key={r.id} className={`hover:bg-store-canvas ${r.status !== "completed" ? "text-store-muted line-through" : ""}`}>
                      <td className="px-4 py-3"><Link href={`/sale/${r.id}`} className="font-mono text-xs font-semibold text-store-nomad hover:underline">{r.bill_no}</Link>{r.exchange && <Tag />}</td>
                      <td className="px-4 py-3 tabular-nums text-store-muted">{q ? `${r.day}, ` : ""}{r.at}</td>
                      <td className="max-w-[14rem] truncate px-4 py-3">{r.customer_name || "—"}</td>
                      <td className="px-4 py-3 tabular-nums text-store-muted">{r.customer_phone || "—"}</td>
                      <td className="px-4 py-3 text-store-muted">{r.sold_by || "—"}</td>
                      <td className="px-4 py-3 capitalize text-store-muted">{r.payment_method === "none" ? "Nothing due" : r.payment_method || "—"}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{r.pcs}</td>
                      <td className="px-4 py-3 text-right font-semibold tabular-nums">{money(r.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {/* phone: cards */}
            <ul className="space-y-2 md:hidden">
              {rows.map((r) => (
                <li key={r.id}>
                  <Link href={`/sale/${r.id}`} className={`flex items-center gap-3 rounded-2xl border border-store-line bg-store-panel p-4 ${r.status !== "completed" ? "opacity-60" : ""}`}>
                    <span className="min-w-0 flex-1">
                      <span className="block font-mono text-xs font-semibold text-store-nomad">{r.bill_no}{r.exchange && <Tag />}</span>
                      <span className="block truncate text-sm font-medium">{r.customer_name || "—"}</span>
                      <span className="block text-xs text-store-muted">{q ? `${r.day}, ` : ""}{r.at} · {r.pcs} pcs · {r.sold_by || "—"}</span>
                    </span>
                    <span className="text-base font-semibold tabular-nums">{money(r.total)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </>
  );
}
