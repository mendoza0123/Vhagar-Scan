"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { matchesType, type ProductType } from "@/lib/product-type";
import { PIN_KEY } from "@/lib/staff";
import type { RestickBatch } from "@/lib/restick";
import { RetailTag, type Bar, type TagRow } from "./retail-tag";

type StockRow = {
  variant_sku: string;
  style_code: string;
  name: string;
  color: string | null;
  size: string;
  price: number;
  needs_price: boolean;
  qty_on_hand: number;
  category: string | null;
};

type MediaMode = "roll" | "a4";
type QtyMode = "perPiece" | "perSku" | "custom";

// A print waiting for its answer ("did the stickers come out?"). Kept in the browser
// until answered, so closing the tab doesn't lose it: it is asked again next time.
type PendingPrint = {
  print_id: string; restick_id: string | null; style_code: string | null; what: string; labels: number;
  by: string | null; lines: { sku: string; n: number; codes: string[] }[];
};
const PENDING_KEY = "vhagar.print.pending";

const PAD_MM = 1.4; // internal padding; keeps content off the Endura edge dead-zone
const SOFT_CAP = 250; // confirm before spooling a run bigger than this

// ---- build the runtime stylesheet that maps the layout to the physical media ----
function buildPrintCss(o: {
  mediaMode: MediaMode;
  labelW: number;
  labelH: number;
  qrMM: number;
  basePt: number;
  a4Cols: number;
  a4Gap: number;
  a4Margin: number;
  showBorder: boolean;
}) {
  const { mediaMode, labelW, labelH, qrMM, basePt, a4Cols, a4Gap, a4Margin, showBorder } = o;
  // Dimensions apply on screen AND print so the preview is WYSIWYG.
  // font-size scales with the label so text fills a big tag and shrinks on a small one
  // (LabelContent text is sized in em, relative to this).
  const dims = `
.qr-label{width:${labelW}mm;height:${labelH}mm;padding:${PAD_MM}mm;font-size:${basePt}pt;border:${
    mediaMode === "a4" && showBorder ? "1px dashed #94a3b8" : "none"
  };}
/* .tag-img is excluded: the retail tag sizes its own barcode and QR, and this
   rule would stretch a 38×11mm barcode into a ${qrMM}mm square. */
.qr-label img:not(.tag-img){width:${qrMM}mm;height:${qrMM}mm;}
${mediaMode === "a4" ? `.label-grid{gap:${a4Gap}mm;grid-template-columns:repeat(${a4Cols}, ${labelW}mm);}` : ""}
`;
  const print =
    mediaMode === "roll"
      ? `@media print{
  @page{size:${labelW}mm ${labelH}mm;margin:0;}
  .qr-label:not(:last-child){break-after:page;page-break-after:always;}
}`
      : `@media print{
  @page{size:A4;margin:${a4Margin}mm;}
  .sheet:not(:last-child){break-after:page;page-break-after:always;}
}`;
  return dims + print;
}

export default function LabelsPage() {
  const [rows, setRows] = useState<StockRow[]>([]);
  const [loading, setLoading] = useState(true);

  // media + label geometry
  const [mediaMode, setMediaMode] = useState<MediaMode>("roll");
  const [labelW, setLabelW] = useState(45); // matches the loaded Endura roll (45 × 90 mm)
  const [labelH, setLabelH] = useState(90);
  // "retail" is the statutory hang-tag (MRP, mfg month, maker, barcode + QR) for
  // garments going to a shop; the other two are the plain booth sticker.
  const [layout, setLayout] = useState<"vertical" | "horizontal" | "retail">("vertical");

  // A4-only
  const [a4Cols, setA4Cols] = useState(4);
  const [a4Rows, setA4Rows] = useState(10);
  const [a4Gap, setA4Gap] = useState(3);
  const [a4Margin, setA4Margin] = useState(8);
  const [showBorder, setShowBorder] = useState(true);

  // what to print
  const [styleCode, setStyleCode] = useState("all");
  // 0 = print everything; otherwise cap the run at N stickers, one per style
  const [sampleN, setSampleN] = useState(0);
  const [category, setCategory] = useState("all");
  const [type, setType] = useState<"all" | ProductType>("all");
  const [qtyMode, setQtyMode] = useState<QtyMode>("perPiece");
  const [customCopies, setCustomCopies] = useState(1);
  const [sizeSel, setSizeSel] = useState<Set<string>>(new Set()); // empty = all sizes
  const [manual, setManual] = useState<Set<string>>(new Set()); // manually-ticked style_codes
  const [manualQuery, setManualQuery] = useState("");

  // QR cache (keyed by sku + pixel size so resizing regenerates)
  const [qrMap, setQrMap] = useState<Record<string, string>>({});
  // retail tag: per-variant pattern (picks the store price), and the rendered barcodes per piece code
  const [tagInfo, setTagInfo] = useState<Record<string, { pattern: string | null }>>({});
  const [barMap, setBarMap] = useState<Record<string, Bar>>({});
  // per-piece unit codes (each physical piece = one unique QR, once it has one)
  const [unitsByVariant, setUnitsByVariant] = useState<Record<string, string[]>>({});
  // ?batch=<id> — print exactly one QR re-stick batch (Admin → QR Re-stick, or the IMS)
  const [batch, setBatch] = useState<RestickBatch | null>(null);
  const [unitsState, setUnitsState] = useState<"loading" | "ok" | "failed">("loading");
  const [batchWanted, setBatchWanted] = useState(false); // the page was opened for one re-stick (?batch=)
  const [batchErr, setBatchErr] = useState<string | null>(null);
  const [skip, setSkip] = useState<Set<string>>(new Set()); // codes unticked in the batch
  const [generating, setGenerating] = useState(false);
  const qrCache = useRef<Map<string, string>>(new Map());
  const barCache = useRef<Map<string, Bar>>(new Map());

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch("/api/stock", { cache: "no-store" });
        setRows(await res.json());
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const id = params.get("batch");
    if (!id) return;
    setBatchWanted(true);
    // &codes=A,B — print only those (e.g. the new codes an edit added)
    const only = new Set((params.get("codes") || "").split(",").map((c) => c.trim()).filter(Boolean));
    fetch(`/api/restick/${encodeURIComponent(id)}`, { cache: "no-store" })
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d?.message || "That re-stick batch wasn't found.");
        setBatch(d);
        setLayout("retail"); // re-stuck pieces get the approved store tag (9 Dec 2026)
        if (only.size) setSkip(new Set((d.codes || []).map((c: { code: string }) => c.code).filter((c: string) => !only.has(c))));
      })
      .catch((e) => setBatchErr(e.message || "No signal — couldn't load the batch."));
  }, []);

  // Retail-tag extras (EAN + registration month). Fetched once, independently of
  // the stock rows, so the booth's v_stock payload stays exactly as it was.
  useEffect(() => {
    if (layout !== "retail" || Object.keys(tagInfo).length) return;
    let cancelled = false;
    fetch("/api/labels/tags", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : []))
      .then((list: { variant_sku: string; pattern: string | null }[]) => {
        if (cancelled || !Array.isArray(list)) return;
        setTagInfo(Object.fromEntries(list.map((t) => [t.variant_sku, t])));
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [layout, tagInfo]);

  // QR square size in mm (derived from label geometry + chosen layout)
  const horizontal = layout === "horizontal";
  const qrMM = useMemo(() => {
    const v = horizontal
      ? Math.min(labelH - 2 * PAD_MM, labelW * 0.45)
      : Math.min(labelW - 2 * PAD_MM, labelH * 0.55);
    return Math.max(8, Math.round(v * 10) / 10); // ≥8mm, 0.1mm precision
  }, [labelW, labelH, horizontal]);
  const qrPx = Math.max(96, Math.round(qrMM * 8)); // 8 dots/mm @ 203 dpi
  // Base font scales with the label's shorter side: ~5.5pt on a 25mm tag → ~10pt on a 45mm tag.
  const basePt = Math.max(5, Math.min(16, Math.round(Math.min(labelW, labelH) * 0.22 * 10) / 10));

  // per-piece unit codes for every size, so a piece that has its own code prints
  // it (a size with none yet — not re-stuck — prints copies of the size QR).
  useEffect(() => {
    if (rows.length === 0) return;
    let cancelled = false;
    fetch("/api/units?all=1", { cache: "no-store" })
      .then((r) => { if (!r.ok) throw new Error(); return r.json(); })
      .then((d) => { if (!cancelled) { setUnitsByVariant(d.units || {}); setUnitsState("ok"); } })
      .catch(() => { if (!cancelled) setUnitsState("failed"); });
    return () => { cancelled = true; };
  }, [rows.length]);

  const styles = useMemo(() => {
    const m = new Map<string, string>();
    rows.forEach((r) => m.set(r.style_code, r.name));
    return Array.from(m.entries())
      .map(([code, name]) => ({ code, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [rows]);

  const categories = useMemo(
    () => Array.from(new Set(rows.map((r) => r.category).filter(Boolean) as string[])).sort(),
    [rows]
  );

  // one entry per sticker to print
  const stickers = useMemo(() => {
    if (batch) {
      const bySku = new Map(rows.map((r) => [r.variant_sku, r]));
      return batch.codes
        .filter((c) => c.status === "in_stock" && !skip.has(c.code) && bySku.has(c.sku))
        .map((c) => ({ key: c.code, row: bySku.get(c.sku)!, code: c.code }));
    }
    // opened for one re-stick that is still loading (or wasn't found): nothing to print,
    // never every product instead
    if (batchWanted) return [];
    const useManual = manual.size > 0;
    const filtered = rows.filter(
      (r) =>
        // per-piece needs stock (0 → 0 labels); "1 per SKU" / custom print a new
        // size's QR even at 0 stock, so you can sticker before restocking.
        (qtyMode === "perPiece" ? r.qty_on_hand > 0 : true) &&
        // manual picks override the Style/Category filters when any are ticked.
        (useManual
          ? manual.has(r.style_code)
          : (styleCode === "all" || r.style_code === styleCode) &&
            (category === "all" || r.category === category) &&
            matchesType(type, r.category)) &&
        // size filter — active whenever exactly one style is selected (via the
        // Style dropdown OR a single manual tick)
        (sizeSel.size === 0 || sizeSel.has(r.size))
    );
    const copiesOf = (r: StockRow) =>
      qtyMode === "perPiece" ? r.qty_on_hand : qtyMode === "perSku" ? 1 : Math.max(1, customCopies);
    const out: { key: string; row: StockRow; code: string }[] = [];
    for (const r of filtered) {
      const units = unitsByVariant[r.variant_sku];
      if (units && units.length) {
        // one unique sticker per physical piece (QR = unit code)
        for (const code of units) out.push({ key: code, row: r, code });
      } else {
        // a size with no codes yet: N identical copies of the SKU QR
        const n = copiesOf(r);
        for (let i = 0; i < n; i++) out.push({ key: `${r.variant_sku}-${i}`, row: r, code: r.variant_sku });
      }
    }
    // Sample run — proof a handful on the real printer before spooling thousands.
    // One sticker per STYLE (not per size), so the few you hold in your hand show
    // different products rather than six sizes of the same shirt.
    if (sampleN > 0) {
      const seen = new Set<string>();
      const proof: typeof out = [];
      for (const s of out) {
        if (seen.has(s.row.style_code)) continue;
        seen.add(s.row.style_code);
        proof.push(s);
        if (proof.length >= sampleN) break;
      }
      return proof;
    }
    return out;
  }, [rows, styleCode, category, type, qtyMode, customCopies, manual, sizeSel, unitsByVariant, sampleN, batch, batchWanted, skip]);

  // The size filter works when exactly ONE style is selected — either via the
  // Style dropdown, or a single tick in the manual picker.
  const effStyle = useMemo(() => {
    if (manual.size === 1) return Array.from(manual)[0];
    if (manual.size === 0 && styleCode !== "all") return styleCode;
    return null;
  }, [manual, styleCode]);

  // switching to a different (or no) single style resets the size filter
  useEffect(() => {
    setSizeSel(new Set());
  }, [effStyle]);

  // sizes available for that style (for the size-filter chips)
  const SIZE_ORDER = ["XS", "S", "M", "L", "XL", "XXL", "2XL", "3XL", "4XL", "5XL"];
  const styleSizes = useMemo(() => {
    if (!effStyle) return [];
    const set = new Set(rows.filter((r) => r.style_code === effStyle).map((r) => r.size));
    return Array.from(set).sort((a, b) => {
      const ia = SIZE_ORDER.indexOf(a.toUpperCase()), ib = SIZE_ORDER.indexOf(b.toUpperCase());
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, effStyle]);

  const manualFiltered = useMemo(() => {
    const q = manualQuery.trim().toLowerCase();
    return q ? styles.filter((s) => `${s.name} ${s.code}`.toLowerCase().includes(q)) : styles;
  }, [manualQuery, styles]);
  const allShownSelected = manualFiltered.length > 0 && manualFiltered.every((s) => manual.has(s.code));

  const uniqueCodes = useMemo(
    () => Array.from(new Set(stickers.map((s) => s.code))),
    [stickers]
  );

  // One barcode per PIECE: it holds the same code as the QR (see retail-tag.tsx).
  useEffect(() => {
    if (layout !== "retail") return;
    const missing = uniqueCodes.filter((c) => !barCache.current.has(c));
    if (missing.length === 0) {
      setBarMap(Object.fromEntries(barCache.current));
      return;
    }
    let cancelled = false;
    (async () => {
      const JsBarcode = (await import("jsbarcode")).default;
      // width 1 = one canvas pixel per module; the tag prints each pixel as one 203-dpi dot
      const opts = { format: "CODE128", width: 1, height: 100, displayValue: false, margin: 0 } as const;
      for (const code of missing) {
        if (cancelled) return;
        const canvas = document.createElement("canvas");
        try {
          JsBarcode(canvas, code, opts);
        } catch {
          continue;
        }
        barCache.current.set(code, { url: canvas.toDataURL("image/png"), modules: canvas.width });
      }
      if (!cancelled) setBarMap(Object.fromEntries(barCache.current));
    })();
    return () => {
      cancelled = true;
    };
  }, [layout, uniqueCodes]);

  // generate any QR codes we don't have at the current pixel size (cached)
  useEffect(() => {
    const keyOf = (s: string) => `${s}@${qrPx}`;
    const missing = uniqueCodes.filter((s) => !qrCache.current.has(keyOf(s)));
    if (missing.length === 0) {
      setQrMap(Object.fromEntries(qrCache.current));
      return;
    }
    let cancelled = false;
    (async () => {
      setGenerating(true);
      const QRCode = (await import("qrcode")).default;
      for (const code of missing) {
        if (cancelled) return;
        try {
          const url = await QRCode.toDataURL(code, {
            margin: 4, // generous quiet zone for thermal fade
            width: qrPx,
            errorCorrectionLevel: "M",
            color: { dark: "#000000", light: "#FFFFFF" },
          });
          qrCache.current.set(keyOf(code), url);
        } catch {
          /* skip */
        }
      }
      if (!cancelled) {
        setQrMap(Object.fromEntries(qrCache.current));
        setGenerating(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [uniqueCodes, qrPx]);

  // inject the runtime stylesheet (hydration-safe: client-only, one <style> node)
  useEffect(() => {
    let el = document.getElementById("label-print-css") as HTMLStyleElement | null;
    if (!el) {
      el = document.createElement("style");
      el.id = "label-print-css";
      document.head.appendChild(el);
    }
    el.textContent = buildPrintCss({
      mediaMode,
      labelW,
      labelH,
      qrMM,
      basePt,
      a4Cols,
      a4Gap,
      a4Margin,
      showBorder,
    });
  }, [mediaMode, labelW, labelH, qrMM, basePt, a4Cols, a4Gap, a4Margin, showBorder]);

  // remove the injected styles on unmount so they can't affect other pages (e.g. the bill)
  useEffect(() => () => document.getElementById("label-print-css")?.remove(), []);

  const qrFor = (sku: string) => qrMap[`${sku}@${qrPx}`];
  const ready = uniqueCodes.every((s) => qrFor(s));

  // A4 pagination (deterministic page breaks)
  const perPage = Math.max(1, a4Cols * a4Rows);
  const pages = useMemo(() => {
    if (mediaMode !== "a4") return [];
    const out: { key: string; row: StockRow; code: string }[][] = [];
    for (let i = 0; i < stickers.length; i += perPage) out.push(stickers.slice(i, i + perPage));
    return out;
  }, [stickers, perPage, mediaMode]);

  const widthTooWide = labelW > 108; // Endura max print width
  const sizeInvalid = labelW < 20 || labelW > 118 || labelH < 10 || labelH > 300;
  // without the piece codes every sticker would carry the size's shared QR
  const codesReady = !!batch || unitsState === "ok";
  const canPrint = codesReady && ready && stickers.length > 0 && !widthTooWide && !sizeInvalid && !generating;

  // ---- "did the stickers come out?" — the answer is what updates the store's stock ----
  const [ask, setAskState] = useState<PendingPrint | null>(null);
  const [asking, setAsking] = useState(false);
  const [askErr, setAskErr] = useState<string | null>(null);
  const [logged, setLogged] = useState<string | null>(null);
  const setAsk = (p: PendingPrint | null) => {
    setAskState(p);
    try { if (p) localStorage.setItem(PENDING_KEY, JSON.stringify(p)); else localStorage.removeItem(PENDING_KEY); } catch { /* blocked or full */ }
  };
  useEffect(() => {
    try { const p = JSON.parse(localStorage.getItem(PENDING_KEY) || "null"); if (p?.print_id && Array.isArray(p.lines)) setAskState(p); } catch { /* none */ }
  }, []);
  const styleOf = useMemo(() => new Map(rows.map((r) => [r.variant_sku, r.style_code])), [rows]);
  async function answer(to: "store" | "warehouse" | "none") {
    if (!ask || asking) return;
    setAskErr(null);
    // a big mixed run is usually a slip ("print everything"): make sure before it all counts as store stock
    const products = new Set(ask.lines.map((l) => styleOf.get(l.sku) ?? l.sku)).size;
    if (to === "store" && products > 5 &&
        !window.confirm(`This adds up to ${ask.labels.toLocaleString("en-IN")} pieces of ${products} products to the store's inventory.\n\nAre all of them in the store?`)) return;
    if (to === "none") { setAsk(null); setLogged("Not recorded — nothing was printed."); return; }
    setAsking(true);
    try {
      const r = await fetch("/api/label-prints", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...ask, to_store: to === "store", pin: sessionStorage.getItem(PIN_KEY) }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d?.message || "Not saved — try again.");
      setAsk(null);
      setLogged(to === "warehouse" ? "Recorded in the print log. The pieces stay in the warehouse."
        : d.added > 0 ? `${d.added} piece${d.added === 1 ? "" : "s"} added to ${d.to_name}'s inventory (${d.transfer_no}).${d.added < ask.labels ? ` The other ${ask.labels - d.added} were already counted there.` : ""}`
        : "Recorded in the print log. Nothing added: the store already counts these pieces. If more pieces came in, a manager adds them in storepos → Inventory.");
    } catch (e: any) {
      // safe to press again: the same print is only ever counted once
      setAskErr(e instanceof TypeError ? "No signal — press again when it is back. It can't be counted twice." : e.message);
    } finally {
      setAsking(false);
    }
  }

  const doPrint = () => {
    const pageCount = mediaMode === "roll" ? stickers.length : pages.length;
    if (
      stickers.length > SOFT_CAP &&
      !window.confirm(
        `This will print ${stickers.length} labels (${pageCount} ${
          mediaMode === "roll" ? "roll labels" : "A4 pages"
        }). Continue?`
      )
    )
      return;
    setLogged(null);
    window.print();
    // the sticker print log (Admin → QR Re-stick, IMS → QR Labels): what, how many, who
    const styles = Array.from(new Map(stickers.map((s) => [s.row.style_code, s.row.name])));
    const sizes = new Map<string, number>();
    for (const s of stickers) sizes.set(s.row.size, (sizes.get(s.row.size) || 0) + 1);
    const rank = (z: string) => { const i = SIZE_ORDER.indexOf(z.toUpperCase()); return i < 0 ? 99 : i; };
    const sizeList = Array.from(sizes).sort((a, b) => rank(a[0]) - rank(b[0])).map(([k, v]) => `${k} ${v}`).join(" · ");
    const what = (sampleN > 0 ? "Sample · " : "") + (styles.length === 1
      ? `${styles[0][1]} · ${styles[0][0]} · ${sizeList}`
      : styles.slice(0, 2).map(([, n]) => n).join(", ") + (styles.length > 2 ? ` +${styles.length - 2} more` : ""));
    let by: string | null = null;
    try { by = new URLSearchParams(window.location.search).get("by") || localStorage.getItem("vhagar.restick.by"); } catch { /* blocked */ }
    const bySku = new Map<string, { sku: string; n: number; codes: string[] }>();
    for (const s of stickers) {
      const l = bySku.get(s.row.variant_sku) ?? { sku: s.row.variant_sku, n: 0, codes: [] };
      l.n++;
      if (s.code !== s.row.variant_sku) l.codes.push(s.code); // its own piece code, not the size's shared QR
      bySku.set(l.sku, l);
    }
    const p: PendingPrint = {
      print_id: crypto.randomUUID(), restick_id: batch?.id ?? null, style_code: styles.length === 1 ? styles[0][0] : null,
      what, labels: stickers.length, by, lines: Array.from(bySku.values()),
    };
    if (sampleN === 0) { setAskErr(null); setAsk(p); return; }
    // a sample run is a printer test: logged, never stock
    fetch("/api/label-prints", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...p, to_store: false }),
    }).catch(() => {});
  };

  return (
    <main className="flex min-h-screen flex-col gap-4 p-4">
      {/* ---------- controls (hidden when printing) ---------- */}
      <div className="no-print flex flex-col gap-3">
        <header className="flex items-center justify-between">
          <Link href="/admin" className="text-sm font-medium text-brand">
            ← Admin
          </Link>
          <h1 className="text-lg font-bold text-brand">QR Labels</h1>
          <span className="w-12" />
        </header>

        {/* media mode */}
        <div className="flex gap-2">
          {(
            [
              ["roll", "🧻 Roll (Endura)"],
              ["a4", "📄 A4 sheet"],
            ] as const
          ).map(([m, label]) => (
            <button
              key={m}
              onClick={() => setMediaMode(m)}
              className={`flex-1 rounded-xl border px-3 py-2 text-sm font-medium ${
                mediaMode === m
                  ? "border-brand bg-brand text-white"
                  : "border-slate-200 bg-white text-slate-600"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* label size */}
        <div className="rounded-2xl border border-slate-200 bg-white p-3">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
            Label size (mm) — match the loaded roll
          </p>
          <div className="grid grid-cols-2 gap-2">
            <NumField label="Width" value={labelW} onChange={setLabelW} min={20} max={118} />
            <NumField label="Height" value={labelH} onChange={setLabelH} min={10} max={300} />
          </div>
          <div className="mt-2 flex gap-2">
            {(
              [
                ["vertical", "QR on top"],
                ["horizontal", "QR on left"],
                ["retail", "Retail tag"],
              ] as const
            ).map(([v, label]) => (
              <button
                key={v}
                onClick={() => setLayout(v)}
                className={`flex-1 rounded-lg border px-2 py-1.5 text-xs font-medium ${
                  layout === v
                    ? "border-brand bg-brand text-white"
                    : "border-slate-200 bg-white text-slate-600"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <p className="mt-2 text-xs text-slate-400">
            QR ≈ {qrMM.toFixed(1)} mm ({qrPx}px @ 203 dpi) ·{" "}
            {horizontal ? "QR left / text right" : "QR on top / text below"}
          </p>
          {widthTooWide && (
            <p className="mt-1 text-xs font-medium text-rose-600">
              ⚠ Width exceeds the Endura 108 mm print width — narrow the label.
            </p>
          )}
          {sizeInvalid && !widthTooWide && (
            <p className="mt-1 text-xs font-medium text-rose-600">
              ⚠ Size out of range (W 20–118 mm, H 10–300 mm).
            </p>
          )}
        </div>

        {/* A4-only options */}
        {mediaMode === "a4" && (
          <div className="rounded-2xl border border-slate-200 bg-white p-3">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
              A4 sheet grid
            </p>
            <div className="grid grid-cols-2 gap-2">
              <NumField label="Columns" value={a4Cols} onChange={setA4Cols} min={1} max={12} />
              <NumField label="Rows / page" value={a4Rows} onChange={setA4Rows} min={1} max={30} />
              <NumField label="Gap (mm)" value={a4Gap} onChange={setA4Gap} min={0} max={20} />
              <NumField label="Margin (mm)" value={a4Margin} onChange={setA4Margin} min={0} max={25} />
            </div>
            <label className="mt-2 flex items-center gap-2 text-sm text-slate-600">
              <input
                type="checkbox"
                checked={showBorder}
                onChange={(e) => setShowBorder(e.target.checked)}
              />
              Show dashed cut-borders
            </label>
          </div>
        )}

        {!batch && unitsState === "failed" && <p className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-sm text-rose-800">Couldn&apos;t load the piece codes, so printing is off. Reload the page.</p>}
        {batchErr && <p className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-sm text-rose-800">{batchErr}</p>}
        {batch && (
          <div className="rounded-2xl border border-brand bg-white p-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Re-stick batch</p>
                <p className="font-semibold">{batch.name}</p>
                <p className="text-xs text-slate-500">
                  {batch.created_by || "—"}{batch.rack ? ` · Rack ${batch.rack}` : ""}{batch.remark ? ` · “${batch.remark}”` : ""}
                  {batch.printed_at ? " · printed before" : ""}
                </p>
                {batch.voided_at && <p className="text-xs font-semibold text-rose-700">This re-stick was voided — its codes are retired.</p>}
              </div>
              <a href="/admin/labels" className="text-sm font-medium text-brand">Exit</a>
            </div>
            <p className="mt-2 text-xs text-slate-500">Untick a sticker to leave it out (e.g. reprint just one).</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {batch.codes.filter((c) => c.status === "in_stock").map((c) => (
                <label key={c.code} className={`flex items-center gap-1.5 rounded-lg border px-2 py-1 font-mono text-xs ${skip.has(c.code) ? "border-slate-200 text-slate-400" : "border-brand text-slate-800"}`}>
                  <input
                    type="checkbox"
                    checked={!skip.has(c.code)}
                    onChange={() => setSkip((prev) => { const n = new Set(prev); if (n.has(c.code)) n.delete(c.code); else n.add(c.code); return n; })}
                  />
                  {c.code}
                </label>
              ))}
            </div>
            {batch.codes.some((c) => c.status !== "in_stock") && (
              <p className="mt-2 text-xs text-slate-500">
                {batch.codes.filter((c) => c.status !== "in_stock").length} piece(s) of this batch already sold or replaced — not printed.
              </p>
            )}
          </div>
        )}

        {!batch && (<>
        {/* quantity */}
        <div className="rounded-2xl border border-slate-200 bg-white p-3">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
            How many of each
          </p>
          <div className="flex gap-2">
            {(
              [
                ["perPiece", "Per piece"],
                ["perSku", "1 per SKU"],
                ["custom", "Custom"],
              ] as const
            ).map(([m, label]) => (
              <button
                key={m}
                onClick={() => setQtyMode(m)}
                className={`flex-1 rounded-lg border px-2 py-2 text-sm font-medium ${
                  qtyMode === m
                    ? "border-brand bg-brand text-white"
                    : "border-slate-200 bg-white text-slate-600"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          {qtyMode === "custom" && (
            <div className="mt-2 w-32">
              <NumField label="Copies each" value={customCopies} onChange={setCustomCopies} min={1} max={50} />
            </div>
          )}
        </div>

        {/* filters */}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          <label className="text-xs text-slate-500">
            Sample run
            <select
              value={sampleN}
              onChange={(e) => setSampleN(Number(e.target.value))}
              className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-2 text-sm"
            >
              <option value={0}>Print everything</option>
              <option value={5}>5 samples</option>
              <option value={10}>10 samples</option>
              <option value={25}>25 samples</option>
            </select>
          </label>
          <label className="text-xs text-slate-500">
            Style
            <select
              value={styleCode}
              onChange={(e) => setStyleCode(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-2 text-sm"
            >
              <option value="all">All styles</option>
              {styles.map((s) => (
                <option key={s.code} value={s.code}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs text-slate-500">
            Category
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-2 text-sm"
            >
              <option value="all">All categories</option>
              {categories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs text-slate-500">
            Type
            <select
              value={type}
              onChange={(e) => setType(e.target.value as "all" | ProductType)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-2 text-sm"
            >
              <option value="all">All types</option>
              <option value="shirt">Shirts only</option>
              <option value="tshirt">T-shirts only</option>
              <option value="bottom">Bottoms only</option>
            </select>
          </label>
        </div>

        {/* size filter — only print the sizes you need for the chosen style */}
        {effStyle && styleSizes.length > 0 && (
          <div className="rounded-2xl border border-slate-200 bg-white p-3">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
              Sizes to print{sizeSel.size > 0 && <span className="text-brand"> · {Array.from(sizeSel).join(", ")}</span>}
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                onClick={() => setSizeSel(new Set())}
                className={`rounded-lg border px-3 py-1.5 text-sm font-medium ${sizeSel.size === 0 ? "border-brand bg-brand text-white" : "border-slate-200 bg-white text-slate-600"}`}
              >
                All sizes
              </button>
              {styleSizes.map((s) => (
                <button
                  key={s}
                  onClick={() =>
                    setSizeSel((prev) => {
                      const n = new Set(prev);
                      if (n.has(s)) n.delete(s);
                      else n.add(s);
                      return n;
                    })
                  }
                  className={`rounded-lg border px-3 py-1.5 text-sm font-medium ${sizeSel.has(s) ? "border-brand bg-brand text-white" : "border-slate-200 bg-white text-slate-600"}`}
                >
                  {sizeSel.has(s) ? "✓ " : ""}{s}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* manual multi-select — reprint specific styles the printer skipped */}
        <div className="rounded-2xl border border-slate-200 bg-white p-3">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Pick styles manually
              {manual.size > 0 && <span className="text-brand"> · {manual.size} selected</span>}
            </p>
            {manual.size > 0 && (
              <button onClick={() => setManual(new Set())} className="text-xs text-slate-400 underline">
                Clear
              </button>
            )}
          </div>
          {manual.size > 0 && (
            <p className="mt-1 text-xs text-slate-400">Manual picks are active — Style &amp; Category above are ignored.</p>
          )}
          <input
            value={manualQuery}
            onChange={(e) => setManualQuery(e.target.value)}
            placeholder="Search styles to tick (e.g. Epson, Sparrow)…"
            className="mt-2 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand"
          />
          <button
            onClick={() =>
              setManual((prev) => {
                const n = new Set(prev);
                if (allShownSelected) manualFiltered.forEach((s) => n.delete(s.code));
                else manualFiltered.forEach((s) => n.add(s.code));
                return n;
              })
            }
            className="mt-2 flex w-full items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-left text-sm font-medium hover:bg-slate-50"
          >
            <span className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border text-[10px] ${allShownSelected ? "border-brand bg-brand text-white" : "border-slate-300"}`}>
              {allShownSelected ? "✓" : ""}
            </span>
            Select all
            <span className="ml-auto text-xs font-normal text-slate-400">{manualFiltered.length} shown</span>
          </button>
          <div className="mt-1 max-h-56 space-y-1 overflow-y-auto pr-1">
            {manualFiltered.map((s) => {
              const on = manual.has(s.code);
              return (
                <button
                  key={s.code}
                  onClick={() =>
                    setManual((prev) => {
                      const n = new Set(prev);
                      if (n.has(s.code)) n.delete(s.code);
                      else n.add(s.code);
                      return n;
                    })
                  }
                  className={`flex w-full items-center gap-2 rounded-lg border px-3 py-2 text-left text-sm ${on ? "border-brand bg-brand/5" : "border-slate-200 hover:bg-slate-50"}`}
                >
                  <span className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border text-[10px] ${on ? "border-brand bg-brand text-white" : "border-slate-300"}`}>
                    {on ? "✓" : ""}
                  </span>
                  <span className="min-w-0 flex-1 truncate">
                    {s.name} <span className="text-xs text-slate-400">{s.code}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        </>)}

        {/* count + print */}
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm text-slate-600">
            <span className="font-semibold">{stickers.length}</span> sticker
            {stickers.length === 1 ? "" : "s"}
            {mediaMode === "a4" && stickers.length > 0 && (
              <span className="text-slate-400"> · {pages.length} A4 page(s)</span>
            )}
            {mediaMode === "roll" && stickers.length > 0 && (
              <span className="text-slate-400"> · 1 label/page</span>
            )}
          </span>
          <button onClick={doPrint} disabled={!canPrint} className="btn btn-primary px-5 py-2 disabled:opacity-50">
            🖨 Print
          </button>
        </div>

        {logged && (
          <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-900">{logged}</p>
        )}

        {generating && (
          <p className="text-center text-xs text-slate-400">
            Generating QR codes… ({uniqueCodes.filter((s) => qrFor(s)).length}/{uniqueCodes.length})
          </p>
        )}
        {loading && <p className="text-center text-sm text-slate-400">Loading stock…</p>}

        <div className="rounded-xl bg-slate-100 p-3 text-xs leading-relaxed text-slate-500">
          <p className="font-semibold text-slate-600">Print settings (Kores Endura 2801)</p>
          {mediaMode === "roll" ? (
            <p>
              In the print dialog pick the <b>Endura</b> printer, set <b>Paper/Stock</b> to your die-cut
              label size, <b>Margins: None</b>, <b>Scale: 100% (Default)</b>, and turn off
              headers/footers. Each label prints as one page so the roll advances one die-cut per label.
            </p>
          ) : (
            <p>
              Pick your printer, <b>Paper: A4</b>, <b>Scale: 100%</b>, <b>Margins: Default/None</b>.
              Labels print in a {a4Cols}-column grid; cut along the dashed guides.
            </p>
          )}
          <p className="mt-1">Colour is printed as a word (thermal is black-and-white). QR encodes the piece's own code once it has one (re-stuck or newly stocked), else the size's SKU.</p>
        </div>
      </div>

      {/* ---------- after printing: the answer puts the pieces into the store's stock ---------- */}
      {ask && (
        <div role="dialog" aria-modal="true" aria-labelledby="ask-title"
             className="no-print fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-3 sm:items-center">
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl">
            <p id="ask-title" className="text-lg font-bold text-slate-900">Did the stickers print?</p>
            <p className="mt-1 text-sm text-slate-600">
              {ask.what} — <b>{ask.labels} sticker{ask.labels === 1 ? "" : "s"}</b>
            </p>
            <div className="mt-4 space-y-2">
              <button autoFocus onClick={() => answer("store")} disabled={asking} className="btn btn-primary w-full px-4 py-3 disabled:opacity-50">
                {asking ? "Saving…" : "Yes — add them to the store"}
              </button>
              <button onClick={() => answer("warehouse")} disabled={asking}
                      className="min-h-[44px] w-full rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 disabled:opacity-50">
                Yes, but they stay in the warehouse
              </button>
              <button onClick={() => answer("none")} disabled={asking}
                      className="min-h-[44px] w-full rounded-xl px-4 py-2.5 text-sm font-semibold text-slate-500 disabled:opacity-50">
                No, nothing printed
              </button>
            </div>
            {askErr && <p role="alert" className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-medium text-rose-800">{askErr}</p>}
            <p className="mt-3 text-xs text-slate-500">A reprint is safe: pieces already in the store are not added again.</p>
          </div>
        </div>
      )}

      {/* ---------- printable area (WYSIWYG preview) ---------- */}
      <div className="overflow-x-auto">
        <div className="print-area">
          {mediaMode === "roll" ? (
            <div className="flex flex-col items-start gap-1 print:gap-0">
              {stickers.map(({ key, row, code }) => (
                <div key={key} className="qr-label">
                  {layout === "retail" ? (
                    <RetailTag
                      row={{ ...row, ...tagInfo[row.variant_sku] } as TagRow}
                      code={code}
                      qrUrl={qrFor(code)}
                      bar={barMap[code]}
                    />
                  ) : (
                    <LabelContent row={row} code={code} qrUrl={qrFor(code)} horizontal={horizontal} qrMM={qrMM} />
                  )}
                </div>
              ))}
            </div>
          ) : (
            pages.map((page, pi) => (
              <section key={pi} className="sheet mb-4 print:mb-0">
                <div className="label-grid">
                  {page.map(({ key, row, code }) => (
                    <div key={key} className="qr-label">
                      {layout === "retail" ? (
                        <RetailTag
                          row={{ ...row, ...tagInfo[row.variant_sku] } as TagRow}
                          code={code}
                          qrUrl={qrFor(code)}
                          bar={barMap[code]}
                        />
                      ) : (
                        <LabelContent
                          row={row}
                          code={code}
                          qrUrl={qrFor(code)}
                          horizontal={horizontal}
                          qrMM={qrMM}
                        />
                      )}
                    </div>
                  ))}
                </div>
              </section>
            ))
          )}
        </div>
      </div>
    </main>
  );
}

// ---------- one label's content (mono, text-only colour) ----------
function LabelContent({
  row,
  code,
  qrUrl,
  horizontal,
  qrMM,
}: {
  row: StockRow;
  code: string;
  qrUrl?: string;
  horizontal: boolean;
  qrMM: number;
}) {
  const placeholder = (
    <div
      className="shrink-0 bg-slate-100"
      style={{ width: `${qrMM}mm`, height: `${qrMM}mm` }}
      aria-hidden
    />
  );
  const qr = qrUrl ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={qrUrl} alt={code} className="shrink-0" />
  ) : (
    placeholder
  );

  const isSample = row.category === "Single Sample";

  // Font sizes are in em, relative to .qr-label's font-size (which scales with the label).
  const text = (
    <div className="min-w-0 leading-[1.12]">
      {isSample ? (
        // bordered band — visually distinct AND thermal-safe (no bg-fill needed)
        <p className="mb-[0.4mm] border-[0.4mm] border-black px-[0.5mm] text-center text-[0.72em] font-extrabold uppercase tracking-[0.12em] text-black">
          Single Sample
        </p>
      ) : (
        <p className="text-[0.65em] font-semibold uppercase tracking-[0.15em] text-black">Vhagar</p>
      )}
      <p className="line-clamp-2 break-words text-[1em] font-bold leading-[1.05] text-black">
        {row.name}
      </p>
      {row.color && <p className="text-[0.82em] text-black">{row.color}</p>}
      <p className="text-[0.82em] text-black">Size {row.size}</p>
      <p className="text-[0.82em] text-black">{code}</p>
    </div>
  );

  return horizontal ? (
    <div className="flex h-full w-full items-center gap-[1.2mm]">
      {qr}
      <div className="min-w-0 flex-1 text-left">{text}</div>
    </div>
  ) : (
    <div className="flex h-full w-full flex-col items-center justify-center gap-[0.4mm] text-center">
      {qr}
      <div className="w-full text-center">{text}</div>
    </div>
  );
}

// ---------- tiny labelled number input ----------
function NumField({
  label,
  value,
  onChange,
  min,
  max,
}: {
  label: string;
  value: number;
  onChange: (n: number) => void;
  min: number;
  max: number;
}) {
  return (
    <label className="text-xs text-slate-500">
      {label}
      <input
        type="number"
        value={Number.isFinite(value) ? value : ""}
        min={min}
        max={max}
        onChange={(e) => onChange(Math.round(Number(e.target.value)))}
        className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-2 text-sm outline-none focus:border-brand"
      />
    </label>
  );
}
