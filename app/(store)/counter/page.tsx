"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { Camera, X, Printer } from "lucide-react";
import { money } from "@/lib/format";
import { normalizePhone } from "@/lib/phone";
import { OFFER_SET } from "@/lib/offers";
import { PageHeader, useStoreUser } from "@/components/store/StoreShell";

// The store counter: a PC (or tablet) with a handheld scanner. Scanner-first —
// a scanner types the code and presses Enter, so the scan box is always ready,
// even when nothing is focused. Same APIs and rules as the sell screen: on the
// store POS the server sets the store price and sells the store's own stock.

type Line = {
  sku: string; name: string; size: string; color: string | null;
  price: number; qty: number; stock: number; needs_price: boolean; units: string[];
};
type Found = { variant_sku: string; name: string; size: string; color: string | null; price: number; qty_on_hand: number; needs_price: boolean };
type Recent = { id: number; bill_no: string; customer_name: string | null; total: number; created_at: string };
type Pay = "cash" | "card" | "upi" | "other";

const PAYS: { k: Pay; label: string }[] = [
  { k: "cash", label: "Cash" }, { k: "upi", label: "UPI" }, { k: "card", label: "Card" }, { k: "other", label: "Other" },
];
const SAVE_KEY = "vhagar.counter.v1"; // the bill in progress survives a refresh or a dead hotspot
// phone/tablet camera (same scanner as the sell screen); client-only
const Scanner = dynamic(() => import("@/app/sell/Scanner"), { ssr: false });
const REARM_GAP_MS = 800; // a tag must leave the frame this long before it counts again

const isField = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
const timeOf = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" });

export default function CounterPage() {
  const [cart, setCart] = useState<Line[]>([]);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Found[]>([]);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [pays, setPays] = useState<Pay[]>(["cash"]);
  // the signed-in person is who bills (the server enforces the same)
  const { name: soldBy } = useStoreUser();
  const [status, setStatus] = useState<"idle" | "charging">("idle");
  const [note, setNote] = useState<{ tone: "ok" | "warn" | "err"; text: string } | null>(null);
  const [done, setDone] = useState<{ id: number; bill_no: string; total: number } | null>(null);
  const [recent, setRecent] = useState<Recent[]>([]);
  const [today, setToday] = useState<{ count: number; total: number } | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const scanRef = useRef<HTMLInputElement>(null);
  const [camOpen, setCamOpen] = useState(false);
  // one-time key for the bill in progress: a retry (double tap, lost signal,
  // even after a refresh) sends the same key, so the server never bills twice.
  // Cleared only when the bill goes through or is emptied.
  const [ckey, setCkey] = useState<string | null>(null);
  const camSeen = useRef<Map<string, { lastSeen: number; armed: boolean }>>(new Map());
  const cartRef = useRef<Line[]>([]);
  cartRef.current = cart;

  const focusScan = () => setTimeout(() => scanRef.current?.focus(), 0);
  const say = (tone: "ok" | "warn" | "err", text: string) => setNote({ tone, text });

  // ---- restore / keep the bill in progress ----
  useEffect(() => {
    try {
      const s = JSON.parse(localStorage.getItem(SAVE_KEY) || "null");
      if (s) { setCart(s.cart || []); setName(s.name || ""); setPhone(s.phone || ""); setEmail(s.email || ""); setPays(s.pays?.length ? s.pays : ["cash"]); setCkey(s.ckey || null); }
    } catch { /* first visit */ }
    setHydrated(true);
  }, []);
  useEffect(() => {
    if (!hydrated) return;
    try { localStorage.setItem(SAVE_KEY, JSON.stringify({ cart, name, phone, email, pays, ckey })); } catch { /* full */ }
  }, [cart, name, phone, email, pays, ckey, hydrated]);
  // an emptied bill is a new bill
  useEffect(() => { if (hydrated && cart.length === 0) setCkey(null); }, [cart.length, hydrated]);

  const loadRecent = useCallback(() => {
    fetch("/api/sales?date=today", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        setRecent((d.sales || []).slice(0, 8));
        setToday({ count: d.count || 0, total: d.grandTotal || 0 });
      })
      .catch(() => { /* offline: keep what we have */ });
  }, []);
  useEffect(loadRecent, [loadRecent]);

  // ---- add a piece by its code (scan, or a pick from the search list) ----
  const addCode = useCallback(async (raw: string): Promise<boolean> => {
    const code = raw.trim().toUpperCase();
    if (!code) return false;
    if (/CTN-?\d/.test(code)) { say("warn", "That's a carton label, not a garment."); return true; }
    try {
      const res = await fetch(`/api/variants/${encodeURIComponent(code)}`, { cache: "no-store" });
      if (res.status === 404) { say("warn", `Unknown tag: ${code}`); return false; }
      if (!res.ok) throw new Error();
      const v = await res.json();
      // every piece has its own code: the same sticker twice is one piece
      if (v.unit_code && cartRef.current.some((l) => l.units.includes(v.unit_code))) {
        say("warn", "Already scanned — that sticker is in the bill.");
        return true;
      }
      setCart((prev) => {
        const i = prev.findIndex((l) => l.sku === v.variant_sku);
        if (i >= 0) {
          const next = [...prev];
          next[i] = { ...next[i], qty: next[i].qty + 1, stock: v.qty_on_hand, units: v.unit_code ? [...next[i].units, v.unit_code] : next[i].units };
          return next;
        }
        return [...prev, {
          sku: v.variant_sku, name: v.name, size: v.size, color: v.color, price: Number(v.price) || 0,
          qty: 1, stock: v.qty_on_hand, needs_price: !!v.needs_price, units: v.unit_code ? [v.unit_code] : [],
        }];
      });
      say(v.old_sticker || v.qty_on_hand <= 0 ? "warn" : "ok",
        `Added ${v.name} · ${v.size}${v.qty_on_hand <= 0 ? " — not in this store's stock" : ""}${v.old_sticker ? " — old sticker" : ""}`);
      return true;
    } catch {
      say("err", "No signal — tag not added. Scan again.");
      return false;
    }
  }, []);

  // ---- camera: the camera reads the same tag ~10×/s, so a tag counts once per
  // time it is shown (it must leave the frame for REARM_GAP_MS to count again) ----
  const onCamScan = useCallback((text: string) => {
    const code = text.trim();
    if (!code) return;
    const now = Date.now();
    const st = camSeen.current.get(code) || { lastSeen: 0, armed: true };
    if (now - st.lastSeen > REARM_GAP_MS) st.armed = true;
    st.lastSeen = now;
    const fire = st.armed;
    st.armed = false;
    camSeen.current.set(code, st);
    if (fire) {
      navigator.vibrate?.(40);
      void addCode(code);
    }
  }, [addCode]);

  // ---- search as you type (a scanner's burst ends in Enter before this fires) ----
  useEffect(() => {
    const s = query.trim();
    if (s.length < 2) { setFound([]); return; }
    const t = setTimeout(() => {
      fetch(`/api/variants?q=${encodeURIComponent(s)}`, { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : []))
        .then((rows) => setFound(Array.isArray(rows) ? rows.slice(0, 12) : []))
        .catch(() => setFound([]));
    }, 300);
    return () => clearTimeout(t);
  }, [query]);

  // ---- totals ----
  const pieces = cart.reduce((n, l) => n + l.qty, 0);
  const total = cart.reduce((s, l) => s + l.price * l.qty, 0);
  const short = cart.filter((l) => l.qty > l.stock);
  const unpriced = cart.filter((l) => l.needs_price || l.price <= 0);
  const phoneOk = normalizePhone(phone) !== null;
  const nameOk = name.trim().length >= 2;
  const blocker =
    cart.length === 0 ? "Scan a tag to start"
    : unpriced.length ? `${unpriced.length} item${unpriced.length > 1 ? "s have" : " has"} no store price`
    : short.length ? `${short.length} item${short.length > 1 ? "s are" : " is"} over the store's stock`
    : !soldBy.trim() ? "Sign in again"
    : !nameOk ? "Enter the customer's name"
    : !phoneOk ? "Enter a valid 10-digit mobile"
    : null;
  const canCharge = blocker === null && status === "idle";

  const setQty = (sku: string, qty: number) =>
    setCart((prev) => prev.flatMap((l) => {
      if (l.sku !== sku) return [l];
      if (qty <= 0) return [];
      // fewer pieces: drop the last scanned sticker so the right codes are marked sold
      return [{ ...l, qty, units: l.units.slice(0, Math.min(l.units.length, qty)) }];
    }));
  const togglePay = (k: Pay) =>
    setPays((cur) => (cur.includes(k) ? (cur.length > 1 ? cur.filter((x) => x !== k) : cur) : [...cur, k]));
  const clearBill = () => { setCart([]); setName(""); setPhone(""); setEmail(""); setPays(["cash"]); setNote(null); focusScan(); };

  // ---- charge ----
  async function charge() {
    if (!canCharge) return;
    setStatus("charging");
    setNote(null);
    const key = ckey ?? (crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`);
    if (!ckey) {
      setCkey(key);
      // saved before the request leaves, so a refresh mid-request still retries with it
      try { localStorage.setItem(SAVE_KEY, JSON.stringify({ cart, name, phone, email, pays, ckey: key })); } catch { /* full */ }
    }
    try {
      const res = await fetch("/api/sales", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          checkoutId: key,
          offerSet: OFFER_SET,
          items: cart.map((l) => ({ sku: l.sku, qty: l.qty, price: l.price, src: "rack", units: l.units })),
          discount: 0, offer: null, freebie: null,
          soldBy: soldBy.trim(),
          paymentMethod: pays.join(" + "),
          channel: "Retail Store",
          customer: { name: name.trim(), phone: normalizePhone(phone), email: email.trim() || null, address: null },
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (res.status === 201) {
        // a replay = the first try had already gone through: show THAT bill
        setDone({ id: d.id, bill_no: d.bill_no ?? `Bill #${d.id}`, total: d.total ?? total });
        setCart([]); setName(""); setPhone(""); setEmail(""); setPays(["cash"]); setCkey(null);
        if (d.replay) say("ok", "That bill had already gone through — it was not charged twice.");
        loadRecent();
        return;
      }
      if (res.status === 409 && d.error === "in_progress") { say("warn", d.message); return; }
      if (res.status === 409 && d.error === "oversell") {
        const by = new Map<string, number>((d.stock || []).map((r: any) => [r.variant_sku, r.qty_on_hand]));
        setCart((prev) => prev.map((l) => ({ ...l, stock: by.get(l.sku) ?? l.stock })));
        say("err", "Not enough in this store's stock for the lines marked red — adjust and charge again.");
        return;
      }
      if (res.status === 409 && d.error === "stale_offers") { say("err", "The app was updated — reload the page, then charge again. The bill is kept."); return; }
      say("err", d.message || "Could not complete the sale — please try again.");
    } catch {
      // retry-safe: the same key goes again, so a bill that did go through comes back instead of a second one
      say("err", "No signal — the bill is kept. Press Charge again when the signal is back; it can't be billed twice.");
      loadRecent();
    } finally {
      setStatus("idle");
    }
  }

  // ---- keyboard: the scanner types anywhere; F2 scan box, F9 charge, Esc closes ----
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "F2") { e.preventDefault(); scanRef.current?.focus(); return; }
      if (e.key === "F9") { e.preventDefault(); charge(); return; }
      if (e.key === "Escape") { setFound([]); if (done) { setDone(null); focusScan(); } return; }
      if (done && e.key === "Enter") { e.preventDefault(); setDone(null); focusScan(); return; }
      // a scanner (or typing) with nothing focused goes into the scan box
      if (!isField(e.target) && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && !done) {
        e.preventDefault();
        setQuery((q) => q + e.key);
        scanRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const noteCls = note?.tone === "ok" ? "border-emerald-200 bg-emerald-50 text-emerald-900"
    : note?.tone === "warn" ? "border-amber-300 bg-amber-50 text-amber-900" : "border-rose-300 bg-rose-50 text-rose-800";
  const input = "h-11 w-full rounded-lg border border-store-line bg-store-panel px-3 text-base outline-none focus-visible:border-store-nomad focus-visible:ring-2 focus-visible:ring-store-nomad/30";

  return (
    <div>
      <PageHeader
        title="Counter"
        subtitle={`Billing as ${soldBy || "—"} · flat store prices`}
        actions={today && (
          <span className="rounded-full border border-store-line bg-store-panel px-3 py-1.5 text-sm">
            Today <b>{today.count}</b> bills · <b className="tabular-nums">{money(today.total)}</b>
          </span>
        )}
      />

      <div className="grid gap-4 px-4 pb-6 pt-2 lg:grid-cols-[minmax(0,1fr)_380px] lg:px-6">
        {/* ---------- left: scan + the bill ---------- */}
        <section className="min-w-0 space-y-3">
          <form
            className="relative"
            onSubmit={async (e) => {
              e.preventDefault();
              const code = query.trim();
              if (!code) return;
              setQuery(""); setFound([]);
              if (!(await addCode(code))) setQuery((cur) => (cur === "" ? code : cur));
              focusScan();
            }}
          >
            <label htmlFor="scan" className="sr-only">Scan a tag or search</label>
            <input
              id="scan" ref={scanRef} value={query} onChange={(e) => setQuery(e.target.value)} autoFocus autoComplete="off"
              placeholder="Scan a tag — or type a name / code and pick below"
              className="h-14 w-full rounded-xl border-2 border-store-nomad bg-store-panel px-4 pr-20 text-lg outline-none focus-visible:ring-4 focus-visible:ring-store-nomad/20"
            />
            <kbd className="absolute right-3 top-1/2 hidden -translate-y-1/2 rounded lg:inline border border-store-line bg-store-sunken px-1.5 py-0.5 text-xs text-store-muted">F2</kbd>
            <button
              type="button" onClick={() => setCamOpen(true)} aria-label="Scan with the camera"
              className="absolute right-2 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-lg bg-store-nomad text-white lg:hidden focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-store-nomad/30"
            >
              <Camera className="h-5 w-5" aria-hidden />
            </button>
            {found.length > 0 && (
              <ul className="absolute z-20 mt-1 max-h-80 w-full overflow-y-auto rounded-xl border border-store-line bg-store-panel shadow-lg">
                {found.map((f) => (
                  <li key={f.variant_sku}>
                    <button type="button" onClick={async () => { setQuery(""); setFound([]); await addCode(f.variant_sku); focusScan(); }}
                            className="flex min-h-[48px] w-full items-center gap-3 px-4 py-2 text-left hover:bg-store-sunken focus-visible:bg-store-sunken focus-visible:outline-none">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">{f.name} · {f.size}</span>
                        <span className="font-mono text-xs text-store-muted">{f.variant_sku}</span>
                      </span>
                      <span className={`text-xs ${f.qty_on_hand > 0 ? "text-store-muted" : "font-semibold text-rose-600"}`}>{f.qty_on_hand} here</span>
                      <span className="w-16 text-right font-semibold tabular-nums">{money(f.price)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </form>

          <div aria-live="polite" className="min-h-[44px]">
            {note && <p className={`rounded-lg border px-3 py-2.5 text-sm font-medium ${noteCls}`}>{note.text}</p>}
          </div>

          <div className="overflow-hidden rounded-xl border border-store-line bg-store-panel">
            <table className="w-full text-sm">
              <thead className="bg-store-sunken text-left text-xs uppercase tracking-wide text-store-muted">
                <tr>
                  <th className="px-4 py-3 font-semibold">Item</th>
                  <th className="px-2 py-3 text-right font-semibold">Price</th>
                  <th className="px-2 py-3 text-center font-semibold">Qty</th>
                  <th className="px-4 py-3 text-right font-semibold">Amount</th>
                  <th className="w-12 px-2 py-3"><span className="sr-only">Remove</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-store-line">
                {cart.length === 0 ? (
                  <tr><td colSpan={5} className="px-4 py-14 text-center text-store-muted">Scan a tag to start a bill.</td></tr>
                ) : cart.map((l) => {
                  const over = l.qty > l.stock;
                  return (
                    <tr key={l.sku} className={over ? "bg-rose-50" : ""}>
                      <td className="px-4 py-3">
                        <p className="font-semibold">{l.name} <span className="font-normal text-store-muted">· {l.size}</span></p>
                        <p className="font-mono text-xs text-store-muted">{l.sku}</p>
                        {over && <p className="text-xs font-semibold text-rose-700">Only {l.stock} in this store</p>}
                        {(l.needs_price || l.price <= 0) && <p className="text-xs font-semibold text-rose-700">No store price — ask the manager</p>}
                      </td>
                      <td className="px-2 py-3 text-right tabular-nums">{money(l.price)}</td>
                      <td className="px-2 py-3">
                        <div className="flex items-center justify-center gap-1">
                          <button onClick={() => setQty(l.sku, l.qty - 1)} aria-label={`One less ${l.name} ${l.size}`}
                                  className="h-10 w-10 rounded-lg border border-store-line text-lg font-bold hover:bg-store-sunken focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-store-nomad/40">−</button>
                          <span className="w-8 text-center text-base font-semibold tabular-nums">{l.qty}</span>
                          <button onClick={() => setQty(l.sku, l.qty + 1)} aria-label={`One more ${l.name} ${l.size}`}
                                  className="h-10 w-10 rounded-lg border border-store-line text-lg font-bold hover:bg-store-sunken focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-store-nomad/40">+</button>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right font-semibold tabular-nums">{money(l.price * l.qty)}</td>
                      <td className="px-2 py-3 text-center">
                        <button onClick={() => setQty(l.sku, 0)} aria-label={`Remove ${l.name} ${l.size}`}
                                className="h-10 w-10 rounded-lg text-store-muted hover:bg-rose-50 hover:text-rose-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300">✕</button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="hidden text-xs text-store-muted lg:block">
            Flat store prices — no offers or discounts. <kbd className="rounded border border-store-line bg-store-panel px-1">F2</kbd> scan box ·{" "}
            <kbd className="rounded border border-store-line bg-store-panel px-1">F9</kbd> charge · <kbd className="rounded border border-store-line bg-store-panel px-1">Esc</kbd> close
          </p>
        </section>

        {/* ---------- right: customer, payment, total ---------- */}
        <aside className="space-y-3 lg:sticky lg:top-4 lg:self-start">
          <div className="space-y-3 rounded-xl border border-store-line bg-store-panel p-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-store-muted">Customer</p>
            <label className="block text-sm">
              <span className="mb-1 block font-medium">Name <span className="text-rose-600">*</span></span>
              <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" className={input} />
            </label>
            <label className="block text-sm">
              <span className="mb-1 block font-medium">Mobile <span className="text-rose-600">*</span></span>
              <input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" autoComplete="off" className={input} />
              {phone.trim() !== "" && !phoneOk && <span className="mt-1 block text-xs font-medium text-amber-700">10 digits, starting 6–9.</span>}
            </label>
            <label className="block text-sm">
              <span className="mb-1 block font-medium">Email <span className="font-normal text-store-muted">(optional)</span></span>
              <input value={email} onChange={(e) => setEmail(e.target.value)} type="email" autoComplete="off" className={input} />
            </label>
          </div>

          <div className="rounded-xl border border-store-line bg-store-panel p-4">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-store-muted">Payment <span className="font-normal normal-case">(tap two to split)</span></p>
            <div className="grid grid-cols-4 gap-2">
              {PAYS.map((p) => (
                <button key={p.k} onClick={() => togglePay(p.k)} aria-pressed={pays.includes(p.k)}
                        className={`h-11 rounded-lg border text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-store-nomad/40 ${pays.includes(p.k) ? "border-store-nomad bg-store-nomad text-white" : "border-store-line bg-store-panel text-store-ink hover:bg-store-sunken"}`}>
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-3 rounded-xl border border-store-line bg-store-panel p-4">
            <div className="flex justify-between text-sm text-store-muted"><span>Pieces</span><span className="tabular-nums">{pieces}</span></div>
            <div className="flex items-baseline justify-between">
              <span className="text-sm font-semibold uppercase tracking-wide text-store-muted">Total</span>
              <span className="text-4xl font-bold tabular-nums">{money(total)}</span>
            </div>
            <button onClick={charge} disabled={!canCharge}
                    className="h-14 w-full rounded-xl bg-store-nomad text-lg font-bold text-white shadow-sm hover:opacity-95 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-store-nomad/30 disabled:cursor-not-allowed disabled:opacity-50">
              {status === "charging" ? "Charging…" : blocker ?? <>Charge {money(total)} <span className="text-sm font-medium opacity-80">(F9)</span></>}
            </button>
            {cart.length > 0 && (
              <button onClick={() => { if (confirm("Clear this bill?")) clearBill(); }}
                      className="h-10 w-full rounded-lg text-sm font-medium text-store-muted hover:bg-store-sunken focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-store-line">
                Clear bill
              </button>
            )}
          </div>

          <div className="rounded-xl border border-store-line bg-store-panel">
            <p className="border-b border-store-line px-4 py-2.5 text-xs font-semibold uppercase tracking-wide text-store-muted">Today&apos;s bills</p>
            {recent.length === 0 ? (
              <p className="px-4 py-4 text-sm text-store-muted">No bills yet today.</p>
            ) : (
              <ul className="divide-y divide-store-line">
                {recent.map((r) => (
                  <li key={r.id}>
                    <Link href={`/sale/${r.id}`} className="flex min-h-[44px] items-center gap-3 px-4 py-2 text-sm hover:bg-store-sunken">
                      <span className="font-mono text-xs text-store-muted">{r.bill_no}</span>
                      <span className="min-w-0 flex-1 truncate">{r.customer_name || "—"}</span>
                      <span className="text-xs text-store-muted">{timeOf(r.created_at)}</span>
                      <span className="w-16 text-right font-semibold tabular-nums">{money(r.total)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </aside>
      </div>

      {/* ---------- the bill went through ---------- */}
      {done && (
        <div role="dialog" aria-modal="true" aria-labelledby="done-title" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-store-panel p-6 text-center shadow-xl">
            <p id="done-title" className="text-sm font-semibold uppercase tracking-wide text-emerald-700">Bill done</p>
            <p className="mt-1 font-mono text-lg font-bold">{done.bill_no}</p>
            <p className="mt-2 text-4xl font-bold tabular-nums">{money(done.total)}</p>
            <div className="mt-6 grid grid-cols-2 gap-2">
              <a href={`/sale/${done.id}/receipt?print=1`} target="_blank" rel="noopener"
                 className="col-span-2 flex h-12 items-center justify-center gap-2 rounded-xl border-2 border-store-nomad font-semibold text-store-nomad hover:bg-store-sunken">
                <Printer className="h-5 w-5" aria-hidden /> Print receipt
              </a>
              <Link href={`/sale/${done.id}`} className="flex h-12 items-center justify-center rounded-xl border border-store-line font-semibold hover:bg-store-sunken">
                Open bill
              </Link>
              <button autoFocus onClick={() => { setDone(null); focusScan(); }}
                      className="h-12 rounded-xl bg-store-nomad font-semibold text-white focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-store-nomad/30">
                Next bill ↵
              </button>
            </div>
            <p className="mt-3 text-xs text-store-muted">Open bill for the A4 PDF or to WhatsApp it.</p>
          </div>
        </div>
      )}

      {/* ---------- camera scan (phones / tablets) ---------- */}
      {camOpen && (
        <div role="dialog" aria-modal="true" aria-label="Scan with the camera"
             className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 sm:items-center sm:p-4">
          <div className="w-full max-w-md rounded-t-3xl bg-store-panel p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:rounded-3xl">
            <div className="mb-3 flex items-center justify-between">
              <p className="font-semibold">Scan tags</p>
              <button onClick={() => setCamOpen(false)} aria-label="Close the camera"
                      className="flex h-11 w-11 items-center justify-center rounded-full hover:bg-store-sunken">
                <X className="h-5 w-5" aria-hidden />
              </button>
            </div>
            <Scanner onScan={onCamScan} />
            <p aria-live="polite" className={`mt-3 min-h-[1.5rem] text-center text-sm font-medium ${
              note?.tone === "err" ? "text-store-garnet" : note?.tone === "warn" ? "text-amber-700" : "text-store-ok"}`}>
              {note?.text ?? ""}
            </p>
            <button onClick={() => setCamOpen(false)}
                    className="mt-2 h-12 w-full rounded-xl bg-store-nomad font-semibold text-white">
              Done · {cart.reduce((n, l) => n + l.qty, 0)} pc{cart.reduce((n, l) => n + l.qty, 0) === 1 ? "" : "s"} in the bill
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
