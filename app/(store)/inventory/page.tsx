import Link from "next/link";
import { redirect } from "next/navigation";
import { unstable_noStore as noStore } from "next/cache";
import { Search, Printer, ChevronRight } from "lucide-react";
import { money } from "@/lib/format";
import { PageHeader } from "@/components/store/StoreShell";
import { filterStyles, inventoryStyles, inventoryTotals, notInStore, resolveCode } from "@/lib/store-inventory";
import { parseType } from "@/lib/product-type";

export const dynamic = "force-dynamic";

// The store's inventory: every product on the floor with its sizes. Search by name,
// or scan a tag to open its product.
type Search = { q?: string; type?: string; show?: string };

export default async function InventoryPage({ searchParams }: { searchParams: Search }) {
  noStore();
  const q = (searchParams.q || "").trim();
  const type = parseType(searchParams.type);
  const out = searchParams.show === "out";
  if (q) {
    const hit = await resolveCode(q);
    if (hit) redirect(`/inventory/${encodeURIComponent(hit)}?code=${encodeURIComponent(q.toUpperCase())}`);
  }
  const [all, k, waiting] = await Promise.all([inventoryStyles(), inventoryTotals(), notInStore()]);
  const list = filterStyles(all, { q, type, out });
  const pcs = all.reduce((n, s) => n + s.pcs, 0);
  const inStock = all.filter((s) => s.pcs > 0);
  const value = all.reduce((n, s) => n + s.pcs * s.price, 0);
  const waitingPcs = waiting.reduce((n, w) => n + w.pcs, 0);
  const tiles = [
    { label: "Pieces in store", value: pcs.toLocaleString("en-IN"), sub: `${inStock.length} products` },
    { label: "Worth at store price", value: money(Math.round(value)), sub: "what it would sell for" },
    { label: "Added today", value: k.added_today.toLocaleString("en-IN"), sub: "from printed stickers" },
    { label: "Sold today", value: k.sold_today.toLocaleString("en-IN"), sub: `${k.sold_ever.toLocaleString("en-IN")} since opening` },
  ];
  const href = (o: Partial<Search>) => {
    const p = new URLSearchParams();
    const v = { q, type, show: out ? "out" : "", ...o };
    if (v.q) p.set("q", v.q);
    if (v.type && v.type !== "all") p.set("type", v.type);
    if (v.show) p.set("show", v.show);
    const s = p.toString();
    return s ? `/inventory?${s}` : "/inventory";
  };
  const chip = (on: boolean, to: string, text: string) => (
    <Link href={to} aria-current={on ? "true" : undefined}
          className={`inline-flex h-10 items-center rounded-lg px-4 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-store-nomad/40 ${on ? "bg-store-nomad text-white" : "border border-store-line bg-store-panel hover:bg-store-sunken"}`}>
      {text}
    </Link>
  );

  return (
    <>
      <PageHeader
        title="Inventory"
        subtitle="Stock updates by itself: printed stickers add pieces, bills take them off"
        actions={
          <Link href="/inventory/prints"
                className="inline-flex h-10 items-center gap-2 rounded-lg border border-store-line bg-store-panel px-4 text-sm font-medium hover:bg-store-sunken">
            <Printer className="h-4 w-4" aria-hidden /> Sticker print log
          </Link>
        }
      />
      <div className="space-y-4 px-4 pb-6 pt-2 lg:px-6">
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
          {tiles.map((t) => (
            <div key={t.label} className="rounded-2xl border border-store-line bg-store-panel p-4">
              <p className="text-xs font-medium uppercase tracking-[0.12em] text-store-muted">{t.label}</p>
              <p className="mt-2 text-2xl font-semibold tabular-nums tracking-tight lg:text-3xl">{t.value}</p>
              <p className="mt-0.5 text-xs text-store-muted">{t.sub}</p>
            </div>
          ))}
        </div>

        {waitingPcs > 0 && (
          <details className="group rounded-2xl border border-amber-300 bg-amber-50 text-amber-950">
            <summary className="flex min-h-[48px] cursor-pointer list-none items-center gap-2 px-4 py-3 text-sm [&::-webkit-details-marker]:hidden">
              <ChevronRight className="h-4 w-4 shrink-0 transition group-open:rotate-90" aria-hidden />
              <span>
                <b>{waitingPcs} piece{waitingPcs === 1 ? "" : "s"} of {waiting.length} product{waiting.length === 1 ? "" : "s"}</b>{" "}
                were counted, but no sticker print for the store is on record, so they are not in this stock.
              </span>
            </summary>
            <ul className="divide-y divide-amber-200 border-t border-amber-200">
              {waiting.map((w) => (
                <li key={w.style_code}>
                  <Link href={`/inventory/${encodeURIComponent(w.style_code)}`} className="flex min-h-[48px] items-center gap-3 px-4 py-2 text-sm hover:bg-amber-100">
                    <span className="min-w-0 flex-1">
                      <span className="font-semibold">{w.name}</span> <span className="font-mono text-xs opacity-70">{w.style_code}</span>
                      <span className="block text-xs opacity-80">{w.sizes}</span>
                    </span>
                    <span className="font-semibold tabular-nums">{w.pcs} pcs</span>
                    <ChevronRight className="h-4 w-4 opacity-60" aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
          </details>
        )}

        <div className="flex flex-wrap items-center gap-2">
          {chip(type === "all" && !out, href({ type: "all", show: "" }), "All")}
          {chip(type === "shirt" && !out, href({ type: "shirt", show: "" }), "Shirts")}
          {chip(type === "tshirt" && !out, href({ type: "tshirt", show: "" }), "T-shirts")}
          {chip(type === "bottom" && !out, href({ type: "bottom", show: "" }), "Bottoms")}
          {chip(out, href({ type: "all", show: out ? "" : "out" }), "Sold out")}
          <form action="/inventory" className="relative w-full sm:ml-auto sm:w-80">
            {type !== "all" && <input type="hidden" name="type" value={type} />}
            {out && <input type="hidden" name="show" value="out" />}
            <label className="sr-only" htmlFor="inv-q">Search the store or scan a tag</label>
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-store-muted" aria-hidden />
            <input id="inv-q" name="q" defaultValue={q} key={q} autoComplete="off" placeholder="Name, colour, code — or scan a tag"
                   className="h-11 w-full rounded-lg border border-store-line bg-store-panel pl-9 pr-3 text-base outline-none focus-visible:border-store-nomad focus-visible:ring-2 focus-visible:ring-store-nomad/30 sm:text-sm" />
          </form>
        </div>

        <p className="text-sm text-store-muted" aria-live="polite">
          {list.length} product{list.length === 1 ? "" : "s"} · {list.reduce((n, s) => n + s.pcs, 0).toLocaleString("en-IN")} pcs
          {q && <> matching “{q}” · <Link href={href({ q: "" })} className="font-medium text-store-nomad underline">clear</Link></>}
        </p>

        {list.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-store-line bg-store-panel px-4 py-14 text-center text-sm text-store-muted">
            {q ? "Nothing in the store matches that." : out ? "Nothing has sold out." : "The store has no stock yet. Print stickers for a product and it appears here."}
          </p>
        ) : (
          <ul className="grid grid-cols-1 gap-2 md:grid-cols-2 2xl:grid-cols-3">
            {list.map((s) => (
              <li key={s.style_code}>
                <Link href={`/inventory/${encodeURIComponent(s.style_code)}`}
                      className="flex h-full items-center gap-3 rounded-2xl border border-store-line bg-store-panel p-3 hover:border-store-nomad/40 hover:bg-store-canvas focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-store-nomad/40">
                  <span className="flex h-20 w-16 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-store-sunken text-xl font-semibold text-store-muted">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {s.image ? <img src={s.image} alt="" loading="lazy" referrerPolicy="no-referrer" className="h-full w-full object-cover" /> : s.name.charAt(0)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{s.name}</span>
                    <span className="block truncate text-xs text-store-muted">
                      <span className="font-mono">{s.style_code}</span>{s.color ? ` · ${s.color}` : ""} · {money(s.price)}
                    </span>
                    <span className="mt-1.5 flex flex-wrap gap-1">
                      {s.sizes.map((z) => (
                        <span key={z.size} className={`rounded-md px-1.5 py-0.5 text-xs tabular-nums ${z.qty === 0 ? "text-store-muted line-through" : "bg-store-sunken"}`}>
                          {z.size}{z.qty > 0 && <b className="ml-1">{z.qty}</b>}
                        </span>
                      ))}
                    </span>
                  </span>
                  <span className="text-right">
                    <span className="block text-xl font-semibold tabular-nums">{s.pcs}</span>
                    <span className="block text-[11px] text-store-muted">pcs</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}
