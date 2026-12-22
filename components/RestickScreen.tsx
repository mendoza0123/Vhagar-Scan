"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { GridStyle, PrintRow, RestickBatch, RestickBatchRow, RestickSize, StoreLoc } from "@/lib/restick";

// QR re-stick: pick a product → count the pieces per size → Save (stock
// becomes the count, old codes retire, one fresh code per piece) → Print.
// Each saved re-stick can then be edited, voided (undone) or deleted.
// The SAME component lives in the POS (components/RestickScreen.tsx) and the
// IMS (components/restick/restick-screen.tsx); only the class strings in C
// differ. Change one, copy it to the other.
const C = {
  card: "rounded-2xl border border-slate-200 bg-white",
  muted: "text-slate-500",
  input: "w-full rounded-xl border border-slate-300 bg-white px-3 py-3 text-base outline-none focus:border-brand",
  primary: "rounded-xl bg-brand px-4 py-3 font-semibold text-white disabled:opacity-40",
  ghost: "rounded-xl border border-slate-300 bg-white px-4 py-3 font-semibold text-slate-700",
  chip: "rounded-lg border px-3 py-2 text-sm font-semibold",
  chipOn: "border-brand bg-brand text-white",
  chipOff: "border-slate-300 bg-white text-slate-700",
  up: "text-emerald-700",
  down: "text-rose-700",
  warn: "rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900",
  err: "rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-sm text-rose-800",
  ok: "rounded-2xl border border-emerald-300 bg-emerald-50 p-4",
  divide: "divide-y divide-slate-100",
  tile: "group overflow-hidden rounded-2xl border border-slate-200 bg-white text-left shadow-sm transition hover:border-brand",
  imgBox: "bg-slate-100",
  faint: "text-slate-300",
  sheet: "bg-white",
  rowHover: "hover:bg-slate-50",
  accent: "text-brand",
  sizeBox: "bg-slate-100 text-slate-800",
  step: "flex h-11 w-11 items-center justify-center rounded-xl border border-slate-300 bg-white text-xl font-bold text-slate-700 active:bg-slate-100 disabled:opacity-30",
  count: "h-11 w-14 rounded-xl border border-slate-300 bg-white text-center text-lg font-bold outline-none focus:border-brand",
  action: "rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700",
  danger: "rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-xs font-semibold text-rose-700",
  panel: "rounded-xl border border-slate-200 bg-slate-50 p-3",
};

type Design = { style_code: string; name: string; color: string | null; qty: number; restuck_at: string | null };
type Style = { style_code: string; name: string; color: string | null; sizes: RestickSize[]; batches: RestickBatchRow[] };
type Family = {
  family: string; qty: number; image: string | null; done: number;
  designs: (GridStyle & { design: string })[];
};
type RowMsg = { id: string; tone: "ok" | "err"; text: string; added?: string[]; removed?: string[] };

// "LIO LINEN 17" → family LIO LINEN, design 17 — the same rule as the IMS
// dashboard's Top sellers cards: the family is the leading words with no digits.
function splitFamily(name: string): { family: string; design: string } {
  const tokens = name.trim().split(/\s+/);
  let i = 0;
  while (i < tokens.length && !/\d/.test(tokens[i])) i++;
  const family = tokens.slice(0, i).join(" ") || name;
  return { family: family.toUpperCase(), design: tokens.slice(i).join(" ") || "—" };
}

const newId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (ch) =>
        (Number(ch) ^ (Math.random() * 16) >> (Number(ch) / 4)).toString(16));

// − [ n ] +  — tap + once per piece while counting, or type the number.
// "" means "not counted": the size keeps its IMS number (still re-stuck).
type Update = (prev: string) => string;
function Stepper({ value, onChange, label }: { value: string; onChange: (f: Update) => void; label: string }) {
  const n = value === "" ? null : Number(value);
  return (
    <div className="flex shrink-0 items-center gap-1.5">
      <button type="button" aria-label={`One less ${label}`} disabled={n == null || n <= 0}
              onClick={() => onChange((p) => (p === "" || Number(p) <= 0 ? p : String(Number(p) - 1)))} className={C.step}>−</button>
      <input
        value={value}
        onChange={(e) => { const v = e.target.value.replace(/[^\d]/g, "").slice(0, 3); onChange(() => v); }}
        inputMode="numeric"
        placeholder="—"
        aria-label={`Counted ${label}`}
        className={C.count}
      />
      <button type="button" aria-label={`One more ${label}`}
              onClick={() => onChange((p) => String(Math.min(999, (p === "" ? 0 : Number(p)) + 1)))} className={C.step}>+</button>
    </div>
  );
}

function DiffBadge({ was, now }: { was: number; now: number | null }) {
  if (now == null || !Number.isFinite(now)) return null;
  const d = now - was;
  if (d === 0) return <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700">✓ same</span>;
  return (
    <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${d > 0 ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"}`}>
      {d > 0 ? "+" : "−"}{Math.abs(d)}
    </span>
  );
}

export default function RestickScreen({
  source,
  printBase,
  printInNewTab,
  pin,
  staff,
  who,
}: {
  source: "ims" | "pos";
  printBase: string;          // print sheet URL; the batch id is appended
  printInNewTab?: boolean;
  pin?: string | null;        // POS only: the booth PIN the server checks
  staff?: string[];           // POS only: who is counting
  who?: string | null;        // IMS only: the logged-in name, for the print log
}) {
  const [q, setQ] = useState("");
  const [designs, setDesigns] = useState<Design[]>([]);
  const [style, setStyle] = useState<Style | null>(null);
  const [loading, setLoading] = useState(false);
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [rack, setRack] = useState<number | null>(null);
  const [remark, setRemark] = useState("");
  const [batchId, setBatchId] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<RestickBatch | null>(null);
  const [recent, setRecent] = useState<RestickBatchRow[]>([]);
  const [prog, setProg] = useState<{ done: number; total: number } | null>(null);
  const [by, setBy] = useState("");
  const [grid, setGrid] = useState<GridStyle[]>([]);
  const [family, setFamily] = useState<Family | null>(null);
  // editing a saved re-stick
  const [editing, setEditing] = useState<RestickBatch | null>(null);
  const [editCounts, setEditCounts] = useState<Record<string, string>>({});
  const [editRack, setEditRack] = useState<number | null>(null);
  const [editRemark, setEditRemark] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rowMsg, setRowMsg] = useState<RowMsg | null>(null);
  const [prints, setPrints] = useState<PrintRow[]>([]);
  const [stores, setStores] = useState<StoreLoc[]>([]);
  // an opened product that was re-stuck before: "choose" asks first, "add" edits its
  // latest re-stick (only new pieces get stickers), "count" is a whole new re-stick
  const [mode, setMode] = useState<"choose" | "add" | "count">("count");

  const BY_KEY = "vhagar.restick.by";
  useEffect(() => { try { setBy(localStorage.getItem(BY_KEY) || ""); } catch { /* blocked */ } }, []);

  const loadRecent = useCallback(() => {
    fetch("/api/restick", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        if (d?.error) { setError(d.message); return; }
        setRecent(d.batches || []);
        setProg(d.progress || null);
        setPrints(d.prints || []);
        setStores(d.stores || []);
      })
      .catch(() => { /* offline: keep what we have */ });
  }, []);
  useEffect(loadRecent, [loadRecent]);

  const loadGrid = useCallback(() => {
    fetch("/api/restick?grid=1", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => { if (Array.isArray(d?.styles)) setGrid(d.styles); })
      .catch(() => { /* offline: keep what we have */ });
  }, []);
  useEffect(loadGrid, [loadGrid]);

  // most pieces first — the biggest piles are the most work
  const families = useMemo<Family[]>(() => {
    const m = new Map<string, Family>();
    for (const g of grid) {
      const { family, design } = splitFamily(g.name);
      const f = m.get(family) || { family, qty: 0, image: null, done: 0, designs: [] };
      f.qty += g.qty;
      if (g.restuck) f.done++;
      if (!f.image && g.image) f.image = g.image;
      f.designs.push({ ...g, design });
      m.set(family, f);
    }
    const out = Array.from(m.values());
    out.forEach((f) => f.designs.sort((a, b) => b.qty - a.qty));
    return out.sort((a, b) => b.qty - a.qty);
  }, [grid]);

  // search designs as the coordinator types
  useEffect(() => {
    const s = q.trim();
    if (s.length < 2) { setDesigns([]); return; }
    const t = setTimeout(() => {
      fetch(`/api/restick?q=${encodeURIComponent(s)}`, { cache: "no-store" })
        .then((r) => r.json())
        .then((d) => setDesigns(d.designs || []))
        .catch(() => setError("No signal — couldn't search."));
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  const loadStyle = useCallback(async (code: string, keepCounts: boolean) => {
    setLoading(true);
    try {
      const r = await fetch(`/api/restick?style=${encodeURIComponent(code)}`, { cache: "no-store" });
      const d = await r.json();
      if (!r.ok) { setError(d?.message || "Couldn't load that product."); return; }
      setStyle(d);
      if (!keepCounts) {
        setCounts({}); setRack(null); setRemark(""); setBatchId(newId()); setSaved(null);
        setEditing(null); setRowMsg(null);
        setMode((d.batches || []).some((b: RestickBatchRow) => !b.voided_at) ? "choose" : "count");
      }
    } catch {
      setError("No signal — couldn't load that product. Try again.");
    } finally {
      setLoading(false);
    }
  }, []);

  const open = (code: string) => { setError(null); setQ(""); setDesigns([]); setFamily(null); loadStyle(code, false); };
  const closeStyle = () => { setStyle(null); setCounts({}); setSaved(null); setError(null); setEditing(null); };
  const refreshAll = () => { loadRecent(); loadGrid(); if (style) loadStyle(style.style_code, true); };

  // A re-stick covers the WHOLE product: every size with stock (or codes) is
  // saved and gets fresh stickers. A size left at — keeps its IMS number, so
  // the coordinator only changes the sizes whose count differs.
  const lines = useMemo(
    () => (style?.sizes || [])
      .map((s) => { const v = (counts[s.sku] ?? "").trim(); return { s, typed: v !== "", n: v === "" ? s.qty : Number(v) }; })
      .filter((l) => l.typed || l.s.qty > 0 || l.s.codes > 0),
    [style, counts]
  );
  const pieces = lines.reduce((a, l) => a + l.n, 0);
  const badCount = lines.some((l) => !Number.isInteger(l.n) || l.n < 0 || l.n > 999);
  // the product's latest re-stick still in force (batches come newest first), and
  // how many pieces carry a working sticker now — a new re-stick replaces them all
  const latest = useMemo(() => style?.batches.find((b) => !b.voided_at) ?? null, [style]);
  const onPieces = (style?.sizes || []).reduce((a, s) => a + s.codes, 0);
  // v32: adding to the product's latest re-stick also offers the sizes it didn't
  // count (no stock that day), so a found piece of one never needs a whole count
  const extraSizes = editing && style && latest && editing.id === latest.id && editing.style_code === style.style_code
    ? style.sizes.filter((s) => !editing.lines.some((l) => l.sku === s.sku))
    : [];

  // POS writes need the PIN and a name; the IMS knows who is logged in
  const posReady = () => {
    if (source !== "pos") return true;
    if (!pin) { setError("Open Admin and enter the PIN first."); return false; }
    if (!by) { setError("Pick who is counting (top of the screen)."); return false; }
    return true;
  };

  async function save() {
    if (!style || lines.length === 0 || badCount || saved || !posReady()) return;
    const diffs = lines
      .filter(({ s, n }) => n !== s.qty)
      .map(({ s, n }) => `${s.size}: ${s.qty} → ${n} (${n > s.qty ? "+" : ""}${n - s.qty})`);
    const boxCuts = lines
      .map(({ s, n }) => ({ s, over: s.boxes.reduce((a, b) => a + b.qty, 0) - n }))
      .filter(({ over }) => over > 0)
      .map(({ s, over }) => `${s.size}: ${over} taken off the box list`);
    if (!confirm(
      (diffs.length ? `Set IMS stock to your count?\n\n${diffs.join("\n")}\n\n` : "Every size is the same as IMS.\n\n") +
      `New stickers for all ${pieces} piece${pieces === 1 ? "" : "s"} of ${style.name}: ` +
      lines.map(({ s, n }) => `${s.size} ${n}`).join(" · ") +
      (onPieces > 0 ? `\n\nThe ${onPieces} sticker number${onPieces === 1 ? "" : "s"} in use now stop working — peel every old sticker and stick the new ones.` : "") +
      (boxCuts.length ? `\n\nBoxes list more than you counted:\n${boxCuts.join("\n")}` : "")
    )) return;

    setSaving(true);
    setError(null);
    try {
      const r = await fetch("/api/restick", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: batchId, style: style.style_code, rack, remark,
          lines: lines.map(({ s, n }) => ({ sku: s.sku, counted: n, seen: s.qty })),
          pin, by,
        }),
      });
      const d = await r.json().catch(() => ({}));
      if (r.status === 409) {
        // someone sold or re-stuck a size meanwhile: show the new numbers, keep the counts
        setError(d.message || "Stock changed while you were counting — check the sizes again.");
        await loadStyle(style.style_code, true);
        return;
      }
      if (!r.ok) { setError(d.message || "Not saved. Try again."); return; }
      setSaved(d);
     
      setCounts({});
      loadRecent();
      loadGrid();
      loadStyle(style.style_code, true);
    } catch {
      // same batch id on the next tap, so a save that did land isn't doubled
      setError("Not saved — no signal. Your counts are kept; tap Save again.");
    } finally {
      setSaving(false);
    }
  }

  // ---- edit / void / delete a saved re-stick ----
  async function startEdit(id: string) {
    setRowMsg(null);
    setBusyId(id);
    try {
      const r = await fetch(`/api/restick/${id}`, { cache: "no-store" });
      const d = await r.json();
      if (!r.ok) { setRowMsg({ id, tone: "err", text: d?.message || "Couldn't open it." }); return; }
      setEditing(d);
      setEditCounts(Object.fromEntries((d as RestickBatch).lines.map((l) => [l.sku, String(l.counted)])));
      setEditRack(d.rack);
      setEditRemark(d.remark || "");
    } catch {
      setRowMsg({ id, tone: "err", text: "No signal — try again." });
    } finally {
      setBusyId(null);
    }
  }

  async function saveEdit() {
    if (!editing || !posReady()) return;
    const changed = editing.lines.filter((l) => editCounts[l.sku] !== "" && Number(editCounts[l.sku]) !== l.counted);
    const extraVal = (s: RestickSize) => editCounts[s.sku] ?? String(s.qty);
    const extraChanged = extraSizes.filter((s) => Number(extraVal(s)) !== s.qty);
    if (editing.lines.some((l) => !/^\d{1,3}$/.test(editCounts[l.sku] ?? "")) || extraSizes.some((s) => !/^\d{1,3}$/.test(extraVal(s)))) {
      setRowMsg({ id: editing.id, tone: "err", text: "Every size needs a count from 0 to 999." });
      return;
    }
    const diffs = [
      ...changed.map((l) => `${l.size}: ${l.counted} → ${editCounts[l.sku]}`),
      ...extraChanged.map((s) => `${s.size}: ${s.qty} → ${extraVal(s)} (size added to this re-stick)`),
    ];
    if (diffs.length && !confirm(
      `Change the count?\n\n${diffs.join("\n")}\n\n` +
      "Stock moves by the difference. Extra pieces get new stickers — the stickers already on the pieces keep working. " +
      "Fewer pieces: the last codes retire (you'll be told which stickers to peel)."
    )) return;
    setBusyId(editing.id);
    try {
      const r = await fetch(`/api/restick/${editing.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rack: editRack, remark: editRemark,
          lines: [
            ...changed.map((l) => ({ sku: l.sku, counted: Number(editCounts[l.sku]) })),
            ...extraChanged.map((s) => ({ sku: s.sku, counted: Number(extraVal(s)), seen: s.qty })),
          ],
          pin, by,
        }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        setRowMsg({ id: editing.id, tone: "err", text: d.message || "Not saved. Try again." });
        if (r.status === 409) refreshAll();  // show the stock as it is now; the panel and its counts stay
        return;
      }
      setRowMsg({ id: editing.id, tone: "ok", text: "Saved.", added: d.added || [], removed: d.removed || [] });
      setEditing(null);
      refreshAll();
    } catch {
      setRowMsg({ id: editing.id, tone: "err", text: "No signal — not saved. Try again." });
    } finally {
      setBusyId(null);
    }
  }

  // Move a re-stick's pieces from the warehouse to a store, its new stickers first
  async function moveOne(id: string, name: string, pcs: number, store: StoreLoc) {
    if (!posReady()) return;
    if (!confirm(`Move ${pcs} piece${pcs === 1 ? "" : "s"} of ${name} from the warehouse to ${store.name}?`)) return;
    setBusyId(id);
    setRowMsg(null);
    try {
      const r = await fetch(`/api/restick/${id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "move", to: store.code, pin, by }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { setRowMsg({ id, tone: "err", text: d.message || "Not moved. Try again." }); return; }
      refreshAll();
    } catch {
      // the move's id is the re-stick's id: tapping again can't move it twice
      setRowMsg({ id, tone: "err", text: "No signal — not sure it moved. Tap Move again; it won't move twice." });
    } finally {
      setBusyId(null);
    }
  }

  async function voidOne(b: RestickBatchRow) {
    if (!posReady()) return;
    if (!confirm(
      `Void the re-stick of ${b.name} ${b.style_code} (${b.sizes})?\n\n` +
      "Stock goes back to what IMS had before, its codes retire and the old codes it replaced come back. " +
      "It stays in this list, marked voided."
    )) return;
    setBusyId(b.id);
    setRowMsg(null);
    try {
      const r = await fetch(`/api/restick/${b.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "void", pin, by }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { setRowMsg({ id: b.id, tone: "err", text: d.message || "Not voided. Try again." }); return; }
      setRowMsg({ id: b.id, tone: "ok", text: "Voided — stock and codes are back as before. Peel its stickers." });
      if (editing?.id === b.id) setEditing(null);
      refreshAll();
    } catch {
      setRowMsg({ id: b.id, tone: "err", text: "No signal — not voided. Try again." });
    } finally {
      setBusyId(null);
    }
  }

  async function deleteOne(b: RestickBatchRow) {
    if (!posReady()) return;
    if (!confirm(
      `Delete the re-stick of ${b.name} ${b.style_code} (${b.sizes})?\n\n` +
      (b.voided_at ? "It is already voided; this removes it from the list." :
        "It is undone first (stock and codes back as before), then removed from the list.") +
      " The stock history keeps a note of it."
    )) return;
    setBusyId(b.id);
    setRowMsg(null);
    try {
      const r = await fetch(`/api/restick/${b.id}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin, by }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { setRowMsg({ id: b.id, tone: "err", text: d.message || "Not deleted. Try again." }); return; }
      if (editing?.id === b.id) setEditing(null);
      refreshAll();
    } catch {
      setRowMsg({ id: b.id, tone: "err", text: "No signal — not deleted. Try again." });
    } finally {
      setBusyId(null);
    }
  }

  // &by= names the printer in the print log (the POS sheet can't see an IMS login)
  const printer = by || who || "";
  const printLink = (id: string, label: string, cls: string, codes?: string[]) => (
    <a href={printBase + id + (codes?.length ? `&codes=${encodeURIComponent(codes.join(","))}` : "") +
             (printer ? `&by=${encodeURIComponent(printer)}` : "")}
       target={printInNewTab ? "_blank" : undefined} rel="noreferrer" className={cls}>
      {label}
    </a>
  );

  const box = "max-h-[65vh] overflow-y-auto overscroll-contain";
  const printsBlock = (
    <div className="min-w-0">
      <h3 className={`mb-2 text-xs font-semibold uppercase ${C.muted}`}>Sticker print log</h3>
      {prints.length === 0 && <p className={`${C.card} px-4 py-3 text-sm ${C.muted}`}>Nothing printed yet. Every print of a sticker sheet shows here.</p>}
      {prints.length > 0 && <ul className={`${C.card} ${C.divide} ${box}`}>
        {prints.map((p) => (
          <li key={p.id} className="flex items-start gap-3 px-4 py-2.5 text-sm">
            <span className="min-w-0 flex-1">
              <span className="block truncate font-semibold">{p.what}</span>
              <span className={`block text-xs ${C.muted}`}>{p.at} · {p.printed_by || "—"}{p.restick_id ? " · re-stick" : ""}</span>
              {p.added > 0 && <span className={`block text-xs font-semibold ${C.up}`}>{p.added} pcs added to {p.to_name}</span>}
              {p.opening && !p.undone && <span className={`block text-xs ${C.muted}`}>In {p.to_name}&apos;s opening stock</span>}
              {p.undone && <span className={`block text-xs ${C.muted}`}>Put back in the warehouse</span>}
            </span>
            <span className="shrink-0 font-bold tabular-nums">{p.labels} <span className={`text-xs font-normal ${C.muted}`}>stickers</span></span>
          </li>
        ))}
      </ul>}
    </div>
  );

  // what an edit / void / move of one re-stick answered (with the codes to print or peel)
  const msgBlock = (b: { id: string }) => {
    const msg = rowMsg?.id === b.id ? rowMsg : null;
    if (!msg) return null;
    return (
      <div className={msg.tone === "err" ? C.err : C.warn}>
        <p>{msg.text}</p>
        {msg.added && msg.added.length > 0 && (
          <p className="mt-1">
            {msg.added.length} new sticker{msg.added.length === 1 ? "" : "s"} (<span className="font-mono">{msg.added.join(", ")}</span>) —{" "}
            {printLink(b.id, "print just these", "font-semibold underline", msg.added)}
          </p>
        )}
        {msg.removed && msg.removed.length > 0 && (
          <p className="mt-1">Peel these stickers: <span className="font-mono">{msg.removed.join(", ")}</span></p>
        )}
      </div>
    );
  };

  // Add / remove pieces of a saved re-stick: counts move by the difference, so only
  // the extra pieces get new stickers and the ones already stuck keep working
  const editPanel = (busy: boolean) => editing && (
    <div className={`${C.panel} space-y-3`}>
      <ul className={C.divide}>
        {editing.lines.map((l) => {
          const v = editCounts[l.sku] ?? "";
          return (
            <li key={l.sku} className="flex items-center gap-3 py-2">
              <span className={`flex h-11 w-12 shrink-0 items-center justify-center rounded-lg font-bold ${C.sizeBox}`}>{l.size}</span>
              <span className="min-w-0 flex-1 text-xs">
                <span className="flex flex-wrap items-center gap-2">
                  <span className={C.muted}>counted</span> <b className="text-sm">{l.counted}</b>
                  <DiffBadge was={l.counted} now={v === "" ? null : Number(v)} />
                </span>
                <span className={`block ${C.muted}`}>IMS had {l.ims_qty} before</span>
              </span>
              <Stepper value={v} label={l.size} onChange={(f) => setEditCounts((c) => ({ ...c, [l.sku]: f(c[l.sku] ?? "") }))} />
            </li>
          );
        })}
        {/* v32: sizes this re-stick didn't count (no stock that day) — found pieces go here too */}
        {extraSizes.map((s) => {
          const v = editCounts[s.sku] ?? String(s.qty);
          return (
            <li key={s.sku} className="flex items-center gap-3 py-2">
              <span className={`flex h-11 w-12 shrink-0 items-center justify-center rounded-lg font-bold ${C.sizeBox}`}>{s.size}</span>
              <span className="min-w-0 flex-1 text-xs">
                <span className="flex flex-wrap items-center gap-2">
                  <span className={C.muted}>now</span> <b className="text-sm">{s.qty}</b>
                  <DiffBadge was={s.qty} now={v === "" ? null : Number(v)} />
                </span>
                <span className={`block ${C.muted}`}>Not in this re-stick yet</span>
              </span>
              <Stepper value={v} label={s.size} onChange={(f) => setEditCounts((c) => ({ ...c, [s.sku]: f(c[s.sku] ?? String(s.qty)) }))} />
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap gap-2">
        {[null, 1, 2, 3, 4, 5].map((r) => (
          <button key={r ?? 0} onClick={() => setEditRack(r)} className={`${C.chip} ${editRack === r ? C.chipOn : C.chipOff}`}>
            {r == null ? "No rack" : `Rack ${r}`}
          </button>
        ))}
      </div>
      <input value={editRemark} onChange={(e) => setEditRemark(e.target.value)} maxLength={200}
             placeholder="Remark (optional)" className={C.input} />
      <div className="flex gap-2">
        <button onClick={saveEdit} disabled={busy} className={`${C.primary} flex-1`}>{busy ? "Saving…" : "Save changes"}</button>
        <button onClick={() => setEditing(null)} className={`${C.ghost} flex-1`}>Cancel</button>
      </div>
    </div>
  );

  // the re-stick being added to at the top of an opened product: its panel and
  // messages show there, not a second time in the list below
  const topId = style && mode === "add" ? latest?.id ?? null : null;

  const recentBlock = recent.length > 0 && (
    <div className="min-w-0">
      <h3 className={`mb-2 text-xs font-semibold uppercase ${C.muted}`}>Recent re-sticks</h3>
      <ul className={`${C.card} ${C.divide} ${box}`}>
        {recent.map((b) => {
          const voided = !!b.voided_at;
          const busy = busyId === b.id;
          const atTop = b.id === topId;
          return (
            <li key={b.id} className="space-y-2 px-4 py-3 text-sm">
              <div className="flex items-start gap-3">
                <span className={`min-w-0 flex-1 ${voided ? "opacity-60" : ""}`}>
                  <span className={`block truncate font-semibold ${voided ? "line-through" : ""}`}>
                    {b.name} <span className={`font-normal ${C.muted}`}>· <span className="font-mono">{b.style_code}</span> · {b.pcs} pcs</span>
                  </span>
                  <span className={`block text-xs ${C.muted}`}>
                    {b.at} · {b.created_by || "—"} · {b.source.toUpperCase()}{b.rack ? ` · Rack ${b.rack}` : ""}
                  </span>
                  <span className={`block text-xs ${C.muted}`}>{b.sizes}{b.remark ? ` · “${b.remark}”` : ""}</span>
                  {voided && <span className={`block text-xs font-semibold ${C.down}`}>Voided {b.voided_at}{b.voided_by ? ` by ${b.voided_by}` : ""}</span>}
                  {!voided && (
                    b.live === 0 ? <span className={`block text-xs ${C.muted}`}>Nothing left to print — sold or re-stuck again</span>
                    : b.printed_at ? <span className={`block text-xs font-semibold ${C.up}`}>Printed {b.prints > 1 ? `${b.prints}× · last ` : ""}{b.printed_at}</span>
                    : <span className="block text-xs font-semibold text-amber-700">Not printed yet</span>
                  )}
                  {!voided && b.live > 0 && b.main === 0 && <span className={`block text-xs font-semibold ${C.up}`}>In {b.moved_to ?? stores[0]?.name ?? "the store"}{b.moved_no ? ` · ${b.moved_no}` : ""}</span>}
                </span>
                {!voided && b.live > 0 && printLink(b.id, b.printed_at ? "Reprint" : "Print", `${b.printed_at ? C.ghost : C.primary} shrink-0 px-3 py-2 text-sm`)}
              </div>

              <div className="flex flex-wrap gap-2">
                {!voided && !atTop && (
                  <button onClick={() => (editing?.id === b.id ? setEditing(null) : startEdit(b.id))} disabled={busy} className={C.action}>
                    {editing?.id === b.id ? "Close" : "Add / remove pieces"}
                  </button>
                )}
                {!voided && <button onClick={() => voidOne(b)} disabled={busy} className={C.action}>Void</button>}
                {!voided && !b.moved_no && b.main > 0 && stores.map((st) => (
                  <button key={st.code} onClick={() => moveOne(b.id, b.name, b.main, st)} disabled={busy} className={C.action}>
                    Move to {st.name}
                  </button>
                ))}
                <button onClick={() => deleteOne(b)} disabled={busy} className={C.danger}>Delete</button>
                {busy && <span className={`self-center text-xs ${C.muted}`}>Working…</span>}
              </div>

              {!atTop && msgBlock(b)}
              {!atTop && editing?.id === b.id && editPanel(busy)}
            </li>
          );
        })}
      </ul>
    </div>
  );

  return (
    <div className="space-y-4">
      {prog && (
        <p className={`text-sm ${C.muted}`}>
          <b className="text-base">{prog.done}</b> of {prog.total} products re-stuck
        </p>
      )}

      {source === "pos" && (
        <div className={`${C.card} p-3`}>
          <label className={`mb-1 block text-xs font-semibold uppercase ${C.muted}`}>Who is counting</label>
          <div className="flex flex-wrap gap-2">
            {(staff || []).map((n) => (
              <button
                key={n}
                onClick={() => { setBy(n); try { localStorage.setItem(BY_KEY, n); } catch { /* blocked */ } }}
                className={`${C.chip} ${by === n ? C.chipOn : C.chipOff}`}
              >
                {n}
              </button>
            ))}
          </div>
        </div>
      )}

      {!style && (
        <div className="space-y-2">
          {/* a scanner types the tag's code + Enter: when that finds one design, open it */}
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const s = q.trim();
              if (s.length < 2) return;
              try {
                const d = await (await fetch(`/api/restick?q=${encodeURIComponent(s)}`, { cache: "no-store" })).json();
                if (d.designs?.length === 1) open(d.designs[0].style_code);
              } catch { /* no signal: the list below still works */ }
            }}
          >
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              enterKeyHint="search"
              placeholder="Search, or scan a tag…"
              className={C.input}
              autoFocus
            />
          </form>
          {designs.length > 0 && (
            <ul className={`${C.card} ${C.divide}`}>
              {designs.map((d) => (
                <li key={d.style_code}>
                  <button onClick={() => open(d.style_code)} className="flex w-full items-center gap-3 px-4 py-3 text-left">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold">{d.name}</span>
                      <span className={`font-mono text-xs ${C.muted}`}>{d.style_code} · {d.qty} pcs in IMS</span>
                    </span>
                    {d.restuck_at && <span className={`shrink-0 text-xs font-semibold ${C.up}`}>✓ {d.restuck_at}</span>}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {error && <p className={C.err}>{error}</p>}

      {!style && q.trim().length < 2 && (
        <div className="grid max-w-6xl grid-cols-[repeat(auto-fit,minmax(min(100%,26rem),1fr))] items-start gap-4">
          {recentBlock}
          {printsBlock}
        </div>
      )}

      {!style && q.trim().length < 2 && families.length > 0 && (
        <div className={C.card}>
          <p className="border-b px-4 py-2 text-sm font-semibold">
            Products <span className={`font-normal ${C.muted}`}>· tap a product for its designs</span>
          </p>
          <div className="grid grid-cols-2 gap-3 p-3 sm:grid-cols-3 xl:grid-cols-5">
            {families.map((f) => {
              const all = f.done === f.designs.length;
              return (
                <button key={f.family} onClick={() => setFamily(f)} className={C.tile}>
                  <div className={`relative flex h-24 items-center justify-center overflow-hidden ${C.imgBox}`}>
                    {f.image ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={f.image} alt={f.family} referrerPolicy="no-referrer" loading="lazy"
                           className="h-full w-full object-cover transition group-hover:scale-105" />
                    ) : (
                      <span className={`text-3xl font-bold ${C.faint}`}>{f.family[0]}</span>
                    )}
                    <span className={`absolute left-1.5 top-1.5 rounded-md px-1.5 py-0.5 text-[10px] font-bold text-white ${all ? "bg-emerald-600" : "bg-black/60"}`}>
                      {all ? "✓ done" : `${f.done}/${f.designs.length}`}
                    </span>
                  </div>
                  <div className="p-3">
                    <p className="truncate text-sm font-semibold">{f.family}</p>
                    <p className={`text-xs ${C.muted}`}>
                      {f.designs.length} design{f.designs.length === 1 ? "" : "s"} · {f.qty} pcs
                    </p>
                    <p className={`text-sm font-bold ${all ? C.up : ""}`}>
                      {all ? "All re-stuck" : f.done ? `${f.done} of ${f.designs.length} re-stuck` : "Not started"}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {family && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-6" onClick={() => setFamily(null)}>
          <div className={`max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-t-2xl p-5 shadow-xl sm:rounded-2xl ${C.sheet}`} onClick={(e) => e.stopPropagation()}>
            <div className="mb-3 flex items-center justify-between">
              <div>
                <h2 className="text-lg font-semibold">{family.family}</h2>
                <p className={`text-sm ${C.muted}`}>{family.qty} pcs · {family.done} of {family.designs.length} re-stuck</p>
              </div>
              <button onClick={() => setFamily(null)} className={`${C.ghost} px-3 py-1.5 text-sm`}>✕ Close</button>
            </div>
            <p className={`mb-1 text-xs ${C.muted}`}>Tap a design to count it.</p>
            <ul className={C.divide}>
              {family.designs.map((d) => (
                <li key={d.style_code}>
                  <button onClick={() => open(d.style_code)} className={`flex w-full items-center gap-3 rounded-lg py-2.5 text-left transition ${C.rowHover}`}>
                    <div className={`flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-lg ${C.imgBox}`}>
                      {d.image ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={d.image} alt={d.name} referrerPolicy="no-referrer" loading="lazy" className="h-full w-full object-cover" />
                      ) : (
                        <span className={`text-sm font-bold ${C.faint}`}>{d.design[0]}</span>
                      )}
                    </div>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">
                        {family.family} <span className={C.accent}>{d.design}</span>
                      </span>
                      <span className={`text-xs ${C.muted}`}>{d.qty} pc{d.qty === 1 ? "" : "s"} · {d.style_code}</span>
                    </span>
                    <span className={`shrink-0 text-xs font-semibold ${d.restuck ? C.up : C.muted}`}>{d.restuck ? "✓ re-stuck" : "count ›"}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {style && (
        <div className={`${C.card} max-w-2xl space-y-4 p-4`}>
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold">{style.name}</h2>
              <p className={`font-mono text-xs ${C.muted}`}>{style.style_code}{style.color ? ` · ${style.color}` : ""}</p>
            </div>
            <button onClick={closeStyle} className={`${C.ghost} px-3 py-1.5 text-sm`}>← Products</button>
          </div>

          {/* re-stuck before: found pieces are added to that re-stick, not a new one */}
          {mode === "choose" && latest && (
            <div className="space-y-3">
              <p className="text-sm">
                Re-stuck on <b>{latest.at}</b>{latest.created_by ? ` by ${latest.created_by}` : ""} · {latest.sizes}.
                {onPieces > 0 && <> {onPieces} piece{onPieces === 1 ? " has a sticker number" : "s have sticker numbers"} now.</>}
              </p>
              <button onClick={() => { setMode("add"); startEdit(latest.id); }} className={`${C.primary} block w-full text-left`}>
                <span className="block">Found more pieces? Add pieces</span>
                <span className="block text-sm font-normal opacity-90">Only the new pieces get stickers. The stickers already on the pieces keep working.</span>
              </button>
              <button onClick={() => setMode("count")} className={`${C.ghost} block w-full text-left`}>
                <span className="block">Count the whole product again</span>
                <span className={`block text-sm font-normal ${C.muted}`}>
                  Every piece gets a new sticker{onPieces > 0 ? `; the ${onPieces} sticker number${onPieces === 1 ? "" : "s"} in use now stop working` : ""}.
                </span>
              </button>
            </div>
          )}

          {mode === "add" && latest && (
            <div className="space-y-3">
              <div>
                <p className="font-semibold">Add / remove pieces</p>
                <p className={`text-xs ${C.muted}`}>
                  Set each size to how many pieces there are now. Extra pieces get new stickers; the stickers already on the
                  pieces keep working. Sizes this re-stick didn&apos;t count are at the bottom — add found pieces there the same way.
                </p>
              </div>
              {editing?.id === latest.id ? editPanel(busyId === latest.id)
                : busyId === latest.id ? <p className={`text-sm ${C.muted}`}>Opening…</p> : null}
              {msgBlock(latest)}
              <div className="flex gap-2">
                {editing?.id !== latest.id && rowMsg?.id === latest.id && rowMsg.tone === "ok" && (
                  <button onClick={closeStyle} className={`${C.ghost} flex-1`}>Next product</button>
                )}
                <button onClick={() => { setEditing(null); setRowMsg(null); setMode("choose"); }} className={`${C.ghost} flex-1`}>← Back</button>
              </div>
            </div>
          )}

          {mode === "count" && (<>
          {latest && onPieces > 0 && !saved && (
            <p className={C.warn}>
              <b>Every sticker of this product is replaced.</b> The {onPieces} sticker number{onPieces === 1 ? "" : "s"} in use
              stop{onPieces === 1 ? "s" : ""} working — peel every old sticker after printing. Only found extra pieces?{" "}
              <button onClick={() => { setMode("add"); startEdit(latest.id); }} className="font-semibold underline">Add pieces instead</button>
            </p>
          )}

          <p className={`text-xs ${C.muted}`}>
            Count every piece of a size — boxes and display included. Tap + once per piece, or type the number.
            A size left at — keeps its IMS number. Every piece of the product gets a new sticker.
          </p>

          <ul className={C.divide}>
            {style.sizes.map((s) => {
              const v = counts[s.sku] ?? "";
              const boxed = s.boxes.reduce((a, b) => a + b.qty, 0);
              return (
                <li key={s.sku} className="flex items-center gap-3 py-3">
                  <span className={`flex h-11 w-12 shrink-0 items-center justify-center rounded-lg font-bold ${C.sizeBox}`}>{s.size}</span>
                  <div className="min-w-0 flex-1 text-sm">
                    <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className={C.muted}>IMS</span>
                      <b className="text-base">{s.qty}</b>
                      <DiffBadge was={s.qty} now={v === "" ? null : Number(v)} />
                      {v === "" && (s.qty > 0 || s.codes > 0) && <span className={`text-xs ${C.muted}`}>stays {s.qty}</span>}
                    </p>
                    {s.last_at && <p className={`text-xs ${C.up}`}>✓ re-stuck {s.last_at}</p>}
                    {s.locs.some((l) => l.loc !== "MAIN") && (
                      <p className={`text-xs font-semibold ${C.accent}`}>{s.locs.map((l) => `${l.name} ${l.qty}`).join(" · ")}</p>
                    )}
                    {boxed > 0 && <p className={`truncate text-xs ${C.muted}`}>{s.boxes.map((b) => `${b.box} ${b.qty}`).join(" · ")}</p>}
                    {s.last_at && s.codes !== s.qty && (
                      <p className="text-xs font-semibold text-amber-700">⚠ {s.codes} codes for {s.qty} pcs — re-stick again</p>
                    )}
                  </div>
                  <Stepper value={v} label={s.size} onChange={(f) => setCounts((c) => ({ ...c, [s.sku]: f(c[s.sku] ?? "") }))} />
                </li>
              );
            })}
          </ul>

          <div>
            <label className={`mb-1 block text-xs font-semibold uppercase ${C.muted}`}>In store (optional)</label>
            <div className="flex flex-wrap gap-2">
              {[null, 1, 2, 3, 4, 5].map((r) => (
                <button key={r ?? 0} onClick={() => setRack(r)} className={`${C.chip} ${rack === r ? C.chipOn : C.chipOff}`}>
                  {r == null ? "No rack" : `Rack ${r}`}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label className={`mb-1 block text-xs font-semibold uppercase ${C.muted}`}>Remark (optional)</label>
            <input value={remark} onChange={(e) => setRemark(e.target.value)} maxLength={200} className={C.input} />
          </div>

          <button onClick={save} disabled={saving || loading || lines.length === 0 || badCount || !!saved} className={`${C.primary} w-full`}>
            {saving ? "Saving…" : saved ? "Saved — print the labels below" : lines.length === 0 ? "No stock — count a size to start"
              : `Save all ${pieces} piece${pieces === 1 ? "" : "s"} & make labels`}
          </button>

          {saved && (
            <div className={`${C.ok} space-y-3`}>
              <p className="font-semibold">
                Saved — {saved.codes.length} new code{saved.codes.length === 1 ? "" : "s"}
                {saved.rack ? ` · Rack ${saved.rack}` : ""}
              </p>
              <ul className="text-sm">
                {saved.lines.map((l) => (
                  <li key={l.sku}>
                    {l.size}: {l.ims_qty === l.counted ? `${l.counted} (no change)` : `${l.ims_qty} → ${l.counted}`}
                    {l.retired ? ` · ${l.retired} old code${l.retired === 1 ? "" : "s"} retired` : ""}
                  </li>
                ))}
              </ul>
              <div className="flex gap-2">
                {saved.codes.length > 0 && printLink(saved.id, "Print labels", `${C.primary} flex-1 text-center`)}
                <button onClick={closeStyle} className={`${C.ghost} flex-1`}>Next product</button>
              </div>
              {saved.codes.length > 0 && stores.length > 0 && (
                <p className={`text-sm ${C.muted}`}>Printing the labels adds these {saved.codes.length} pcs to {stores[0].name}&apos;s inventory.</p>
              )}
            </div>
          )}
          </>)}
        </div>
      )}

      {style && <div className="max-w-2xl">{recentBlock}</div>}
    </div>
  );
}
