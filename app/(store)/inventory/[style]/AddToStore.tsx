"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";

// Managers: bring warehouse pieces of this product into the store's stock without
// printing (their stickers are already on).
export default function AddToStore({ sizes }: { sizes: { sku: string; size: string; warehouse: number }[] }) {
  const router = useRouter();
  const [n, setN] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const key = useRef<string | null>(null); // one id per add: a retry after a lost signal adds once
  const total = sizes.reduce((s, z) => s + (n[z.sku] ?? 0), 0);
  const pick = (next: Record<string, number>) => { key.current = null; setMsg(null); setN(next); };
  const set = (sku: string, v: number, max: number) => pick({ ...n, [sku]: Math.max(0, Math.min(max, v)) });

  async function add() {
    if (!total || busy) return;
    setBusy(true); setMsg(null);
    key.current ??= crypto.randomUUID();
    try {
      const r = await fetch("/api/inventory", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "add", id: key.current, lines: sizes.map((z) => ({ sku: z.sku, qty: n[z.sku] ?? 0 })) }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { setMsg({ ok: false, text: d.message || "Not added. Try again." }); return; }
      key.current = null;
      setN({});
      setMsg({ ok: true, text: `${d.pcs} piece${d.pcs === 1 ? "" : "s"} added to the store (${d.transfer_no}).` });
      router.refresh();
    } catch {
      setMsg({ ok: false, text: "No signal — press Add again when it is back. It can't be added twice." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-2xl border border-store-line bg-store-panel p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">Add warehouse pieces to the store</h2>
        <button type="button" onClick={() => pick(Object.fromEntries(sizes.map((z) => [z.sku, z.warehouse])))}
                className="h-10 rounded-lg px-3 text-sm font-medium text-store-nomad hover:bg-store-sunken">Pick all</button>
      </div>
      <p className="text-xs text-store-muted">For pieces already on the shelf with their stickers on. Printing stickers does this by itself.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {sizes.map((z) => {
          const v = n[z.sku] ?? 0;
          return (
            <div key={z.sku} className="flex items-center gap-1 rounded-xl border border-store-line p-1.5">
              <span className="px-2 text-sm"><b>{z.size}</b> <span className="text-xs text-store-muted">of {z.warehouse}</span></span>
              <button type="button" onClick={() => set(z.sku, v - 1, z.warehouse)} disabled={v === 0} aria-label={`One less ${z.size}`}
                      className="h-10 w-10 rounded-lg border border-store-line text-lg font-bold hover:bg-store-sunken disabled:opacity-30">−</button>
              <span className="w-8 text-center font-semibold tabular-nums">{v}</span>
              <button type="button" onClick={() => set(z.sku, v + 1, z.warehouse)} disabled={v >= z.warehouse} aria-label={`One more ${z.size}`}
                      className="h-10 w-10 rounded-lg border border-store-line text-lg font-bold hover:bg-store-sunken disabled:opacity-30">+</button>
            </div>
          );
        })}
      </div>
      <button type="button" onClick={add} disabled={!total || busy}
              className="mt-3 h-11 rounded-xl bg-store-nomad px-5 text-sm font-semibold text-white disabled:opacity-40 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-store-nomad/30">
        {busy ? "Adding…" : total ? `Add ${total} piece${total === 1 ? "" : "s"}` : "Add"}
      </button>
      {msg && <p role="status" className={`mt-3 rounded-lg border px-3 py-2 text-sm font-medium ${msg.ok ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-rose-300 bg-rose-50 text-rose-800"}`}>{msg.text}</p>}
    </section>
  );
}
