"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export default function UndoPrint({ id, pcs, what }: { id: string; pcs: number; what: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function undo() {
    if (!confirm(`Take ${pcs === 1 ? "this piece" : `these ${pcs} pieces`} out of the store's inventory?\n\n${what}\n\nThey go back to the warehouse stock.`)) return;
    setBusy(true);
    try {
      const r = await fetch("/api/inventory", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "undo", id }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) alert(d.message || "Could not undo it.");
      router.refresh();
    } catch {
      alert("No signal. Reload the page and check before trying again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <button onClick={undo} disabled={busy} className="h-9 rounded-lg border border-store-line px-3 text-xs font-semibold text-store-garnet hover:bg-store-sunken disabled:opacity-50">
      {busy ? "…" : "Undo"}
    </button>
  );
}
