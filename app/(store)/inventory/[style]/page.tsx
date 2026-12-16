import Link from "next/link";
import { notFound } from "next/navigation";
import { unstable_noStore as noStore } from "next/cache";
import { ArrowLeft } from "lucide-react";
import { money } from "@/lib/format";
import { STORE_LOCATION } from "@/lib/store-mode";
import { storeUser, isManager } from "@/lib/store-user";
import { pieceStatus, styleDetail } from "@/lib/store-inventory";
import { PageHeader } from "@/components/store/StoreShell";
import AddToStore from "./AddToStore";

export const dynamic = "force-dynamic";

// One product at the store: sizes here and in the warehouse, the piece codes on the
// floor, and everything that moved.
const WHAT: Record<string, string> = {
  sale: "Sold", transfer_in: "Added to the store", transfer_out: "Taken to the warehouse", transfer_void: "Move undone",
  void_restore: "Bill voided", exchange_return: "Came back in an exchange", counter_add: "Found at the counter, added", restick: "Counted", restick_void: "Count undone",
};

export default async function InventoryStylePage({ params, searchParams }: { params: { style: string }; searchParams: { code?: string } }) {
  noStore();
  const d = await styleDetail(decodeURIComponent(params.style));
  if (!d) notFound();
  const [piece, me] = await Promise.all([searchParams.code ? pieceStatus(searchParams.code) : undefined, storeUser()]);
  const here = d.sizes.reduce((n, s) => n + s.here, 0);
  const wh = d.sizes.reduce((n, s) => n + s.warehouse, 0);
  const onFloor = piece?.status === "in_stock" && piece.location === STORE_LOCATION;

  return (
    <>
      <PageHeader
        title={d.name}
        subtitle={[d.style_code, d.color, d.category].filter(Boolean).join(" · ")}
        actions={
          <Link href="/inventory" className="inline-flex h-10 items-center gap-2 rounded-lg border border-store-line bg-store-panel px-4 text-sm font-medium hover:bg-store-sunken">
            <ArrowLeft className="h-4 w-4" aria-hidden /> Inventory
          </Link>
        }
      />
      <div className="grid gap-4 px-4 pb-6 pt-2 lg:grid-cols-[260px_minmax(0,1fr)] lg:px-6">
        <aside className="flex gap-4 lg:block lg:space-y-4">
          <div className="flex aspect-[4/5] w-28 shrink-0 items-center justify-center self-start overflow-hidden rounded-2xl border border-store-line bg-store-sunken text-4xl font-semibold text-store-muted lg:w-full">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {d.image ? <img src={d.image} alt={d.name} referrerPolicy="no-referrer" className="h-full w-full object-cover" /> : d.name.charAt(0)}
          </div>
          <dl className="grid min-w-0 flex-1 grid-cols-2 content-start gap-3 rounded-2xl border border-store-line bg-store-panel p-4 text-sm">
            <div><dt className="text-xs text-store-muted">In store</dt><dd className="text-2xl font-semibold tabular-nums">{here}</dd></div>
            <div><dt className="text-xs text-store-muted">Warehouse</dt><dd className="text-2xl font-semibold tabular-nums">{wh}</dd></div>
            <div><dt className="text-xs text-store-muted">Store price</dt><dd className="font-semibold tabular-nums">{money(d.price)}</dd></div>
            <div><dt className="text-xs text-store-muted">MRP</dt><dd className="tabular-nums">{money(d.mrp)}</dd></div>
          </dl>
        </aside>

        <div className="min-w-0 space-y-4">
          {piece && (
            <p role="status" className={`rounded-xl border px-4 py-3 text-sm ${onFloor ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-amber-300 bg-amber-50 text-amber-950"}`}>
              Tag <b className="font-mono">{piece.unit_code}</b> · size {piece.size} —{" "}
              {piece.status === "void" ? <b>old sticker, replaced by a new one</b>
                : piece.status === "sold" ? (
                  <b>sold{piece.bill_no && (piece.sale_loc === STORE_LOCATION
                    ? <> on <Link href={`/bills?bill=${piece.sale_id}`} className="underline">{piece.bill_no}</Link></>
                    : ` on ${piece.bill_no}`)}</b>)
                : onFloor ? <b>in this store</b>
                : <b>in {piece.loc_name}, not in this store&apos;s stock</b>}
            </p>
          )}

          <section className="overflow-hidden rounded-2xl border border-store-line bg-store-panel">
            <table className="w-full text-sm">
              <thead className="bg-store-sunken text-left text-[11px] uppercase tracking-[0.12em] text-store-muted">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">Size</th>
                  <th className="px-4 py-2.5 text-right font-semibold">In store</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Warehouse</th>
                  <th className="hidden px-4 py-2.5 font-semibold sm:table-cell">Tags in the store</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-store-line">
                {d.sizes.map((s) => (
                  <tr key={s.sku} className={s.here === 0 ? "text-store-muted" : ""}>
                    <td className="px-4 py-3 align-top font-semibold">{s.size}</td>
                    <td className="px-4 py-3 text-right align-top font-semibold tabular-nums">{s.here}</td>
                    <td className="px-4 py-3 text-right align-top tabular-nums text-store-muted">{s.warehouse}</td>
                    <td className="hidden px-4 py-3 align-top sm:table-cell">
                      {s.codes.length === 0 ? <span className="text-xs text-store-muted">{s.here > 0 ? "size tag only" : "—"}</span> : (
                        <details>
                          <summary className="cursor-pointer text-xs font-medium text-store-nomad">{s.codes.length} piece code{s.codes.length === 1 ? "" : "s"}</summary>
                          <p className="mt-1 font-mono text-xs leading-relaxed text-store-muted">{s.codes.join(", ")}</p>
                        </details>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          {wh > 0 && (isManager(me) ? (
            <AddToStore sizes={d.sizes.filter((s) => s.warehouse > 0).map(({ sku, size, warehouse }) => ({ sku, size, warehouse }))} />
          ) : (
            <p className="rounded-xl border border-store-line bg-store-panel px-4 py-3 text-sm text-store-muted">
              {wh} more piece{wh === 1 ? " is" : "s are"} in the warehouse. If they are on the shelf, ask a store manager to add them here.
            </p>
          ))}

          <section className="overflow-hidden rounded-2xl border border-store-line bg-store-panel">
            <h2 className="border-b border-store-line px-4 py-3 text-sm font-semibold">What moved</h2>
            {d.moves.length === 0 ? <p className="px-4 py-8 text-center text-sm text-store-muted">Nothing yet at this store.</p> : (
              <ul className="divide-y divide-store-line">
                {d.moves.map((m) => (
                  <li key={m.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                    <span className="w-24 shrink-0 text-xs text-store-muted">{m.at}</span>
                    <span className="min-w-0 flex-1">
                      <span className="font-medium">{WHAT[m.reason] ?? m.reason.replace(/_/g, " ")}</span> <span className="text-store-muted">· {m.size}</span>
                      {m.bill_no && <> · <Link href={`/bills?bill=${m.sale_id}`} className="font-mono text-xs font-semibold text-store-nomad hover:underline">{m.bill_no}</Link></>}
                      {m.created_by && <span className="block truncate text-xs text-store-muted">{m.created_by}</span>}
                    </span>
                    <span className={`font-semibold tabular-nums ${m.delta > 0 ? "text-store-ok" : "text-store-garnet"}`}>{m.delta > 0 ? `+${m.delta}` : `−${-m.delta}`}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </>
  );
}
