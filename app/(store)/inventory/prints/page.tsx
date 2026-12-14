import Link from "next/link";
import { unstable_noStore as noStore } from "next/cache";
import { ArrowLeft } from "lucide-react";
import { recentPrints } from "@/lib/restick";
import { storeUser, isManager } from "@/lib/store-user";
import { PageHeader } from "@/components/store/StoreShell";
import UndoPrint from "./UndoPrint";

export const dynamic = "force-dynamic";

// The sticker print log, with what each print put into the store. A wrong one (the
// roll jammed, the wrong product) can be undone by a manager: its pieces go back to
// the warehouse, and printing again adds them again.
export default async function PrintsPage() {
  noStore();
  const [rows, me] = await Promise.all([recentPrints(500), storeUser()]);
  const manager = isManager(me);
  return (
    <>
      <PageHeader
        title="Sticker print log"
        subtitle="Every print adds its pieces to the store's inventory"
        actions={
          <Link href="/inventory" className="inline-flex h-10 items-center gap-2 rounded-lg border border-store-line bg-store-panel px-4 text-sm font-medium hover:bg-store-sunken">
            <ArrowLeft className="h-4 w-4" aria-hidden /> Inventory
          </Link>
        }
      />
      <div className="px-4 pb-6 pt-2 lg:px-6">
        {rows.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-store-line bg-store-panel px-4 py-14 text-center text-sm text-store-muted">Nothing printed yet.</p>
        ) : (
          <ul className="divide-y divide-store-line overflow-hidden rounded-2xl border border-store-line bg-store-panel">
            {rows.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-sm">
                <span className="w-28 shrink-0 text-xs text-store-muted">{p.at}</span>
                <span className="min-w-0 flex-1 basis-60">
                  <span className="block font-medium">{p.what}</span>
                  <span className="block text-xs text-store-muted">{p.labels.toLocaleString("en-IN")} sticker{p.labels === 1 ? "" : "s"}{p.printed_by ? ` · ${p.printed_by}` : ""}</span>
                </span>
                <span className="flex min-h-[36px] items-center gap-3">
                  {p.undone ? <span className="text-store-muted">Put back in the warehouse</span>
                    : p.opening ? <span className="text-store-muted">In the opening stock</span>
                    : p.added > 0 ? <b className="tabular-nums text-store-ok">+{p.added} pcs</b>
                    : <span className="text-store-muted">No change</span>}
                  {manager && p.added > 0 && p.transfer_id && <UndoPrint id={p.transfer_id} pcs={p.added} what={p.what} />}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}
