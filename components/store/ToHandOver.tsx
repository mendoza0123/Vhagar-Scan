"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Scissors } from "lucide-react";
import { money } from "@/lib/format";
import type { OpenOrder } from "@/app/api/orders/route";

// Store Home: pieces stitched to order (v36, LD-686) — billed and paid, not yet handed over.
// Shows only when there are any; "Handed over" takes one off (any signed-in store staff).
export default function ToHandOver() {
  const [orders, setOrders] = useState<OpenOrder[] | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(() => {
    fetch("/api/orders", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((d) => setOrders(d.orders))
      .catch(() => setOrders((o) => o ?? []));
  }, []);
  useEffect(load, [load]);

  async function handOver(o: OpenOrder) {
    if (!confirm(`Hand over ${o.name} · ${o.size}${o.qty > 1 ? ` (${o.qty} pcs)` : ""} to ${o.customer_name || "the customer"}?`)) return;
    setBusy(o.item); setErr(null);
    try {
      const r = await fetch("/api/orders", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ item: o.item }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok && r.status !== 409) { setErr(d.message || "Could not save — try again."); return; }
      load();
    } catch { setErr("No signal — not saved. Try again."); }
    finally { setBusy(null); }
  }

  if (!orders || orders.length === 0) return null;
  return (
    <section className="overflow-hidden rounded-2xl border border-indigo-200 bg-store-panel">
      <div className="flex items-center gap-2 border-b border-indigo-100 bg-indigo-50/70 px-4 py-3">
        <Scissors className="h-4 w-4 text-indigo-800" aria-hidden />
        <h2 className="text-sm font-semibold text-indigo-950">To hand over</h2>
        <span className="text-xs text-indigo-900/70">stitched to order · paid · {orders.length} waiting</span>
      </div>
      {err && <p role="alert" className="border-b border-rose-200 bg-rose-50 px-4 py-2 text-sm text-rose-800">{err}</p>}
      <ul className="divide-y divide-store-line">
        {orders.map((o) => (
          <li key={o.item} className="flex flex-wrap items-center gap-3 px-4 py-3">
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold">{o.name} · {o.size}{o.qty > 1 ? ` × ${o.qty}` : ""}</span>
              <span className="block text-xs text-store-muted">
                {o.customer_name || "—"}{o.customer_phone ? ` · ${o.customer_phone}` : ""} ·{" "}
                <Link href={`/bills?bill=${o.sale_id}`} className="font-mono text-store-nomad hover:underline">{o.bill_no}</Link>
                {" "}· billed {o.billed}{o.days > 0 ? ` (${o.days} day${o.days === 1 ? "" : "s"} ago)` : " (today)"}
                {o.extra > 0 ? ` · ${money(o.extra)} ${o.extra_reason ?? ""}` : ""}
              </span>
            </span>
            <button onClick={() => handOver(o)} disabled={busy === o.item}
                    className="h-10 rounded-lg border border-indigo-300 bg-white px-4 text-sm font-semibold text-indigo-900 hover:bg-indigo-50 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-300">
              {busy === o.item ? "Saving…" : "Handed over"}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
