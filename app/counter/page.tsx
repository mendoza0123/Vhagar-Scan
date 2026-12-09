"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { money } from "@/lib/format";
import { normalizePhone } from "@/lib/phone";
import { OFFER_SET } from "@/lib/offers";
import { STAFF_KEY } from "@/lib/staff";
import { useStaffList } from "@/lib/use-staff-list";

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

const isField = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
const timeOf = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" });

export default function CounterPage() {
  const staff = useStaffList();
  const [cart, setCart] = useState<Line[]>([]);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Found[]>([]);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [pays, setPays] = useState<Pay[]>(["cash"]);
  const [soldBy, setSoldBy] = useState("");
  const [status, setStatus] = useState<"idle" | "charging">("idle");
  const [note, setNote] = useState<{ tone: "ok" | "warn" | "err"; text: string } | null>(null);
  const [done, setDone] = useState<{ id: number; bill_no: string; total: number } | null>(null);
  const [recent, setRecent] = useState<Recent[]>([]);
  const [today, setToday] = useState<{ count: number; total: number } | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const scanRef = useRef<HTMLInputElement>(null);
  const cartRef = useRef<Line[]>([]);
  cartRef.current = cart;

  const focusScan = () => setTimeout(() => scanRef.current?.focus(), 0);
  const say = (tone: "ok" | "warn" | "err", text: string) => setNote({ tone, text });

  // ---- restore / keep the bill in progress ----
  useEffect(() => {
    try {
      const s = JSON.parse(localStorage.getItem(SAVE_KEY) || "null");
      if (s) { setCart(s.cart || []); setName(s.name || ""); setPhone(s.phone || ""); setEmail(s.email || ""); setPays(s.pays?.length ? s.pays : ["cash"]); }
      setSoldBy(sessionStorage.getItem(STAFF_KEY) || "");
    } catch { /* first visit */ }
    setHydrated(true);
  }, []);
  useEffect(() => {
    if (!hydrated) return;
    try { localStorage.setItem(SAVE_KEY, JSON.stringify({ cart, name, phone, email, pays })); } catch { /* full */ }
  }, [cart, name, phone, email, pays, hydrated]);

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
    : !soldBy.trim() ? "Pick who is billing"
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
    try {
      const res = await fetch("/api/sales", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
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
        setDone({ id: d.id, bill_no: d.bill_no, total });
        setCart([]); setName(""); setPhone(""); setEmail(""); setPays(["cash"]);
        loadRecent();
        return;
      }
      if (res.status === 409 && d.error === "oversell") {
        const by = new Map<string, number>((d.stock || []).map((r: any) => [r.variant_sku, r.qty_on_hand]));
        setCart((prev) => prev.map((l) => ({ ...l, stock: by.get(l.sku) ?? l.stock })));
        say("err", "Not enough in this store's stock for the lines marked red — adjust and charge again.");
        return;
      }
      if (res.status === 409 && d.error === "stale_offers") { say("err", "The app was updated — reload the page, then charge again. The bill is kept."); return; }
      say("err", d.message || "Could not complete the sale — please try again.");
    } catch {
      // checkout isn't retry-safe yet: look before charging twice
      say("err", "No signal — the bill may or may not have gone through. Check Today's bills on the right before charging again.");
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
  const staffOptions = Array.from(new Set([...(soldBy ? [soldBy] : []), ...staff]));
  const input = "h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-base outline-none focus-visible:border-brand focus-visible:ring-2 focus-visible:ring-brand/30";

  return (
    <main className="min-h-screen bg-slate-100 text-slate-900">
      {/* the app shell is phone-width (booth); the counter uses the whole screen */}
      <style dangerouslySetInnerHTML={{ __html: "body .mx-auto.min-h-full.max-w-md{max-width:none}" }} />

      <header className="flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-slate-200 bg-brand px-4 py-3 text-white">
        <div className="mr-auto">
          <p className="text-lg font-bold leading-tight">Vhagar Retail Store · Counter</p>
          <p className="text-xs text-white/70">Kalher · scan a tag to bill</p>
        </div>
        {today && (
          <p className="text-sm"><span className="text-white/70">Today</span> <b>{today.count}</b> bills · <b className="tabular-nums">{money(today.total)}</b></p>
        )}
        <label className="flex items-center gap-2 text-sm">
          <span className="text-white/70">Billing</span>
          <select value={soldBy} onChange={(e) => { setSoldBy(e.target.value); focusScan(); }}
                  className="h-10 rounded-lg border-0 bg-white/10 px-2 text-sm font-semibold text-white outline-none focus-visible:ring-2 focus-visible:ring-white/60 [&>option]:text-slate-900">
            <option value="">Pick a name…</option>
            {staffOptions.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
        <nav className="flex gap-1 text-sm">
          <Link href="/sales" className="rounded-lg px-3 py-2 hover:bg-white/10">Sales log</Link>
          <Link href="/stock" className="rounded-lg px-3 py-2 hover:bg-white/10">Stock</Link>
          <Link href="/" className="rounded-lg px-3 py-2 hover:bg-white/10">Home</Link>
        </nav>
      </header>

      <div className="grid gap-4 p-4 lg:grid-cols-[minmax(0,1fr)_380px]">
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
              className="h-14 w-full rounded-xl border-2 border-brand bg-white px-4 pr-20 text-lg outline-none focus-visible:ring-4 focus-visible:ring-brand/20"
            />
            <kbd className="absolute right-3 top-1/2 -translate-y-1/2 rounded border border-slate-300 bg-slate-50 px-1.5 py-0.5 text-xs text-slate-500">F2</kbd>
            {found.length > 0 && (
              <ul className="absolute z-20 mt-1 max-h-80 w-full overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-lg">
                {found.map((f) => (
                  <li key={f.variant_sku}>
                    <button type="button" onClick={async () => { setQuery(""); setFound([]); await addCode(f.variant_sku); focusScan(); }}
                            className="flex min-h-[48px] w-full items-center gap-3 px-4 py-2 text-left hover:bg-slate-50 focus-visible:bg-slate-50 focus-visible:outline-none">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">{f.name} · {f.size}</span>
                        <span className="font-mono text-xs text-slate-500">{f.variant_sku}</span>
                      </span>
                      <span className={`text-xs ${f.qty_on_hand > 0 ? "text-slate-500" : "font-semibold text-rose-600"}`}>{f.qty_on_hand} here</span>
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

          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-4 py-3 font-semibold">Item</th>
                  <th className="px-2 py-3 text-right font-semibold">Price</th>
                  <th className="px-2 py-3 text-center font-semibold">Qty</th>
                  <th className="px-4 py-3 text-right font-semibold">Amount</th>
                  <th className="w-12 px-2 py-3"><span className="sr-only">Remove</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {cart.length === 0 ? (
                  <tr><td colSpan={5} className="px-4 py-14 text-center text-slate-400">Scan a tag to start a bill.</td></tr>
                ) : cart.map((l) => {
                  const over = l.qty > l.stock;
                  return (
                    <tr key={l.sku} className={over ? "bg-rose-50" : ""}>
                      <td className="px-4 py-3">
                        <p className="font-semibold">{l.name} <span className="font-normal text-slate-500">· {l.size}</span></p>
                        <p className="font-mono text-xs text-slate-500">{l.sku}</p>
                        {over && <p className="text-xs font-semibold text-rose-700">Only {l.stock} in this store</p>}
                        {(l.needs_price || l.price <= 0) && <p className="text-xs font-semibold text-rose-700">No store price — ask the manager</p>}
                      </td>
                      <td className="px-2 py-3 text-right tabular-nums">{money(l.price)}</td>
                      <td className="px-2 py-3">
                        <div className="flex items-center justify-center gap-1">
                          <button onClick={() => setQty(l.sku, l.qty - 1)} aria-label={`One less ${l.name} ${l.size}`}
                                  className="h-10 w-10 rounded-lg border border-slate-300 text-lg font-bold hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40">−</button>
                          <span className="w-8 text-center text-base font-semibold tabular-nums">{l.qty}</span>
                          <button onClick={() => setQty(l.sku, l.qty + 1)} aria-label={`One more ${l.name} ${l.size}`}
                                  className="h-10 w-10 rounded-lg border border-slate-300 text-lg font-bold hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40">+</button>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right font-semibold tabular-nums">{money(l.price * l.qty)}</td>
                      <td className="px-2 py-3 text-center">
                        <button onClick={() => setQty(l.sku, 0)} aria-label={`Remove ${l.name} ${l.size}`}
                                className="h-10 w-10 rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300">✕</button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-slate-500">
            Flat store prices — no offers or discounts. <kbd className="rounded border border-slate-300 bg-white px-1">F2</kbd> scan box ·{" "}
            <kbd className="rounded border border-slate-300 bg-white px-1">F9</kbd> charge · <kbd className="rounded border border-slate-300 bg-white px-1">Esc</kbd> close
          </p>
        </section>

        {/* ---------- right: customer, payment, total ---------- */}
        <aside className="space-y-3 lg:sticky lg:top-4 lg:self-start">
          <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Customer</p>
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
              <span className="mb-1 block font-medium">Email <span className="font-normal text-slate-500">(optional)</span></span>
              <input value={email} onChange={(e) => setEmail(e.target.value)} type="email" autoComplete="off" className={input} />
            </label>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Payment <span className="font-normal normal-case">(tap two to split)</span></p>
            <div className="grid grid-cols-4 gap-2">
              {PAYS.map((p) => (
                <button key={p.k} onClick={() => togglePay(p.k)} aria-pressed={pays.includes(p.k)}
                        className={`h-11 rounded-lg border text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 ${pays.includes(p.k) ? "border-brand bg-brand text-white" : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"}`}>
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex justify-between text-sm text-slate-600"><span>Pieces</span><span className="tabular-nums">{pieces}</span></div>
            <div className="flex items-baseline justify-between">
              <span className="text-sm font-semibold uppercase tracking-wide text-slate-500">Total</span>
              <span className="text-4xl font-bold tabular-nums">{money(total)}</span>
            </div>
            <button onClick={charge} disabled={!canCharge}
                    className="h-14 w-full rounded-xl bg-brand text-lg font-bold text-white shadow-sm hover:opacity-95 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand/30 disabled:cursor-not-allowed disabled:opacity-50">
              {status === "charging" ? "Charging…" : blocker ?? <>Charge {money(total)} <span className="text-sm font-medium opacity-80">(F9)</span></>}
            </button>
            {cart.length > 0 && (
              <button onClick={() => { if (confirm("Clear this bill?")) clearBill(); }}
                      className="h-10 w-full rounded-lg text-sm font-medium text-slate-500 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-300">
                Clear bill
              </button>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 bg-white">
            <p className="border-b border-slate-100 px-4 py-2.5 text-xs font-semibold uppercase tracking-wide text-slate-500">Today&apos;s bills</p>
            {recent.length === 0 ? (
              <p className="px-4 py-4 text-sm text-slate-400">No bills yet today.</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {recent.map((r) => (
                  <li key={r.id}>
                    <Link href={`/sale/${r.id}`} className="flex min-h-[44px] items-center gap-3 px-4 py-2 text-sm hover:bg-slate-50">
                      <span className="font-mono text-xs text-slate-500">{r.bill_no}</span>
                      <span className="min-w-0 flex-1 truncate">{r.customer_name || "—"}</span>
                      <span className="text-xs text-slate-400">{timeOf(r.created_at)}</span>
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
          <div className="w-full max-w-sm rounded-2xl bg-white p-6 text-center shadow-xl">
            <p id="done-title" className="text-sm font-semibold uppercase tracking-wide text-emerald-700">Bill done</p>
            <p className="mt-1 font-mono text-lg font-bold">{done.bill_no}</p>
            <p className="mt-2 text-4xl font-bold tabular-nums">{money(done.total)}</p>
            <div className="mt-6 grid grid-cols-2 gap-2">
              <Link href={`/sale/${done.id}`} className="flex h-12 items-center justify-center rounded-xl border border-slate-300 font-semibold hover:bg-slate-50">
                Open bill
              </Link>
              <button autoFocus onClick={() => { setDone(null); focusScan(); }}
                      className="h-12 rounded-xl bg-brand font-semibold text-white focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand/30">
                Next bill ↵
              </button>
            </div>
            <p className="mt-3 text-xs text-slate-500">Open bill to print, download the PDF or WhatsApp it.</p>
          </div>
        </div>
      )}
    </main>
  );
}
