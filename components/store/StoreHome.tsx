import Link from "next/link";
import { ScanBarcode, ReceiptText, ArrowRight, IndianRupee, Receipt, Package, Truck, Repeat } from "lucide-react";
import { sql } from "@/lib/db";
import { money } from "@/lib/format";
import { STORE_LOCATION } from "@/lib/store-mode";
import { PageHeader } from "@/components/store/StoreShell";
import TrainingVideo from "@/components/store/TrainingVideo";
import ToHandOver from "@/components/store/ToHandOver";

// Store Home: today at the store at a glance, straight from the database.

async function load() {
  const loc = STORE_LOCATION!;
  const [k] = (await sql`
    SELECT
      (SELECT COALESCE(SUM(total), 0)::float8 FROM sales
        WHERE location = ${loc} AND status = 'completed' AND NOT is_test
          AND (created_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date) AS sales_today,
      (SELECT count(*)::int FROM sales
        WHERE location = ${loc} AND status = 'completed' AND NOT is_test
          AND (created_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date) AS bills_today,
      (SELECT COALESCE(SUM(qty), 0)::int FROM stock_levels WHERE location = ${loc}) AS pcs,
      (SELECT count(*)::int FROM stock_levels WHERE location = ${loc} AND qty > 0) AS sizes,
      (SELECT COALESCE(SUM(l.qty), 0)::int FROM ims_transfers t JOIN ims_transfer_lines l ON l.transfer_id = t.id
        WHERE t.to_loc = ${loc} AND t.voided_at IS NULL
          AND (t.created_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date) AS moved_in_today`) as any[];
  const recent = (await sql`
    SELECT id, bill_no, customer_name, total::float8 AS total, sold_by,
           to_char(created_at AT TIME ZONE 'Asia/Kolkata',
             CASE WHEN (created_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date THEN 'HH24:MI' ELSE 'DD Mon' END) AS at,
           (SELECT COALESCE(SUM(qty), 0)::int FROM sale_items si WHERE si.sale_id = s.id) AS pcs
    FROM sales s
    WHERE location = ${loc} AND status = 'completed' AND NOT is_test
    ORDER BY id DESC LIMIT 6`) as any[];
  return { k, recent };
}

export default async function StoreHome({ userName }: { userName: string }) {
  const { k, recent } = await load();
  const hour = Number(new Date().toLocaleString("en-IN", { hour: "numeric", hour12: false, timeZone: "Asia/Kolkata" }));
  const hello = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const tiles = [
    { label: "Sales today", value: money(k.sales_today), Icon: IndianRupee },
    { label: "Bills today", value: String(k.bills_today), Icon: Receipt },
    { label: "Pieces in store", value: k.pcs.toLocaleString("en-IN"), sub: `${k.sizes} sizes`, Icon: Package },
    { label: "Added today", value: k.moved_in_today.toLocaleString("en-IN"), sub: "pieces from printed stickers", Icon: Truck },
  ];

  return (
    <>
      <PageHeader
        title={`${hello}, ${userName.split(/\s+/)[0]}`}
        subtitle="Today at Vhagar Retail Store"
        actions={
          <>
          <TrainingVideo id="make-a-bill" />
          <Link href="/counter"
                className="inline-flex h-11 items-center gap-2 rounded-xl bg-store-nomad px-5 text-sm font-semibold text-white shadow-sm hover:bg-store-nomad-2 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-store-nomad/25">
            <ScanBarcode className="h-4 w-4" aria-hidden /> New bill
          </Link>
          </>
        }
      />

      <div className="space-y-4 px-4 pb-6 lg:px-6">
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
          {tiles.map(({ label, value, sub, Icon }) => (
            <div key={label} className="rounded-2xl border border-store-line bg-store-panel p-4">
              <div className="flex items-center justify-between text-store-muted">
                <span className="text-xs font-medium uppercase tracking-[0.12em]">{label}</span>
                <Icon className="h-4 w-4" aria-hidden />
              </div>
              <p className="mt-3 text-2xl font-semibold tabular-nums tracking-tight lg:text-3xl">{value}</p>
              {sub && <p className="mt-0.5 text-xs text-store-muted">{sub}</p>}
            </div>
          ))}
        </div>

        {/* pieces stitched to order, still to hand over (only when there are any) */}
        <ToHandOver />

        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          <section className="overflow-hidden rounded-2xl border border-store-line bg-store-panel">
            <div className="flex items-center justify-between border-b border-store-line px-4 py-3">
              <h2 className="text-sm font-semibold">Latest bills</h2>
              <Link href="/bills" className="inline-flex items-center gap-1 text-sm font-medium text-store-nomad hover:underline">
                All bills <ArrowRight className="h-3.5 w-3.5" aria-hidden />
              </Link>
            </div>
            {recent.length === 0 ? (
              <p className="px-4 py-12 text-center text-sm text-store-muted">No bills yet. The first one starts at the Counter.</p>
            ) : (
              <table className="w-full text-sm">
                <thead className="bg-store-sunken text-left text-[11px] uppercase tracking-[0.12em] text-store-muted">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold">Bill</th>
                    <th className="px-4 py-2.5 font-semibold">Customer</th>
                    <th className="hidden px-4 py-2.5 font-semibold sm:table-cell">By</th>
                    <th className="px-4 py-2.5 text-right font-semibold">Pcs</th>
                    <th className="px-4 py-2.5 text-right font-semibold">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-store-line">
                  {recent.map((b) => (
                    <tr key={b.id} className="hover:bg-store-canvas">
                      <td className="px-4 py-3">
                        <Link href={`/bills?bill=${b.id}`} className="font-mono text-xs font-semibold text-store-nomad hover:underline">{b.bill_no}</Link>
                        <span className="block text-xs text-store-muted">{b.at}</span>
                      </td>
                      <td className="max-w-[12rem] truncate px-4 py-3">{b.customer_name || "—"}</td>
                      <td className="hidden px-4 py-3 text-store-muted sm:table-cell">{b.sold_by || "—"}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{b.pcs}</td>
                      <td className="px-4 py-3 text-right font-semibold tabular-nums">{money(b.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          <section className="space-y-3">
            <div className="rounded-2xl border border-store-line bg-store-panel p-4">
              <h2 className="text-sm font-semibold">Quick actions</h2>
              <div className="mt-3 space-y-2">
                {[
                  { href: "/counter", label: "Bill a customer", sub: "Scan tags at the counter", Icon: ScanBarcode },
                  { href: "/exchange", label: "Exchange a piece", sub: "Scan its tag or find the bill", Icon: Repeat },
                  { href: "/inventory", label: "Check the stock", sub: "Sizes in store, scan a tag", Icon: Package },
                  { href: "/bills", label: "Find a bill", sub: "By day, name, mobile or item", Icon: ReceiptText },
                ].map(({ href, label, sub, Icon }) => (
                  <Link key={href} href={href}
                        className="flex min-h-[56px] items-center gap-3 rounded-xl border border-store-line px-3 py-2 hover:border-store-nomad/40 hover:bg-store-canvas focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-store-nomad/30">
                    <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-store-sunken text-store-nomad"><Icon className="h-4 w-4" aria-hidden /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold">{label}</span>
                      <span className="block text-xs text-store-muted">{sub}</span>
                    </span>
                    <ArrowRight className="h-4 w-4 text-store-muted" aria-hidden />
                  </Link>
                ))}
              </div>
            </div>
            {k.pcs === 0 && (
              <p className="rounded-2xl border border-store-clay/40 bg-store-sunken p-4 text-sm leading-relaxed">
                <b className="font-semibold">The store has no stock yet.</b> Pieces arrive by themselves when their stickers are
                printed (QR Labels → Print).
              </p>
            )}
          </section>
        </div>
      </div>
    </>
  );
}
