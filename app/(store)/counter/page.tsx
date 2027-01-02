"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { Camera, X, Printer } from "lucide-react";
import { money } from "@/lib/format";
import { normalizePhone } from "@/lib/phone";
import { OFFER_SET } from "@/lib/offers";
import type { CreditNote } from "@/lib/exchange";
import { PageHeader, useStoreUser } from "@/components/store/StoreShell";
import { COUNTER_KEY as SAVE_KEY, type CreditInBill, type ExchangeInBill } from "@/components/store/counter-bill";

// The store counter: a PC (or tablet) with a handheld scanner. Scanner-first —
// a scanner types the code and presses Enter, so the scan box is always ready,
// even when nothing is focused. Same APIs and rules as the sell screen: on the
// store POS the server sets the store price and sells the store's own stock.

type Line = {
  sku: string; name: string; size: string; color: string | null;
  price: number; qty: number; stock: number; needs_price: boolean; units: string[];
  wh?: number; // in the warehouse: a piece the store's stock doesn't hold is brought from there when billed (v31)
  // v36 (LD-686): an extra charge per piece on top of the store price, with its reason; and a piece
  // stitched to order — billed now, no stock taken, handed over later (listed on Home)
  extra?: number; reason?: string | null; toOrder?: boolean;
};
const unitOf = (l: Line) => l.price + (l.extra ?? 0); // what one piece of the line costs on this bill
type Found = { variant_sku: string; name: string; size: string; color: string | null; price: number; qty_on_hand: number; needs_price: boolean };
type Recent = { id: number; bill_no: string; customer_name: string | null; total: number; created_at: string };
type Pay = "cash" | "card" | "upi" | "other";

const PAYS: { k: Pay; label: string }[] = [
  { k: "cash", label: "Cash" }, { k: "upi", label: "UPI" }, { k: "card", label: "Card" }, { k: "other", label: "Other" },
];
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
  const [pay, setPay] = useState<Pay>("upi");
  // the signed-in person is who bills (the server enforces the same)
  const { name: soldBy, manager } = useStoreUser();
  const [status, setStatus] = useState<"idle" | "charging">("idle");
  const [note, setNote] = useState<{ tone: "ok" | "warn" | "err"; text: string } | null>(null);
  const [done, setDone] = useState<{ id: number; bill_no: string; total: number; credit_note?: { no: string; amount: number; valid_until: string } | null } | null>(null);
  // an exchange brought over from the Exchange page, and a credit note being spent
  const [exchange, setExchange] = useState<ExchangeInBill | null>(null);
  const [credit, setCredit] = useState<CreditInBill | null>(null);
  const [creditText, setCreditText] = useState("");
  const [offers, setOffers] = useState<CreditNote[]>([]); // open credit notes of this mobile number
  // outside exchange hours: what the manager is asked, and their sign-in on a cashier's counter
  const [gate, setGate] = useState<string | null>(null);
  const [gateErr, setGateErr] = useState<string | null>(null);
  const [mgr, setMgr] = useState({ email: "", password: "" });
  const [recent, setRecent] = useState<Recent[]>([]);
  const [today, setToday] = useState<{ count: number; total: number } | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const scanRef = useRef<HTMLInputElement>(null);
  const [camOpen, setCamOpen] = useState(false);
  const [editing, setEditing] = useState<{ sku: string; stitch?: boolean } | null>(null); // the line whose price is being edited
  const [reasons, setReasons] = useState<string[]>(["Stitching", "Alteration", "Customise design", "Embroidery / name", "Express delivery"]);
  useEffect(() => {
    fetch("/api/charge-reasons", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d?.reasons?.length) setReasons(d.reasons); }).catch(() => { /* keep the usual ones */ });
  }, []);
  // one-time key for the bill in progress: a retry (double tap, lost signal,
  // even after a refresh) sends the same key, so the server never bills twice.
  // Cleared only when the bill goes through or is emptied.
  const [ckey, setCkey] = useState<string | null>(null);
  // sent, and no answer (yet): the bill may already exist, so it must not change before the
  // same request is answered — a piece added now would leave the shop unbilled
  const [unsure, setUnsure] = useState(false);
  const lockRef = useRef(false);
  lockRef.current = unsure;
  const camSeen = useRef<Map<string, { lastSeen: number; armed: boolean }>>(new Map());
  const cartRef = useRef<Line[]>([]);
  cartRef.current = cart;

  const focusScan = () => setTimeout(() => scanRef.current?.focus(), 0);
  const say = (tone: "ok" | "warn" | "err", text: string) => setNote({ tone, text });

  // ---- restore / keep the bill in progress ----
  useEffect(() => {
    try {
      const s = JSON.parse(localStorage.getItem(SAVE_KEY) || "null");
      if (s) { setCart(s.cart || []); setName(s.name || ""); setPhone(s.phone || ""); setEmail(s.email || ""); setPay(s.pay || (s.unsure && s.pays?.[0]) || "upi"); setCkey(s.ckey || null); setUnsure(!!s.unsure && !!s.ckey); setExchange(s.exchange || null); setCredit(s.credit || null); }
    } catch { /* first visit */ }
    setHydrated(true);
  }, []);
  useEffect(() => {
    if (!hydrated) return;
    try { localStorage.setItem(SAVE_KEY, JSON.stringify({ cart, name, phone, email, pay, ckey, exchange, credit, unsure })); } catch { /* full */ }
  }, [cart, name, phone, email, pay, ckey, exchange, credit, unsure, hydrated]);
  // an emptied bill is a new bill
  useEffect(() => { if (hydrated && cart.length === 0 && !exchange) { setCkey(null); setUnsure(false); } }, [cart.length, exchange, hydrated]);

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
  // same = "give the same piece again" for an exchange: added by its size code, so no "old sticker" warning
  const addCode = useCallback(async (raw: string, same = false): Promise<boolean> => {
    const code = raw.trim().toUpperCase();
    if (!code) return false;
    const locked = () => { if (lockRef.current) say("warn", "Not added — finish this bill first, then scan it again."); return lockRef.current; };
    if (locked()) return true;
    if (/CTN-?\d/.test(code)) { say("warn", "That's a carton label, not a garment."); return true; }
    try {
      const res = await fetch(`/api/variants/${encodeURIComponent(code)}`, { cache: "no-store" });
      if (res.status === 404) { say("warn", `Unknown tag: ${code}`); return false; }
      if (!res.ok) throw new Error();
      const v = await res.json();
      if (locked()) return true; // Charge was pressed while this tag was being looked up
      // every piece has its own code: the same sticker twice is one piece
      if (v.unit_code && cartRef.current.some((l) => l.units.includes(v.unit_code))) {
        say("warn", "Already scanned — that sticker is in the bill.");
        return true;
      }
      if (cartRef.current.some((l) => l.sku === v.variant_sku && l.toOrder) && v.unit_code) {
        say("warn", `${v.name} · ${v.size} is on the bill as stitched to order — that piece has a sticker, so take the line off "stitch to order" first (Edit price).`);
        return true;
      }
      const wh = Number(v.warehouse_qty) || 0;
      const inBill = (cartRef.current.find((l) => l.sku === v.variant_sku)?.qty ?? 0) + 1;
      setCart((prev) => {
        const i = prev.findIndex((l) => l.sku === v.variant_sku);
        if (i >= 0) {
          const next = [...prev];
          next[i] = { ...next[i], qty: next[i].qty + 1, stock: v.qty_on_hand, wh, units: v.unit_code ? [...next[i].units, v.unit_code] : next[i].units };
          return next;
        }
        return [...prev, {
          sku: v.variant_sku, name: v.name, size: v.size, color: v.color, price: Number(v.price) || 0,
          qty: 1, stock: v.qty_on_hand, wh, needs_price: !!v.needs_price, units: v.unit_code ? [v.unit_code] : [],
        }];
      });
      const missing = inBill > v.qty_on_hand;
      say((v.old_sticker && !same) || missing ? "warn" : "ok",
        `${same ? "Same piece again:" : "Added"} ${v.name} · ${v.size}${missing ? ` — not in this store's stock. It is added to it when you charge${inBill - v.qty_on_hand > wh ? " (not in the warehouse either — or tap Stitch to order on its line)" : ""}.` : ""}${v.old_sticker && !same ? " — old sticker" : ""}`);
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
  const goods = cart.reduce((s, l) => s + unitOf(l) * l.qty, 0);
  const returned = exchange ? exchange.lines.reduce((s, l) => s + l.price * l.qty, 0) : 0;
  const net = goods - returned;                                        // what the pieces come to
  const creditUsed = credit ? Math.min(credit.balance, Math.max(net, 0)) : 0;
  const total = Math.max(net, 0) - creditUsed;                         // money to take now
  // The store gives no credit notes and no refunds: what comes back is exchanged piece for piece.
  // `short` = how much more the new pieces must come to before the exchange can be finished.
  const short = Math.max(-net, 0);
  // not in this store's stock: billed all the same, brought in when charged (v31)
  // (a piece stitched to order takes no stock, so it is never "not in stock")
  const nowhere = cart.filter((l) => !l.toOrder && l.qty - l.stock > (l.wh ?? 0)).reduce((n, l) => n + l.qty - l.stock - (l.wh ?? 0), 0);
  const toStitch = cart.filter((l) => l.toOrder).reduce((n, l) => n + l.qty, 0);
  const unpriced = cart.filter((l) => l.needs_price || l.price <= 0);
  const phoneOk = normalizePhone(phone) !== null;
  const nameOk = name.trim().length >= 2;
  const blocker =
    cart.length === 0 && !exchange ? "Scan a tag to start"
    : unpriced.length ? `${unpriced.length} item${unpriced.length > 1 ? "s have" : " has"} no store price`
    : short > 0 ? (cart.length === 0 ? "Scan the new pieces" : `Add ${money(short)} more`)
    : !soldBy.trim() ? "Sign in again"
    : !nameOk ? "Enter the customer's name"
    : !phoneOk ? "Enter a valid 10-digit mobile"
    : credit && creditUsed === 0 ? "Nothing to pay — remove the credit note"
    : null;
  const canCharge = blocker === null && status === "idle";

  const setQty = (sku: string, qty: number) =>
    setCart((prev) => prev.flatMap((l) => {
      if (l.sku !== sku) return [l];
      if (qty <= 0) return [];
      // fewer pieces: drop the last scanned sticker so the right codes are marked sold
      return [{ ...l, qty, units: l.units.slice(0, Math.min(l.units.length, qty)) }];
    }));
  // ---- credit notes: the ones this mobile number has, or one typed in ----
  const mobile = normalizePhone(phone);
  useEffect(() => {
    setOffers([]);
    if (!mobile) return;
    let off = false;
    fetch(`/api/credit-notes?q=${mobile}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { notes: [] }))
      .then((d) => { if (!off) setOffers((d.notes as CreditNote[]).filter((c) => c.state === "open" && c.customer_phone === mobile)); })
      .catch(() => { /* it can still be typed */ });
    return () => { off = true; };
  }, [mobile]);
  const useNote = (c: CreditNote) => { setCredit({ note_no: c.note_no, balance: c.balance, valid_until: c.valid_until }); setCreditText(""); setNote(null); };
  async function findNote() {
    const t = creditText.trim().toUpperCase();
    if (!t) return;
    const no = /^\d+$/.test(t) ? `VCN-${t.padStart(4, "0")}` : t;
    try {
      const r = await fetch(`/api/credit-notes?q=${encodeURIComponent(no)}`, { cache: "no-store" });
      const c = ((await r.json()).notes as CreditNote[] | undefined)?.find((x) => x.note_no === no);
      if (!c) { say("err", `No credit note ${no} at this store.`); return; }
      if (c.state !== "open") { say("err", `${no} ${c.state === "used" ? "is already used up" : c.state === "expired" ? `expired on ${c.valid_until}` : "was cancelled"}.`); return; }
      if (mobile && c.customer_phone !== mobile) { say("err", `${no} was given to ${c.customer_name || "another customer"} on another mobile number. Make the bill on that number to use it.`); return; }
      useNote(c);
    } catch { say("err", "No signal — credit note not checked. Try again."); }
  }

  // an exchange for the same piece (a stitching fault, say): one tap puts the same size on the bill again
  const sameAgain = async (lines: ExchangeInBill["lines"]) => {
    for (const l of lines) for (let i = 0; i < l.qty; i++) if (!(await addCode(l.sku, true))) return;
    focusScan();
  };

  const clearBill = () => { setExchange(null); setCredit(null); setCreditText(""); setCart([]); setName(""); setPhone(""); setEmail(""); setPay("upi"); setNote(null); focusScan(); };

  // ---- charge ----
  async function charge(approval?: { approve: true } | { approval: { email: string; password: string } }) {
    if (!canCharge) return;
    // a slip on + must not make stock out of nothing: pieces the warehouse doesn't have either are confirmed
    if (!approval && !unsure && nowhere > 0 &&
        !confirm(`${nowhere} piece${nowhere > 1 ? "s are" : " is"} not in stock anywhere — not at the store, not in the warehouse.\n\nOnly if ${nowhere > 1 ? "they are" : "it is"} really here: add ${nowhere > 1 ? "them" : "it"} to the store's stock and bill?`)) return;
    setStatus("charging");
    setNote(null);
    setGateErr(null);
    const key = ckey ?? (crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`);
    setCkey(key);
    setUnsure(true);
    // saved before the request leaves, so a refresh mid-request still retries the same bill
    try { localStorage.setItem(SAVE_KEY, JSON.stringify({ cart, name, phone, email, pay, ckey: key, exchange, credit, unsure: true })); } catch { /* full */ }
    try {
      const res = await fetch("/api/sales", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          checkoutId: key,
          offerSet: OFFER_SET,
          items: cart.map((l) => ({ sku: l.sku, qty: l.qty, price: l.price, src: "rack", units: l.toOrder ? [] : l.units,
                                    extra: l.extra ?? 0, reason: (l.extra ?? 0) > 0 ? l.reason ?? null : null, to_order: !!l.toOrder })),
          exchange: exchange ? { of: exchange.of, returns: exchange.lines.map((l) => ({ item: l.item, qty: l.qty, codes: l.codes })) } : null,
          creditNote: credit?.note_no ?? null,
          ...approval,
          discount: 0, offer: null, freebie: null,
          soldBy: soldBy.trim(),
          paymentMethod: pay,
          channel: "Retail Store",
          customer: { name: name.trim(), phone: normalizePhone(phone), email: email.trim() || null, address: null },
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (res.status < 500) setUnsure(false); // answered: it went through, or it didn't
      if (res.status === 201) {
        // a replay = the first try had already gone through: show THAT bill
        setDone({ id: d.id, bill_no: d.bill_no ?? `Bill #${d.id}`, total: d.total ?? total, credit_note: d.credit_note });
        setGate(null); setMgr({ email: "", password: "" }); setExchange(null); setCredit(null); setCreditText(""); setOffers([]);
        setCart([]); setName(""); setPhone(""); setEmail(""); setPay("upi"); setCkey(null);
        if (toStitch > 0) say("ok", `${toStitch} piece${toStitch > 1 ? "s" : ""} to stitch — on Home under "To hand over" until ${toStitch > 1 ? "they are" : "it is"} handed over.`);
        if (d.added?.pcs > 0) say("warn", `${d.added.pcs} piece${d.added.pcs > 1 ? "s" : ""} that ${d.added.pcs > 1 ? "were" : "was"} not in the store's stock ${d.added.pcs > 1 ? "were" : "was"} added to it${d.added.transfer_no ? ` (from the warehouse: ${d.added.transfer_no})` : ""} and sold.`);
        if (d.replay) say("ok", "That bill had already gone through — it was not charged twice.");
        loadRecent();
        return;
      }
      // exchange outside its hours: the manager is asked; a wrong password stays in that box
      if (d.error === "exchange_window") { setGate(d.message); return; }
      if (approval) { if (["bad_login", "manager_only", "too_many"].includes(d.error)) { setGateErr(d.message); return; } setGate(null); }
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
      if (e.key === "F9") { e.preventDefault(); if (!gate && !done) charge(); return; }
      if (gate) { if (e.key === "Escape") { setGate(null); setGateErr(null); } return; }
      if (e.key === "Escape") { setFound([]); setEditing(null); if (done) { setDone(null); focusScan(); } return; }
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
            Today <b>{today.count}</b> bill{today.count === 1 ? "" : "s"} · <b className="tabular-nums">{money(today.total)}</b>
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

          <fieldset disabled={unsure} className="min-w-0 overflow-x-auto rounded-xl border border-store-line bg-store-panel">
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
                {exchange?.lines.map((l) => {
                  const back = exchange.lines.filter((x) => x.sku === l.sku).reduce((n, x) => n + x.qty, 0);
                  const have = cart.find((c) => c.sku === l.sku)?.qty ?? 0;
                  return (
                  <tr key={`ret-${l.item}`} className="bg-amber-50/70">
                    <td className="px-4 py-3">
                      <p className="font-semibold">{l.name} <span className="font-normal text-store-muted">· {l.size}</span></p>
                      <p className="text-xs font-semibold text-amber-800">Coming back · from {exchange.bill_no}</p>
                      {have < back && (
                        <button onClick={() => sameAgain([l])} disabled={unsure}
                                className="mt-2 h-10 rounded-lg border border-amber-400 bg-white px-3 text-sm font-semibold text-amber-900 hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 disabled:opacity-50">
                          Give the same piece again{l.qty > 1 ? ` (${l.qty})` : ""}
                        </button>
                      )}
                    </td>
                    <td className="px-2 py-3 text-right tabular-nums">{money(l.price)}</td>
                    <td className="px-2 py-3 text-center text-base font-semibold tabular-nums">−{l.qty}</td>
                    <td className="px-4 py-3 text-right font-semibold tabular-nums text-amber-900">− {money(l.price * l.qty)}</td>
                    <td className="px-2 py-3 text-center">
                      <button onClick={() => setExchange((x) => { const lines = x?.lines.filter((y) => y.item !== l.item) ?? []; return x && lines.length ? { ...x, lines } : null; })}
                              aria-label={`Keep ${l.name} ${l.size} — not coming back`}
                              className="h-10 w-10 rounded-lg text-store-muted hover:bg-rose-50 hover:text-rose-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300">✕</button>
                    </td>
                  </tr>
                  );
                })}
                {cart.length === 0 ? (
                  <tr><td colSpan={5} className={`px-4 text-center text-store-muted ${exchange ? "py-8" : "py-14"}`}>
                    {exchange ? (
                      <>
                        <p>Scan or type the pieces the customer is taking instead — or give the same piece again.</p>
                        {exchange.lines.length > 1 && (
                          <button onClick={() => sameAgain(exchange.lines)} disabled={unsure}
                                  className="mt-3 h-11 rounded-lg border border-amber-400 bg-white px-4 text-sm font-semibold text-amber-900 hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 disabled:opacity-50">
                            Give the same pieces again (all {exchange.lines.reduce((n, x) => n + x.qty, 0)})
                          </button>
                        )}
                      </>
                    ) : "Scan a tag to start a bill."}
                  </td></tr>
                ) : cart.map((l) => {
                  const over = !l.toOrder && l.qty > l.stock;
                  const nowhereHere = over && l.qty - l.stock > (l.wh ?? 0);
                  const open = editing?.sku === l.sku;
                  return (
                    <Fragment key={l.sku}>
                    <tr className={l.toOrder ? "bg-indigo-50/60" : over ? "bg-amber-50/70" : ""}>
                      <td className="px-4 py-3">
                        <p className="font-semibold">{l.name} <span className="font-normal text-store-muted">· {l.size}</span></p>
                        <p className="font-mono text-xs text-store-muted">{l.sku}</p>
                        {over && <p className="text-xs font-semibold text-amber-800">
                          {l.qty - l.stock} not in this store&apos;s stock — added when billed{l.qty - l.stock > (l.wh ?? 0) ? " (not in the warehouse either)" : ", from the warehouse"}
                        </p>}
                        {nowhereHere && l.units.length === 0 && !open && (
                          <button onClick={() => setEditing({ sku: l.sku, stitch: true })}
                                  className="mt-1.5 h-9 rounded-lg border border-indigo-300 bg-white px-3 text-xs font-semibold text-indigo-900 hover:bg-indigo-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-300">
                            Stitch to order — hand over later
                          </button>
                        )}
                        {l.toOrder && <p className="text-xs font-semibold text-indigo-900">To be stitched — hand over later · no stock used</p>}
                        {(l.needs_price || l.price <= 0) && <p className="text-xs font-semibold text-rose-700">No store price — ask the manager</p>}
                      </td>
                      <td className="px-2 py-3 text-right tabular-nums">
                        <span className="block">{money(unitOf(l))}</span>
                        {(l.extra ?? 0) > 0 && <span className="block text-xs text-store-muted">{money(l.price)} + {money(l.extra ?? 0)} {l.reason}</span>}
                        <button onClick={() => setEditing(open ? null : { sku: l.sku })} aria-expanded={open}
                                className="mt-0.5 text-xs font-semibold text-store-nomad underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-store-nomad/40">
                          {open ? "Close" : "Edit price"}
                        </button>
                      </td>
                      <td className="px-2 py-3">
                        <div className="flex items-center justify-center gap-1">
                          <button onClick={() => setQty(l.sku, l.qty - 1)} aria-label={`One less ${l.name} ${l.size}`}
                                  className="h-10 w-10 rounded-lg border border-store-line text-lg font-bold hover:bg-store-sunken focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-store-nomad/40">−</button>
                          <span className="w-8 text-center text-base font-semibold tabular-nums">{l.qty}</span>
                          <button onClick={() => setQty(l.sku, l.qty + 1)} aria-label={`One more ${l.name} ${l.size}`}
                                  className="h-10 w-10 rounded-lg border border-store-line text-lg font-bold hover:bg-store-sunken focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-store-nomad/40">+</button>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right font-semibold tabular-nums">{money(unitOf(l) * l.qty)}</td>
                      <td className="px-2 py-3 text-center">
                        <button onClick={() => setQty(l.sku, 0)} aria-label={`Remove ${l.name} ${l.size}`}
                                className="h-10 w-10 rounded-lg text-store-muted hover:bg-rose-50 hover:text-rose-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300">✕</button>
                      </td>
                    </tr>
                    {open && (
                      <tr><td colSpan={5} className="bg-store-sunken px-4 py-3">
                        <ExtraEditor key={`${l.sku}-${editing?.stitch ? "s" : "e"}`} line={l} reasons={reasons} stitch={!!editing?.stitch}
                                     canStitch={!!l.toOrder || (l.units.length === 0 && l.qty - l.stock > (l.wh ?? 0))}
                                     onCancel={() => { setEditing(null); focusScan(); }}
                                     onSave={(x) => { setCart((prev) => prev.map((c) => (c.sku === l.sku ? { ...c, ...x } : c))); setEditing(null); focusScan(); }} />
                      </td></tr>
                    )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </fieldset>
          <p className="hidden text-xs text-store-muted lg:block">
            Flat store prices — no offers or discounts; an extra charge (stitching, alteration…) goes on through Edit price. <kbd className="rounded border border-store-line bg-store-panel px-1">F2</kbd> scan box ·{" "}
            <kbd className="rounded border border-store-line bg-store-panel px-1">F9</kbd> charge · <kbd className="rounded border border-store-line bg-store-panel px-1">Esc</kbd> close
          </p>
        </section>

        {/* ---------- right: customer, payment, total ---------- */}
        <aside className="space-y-3 lg:sticky lg:top-4 lg:self-start">
          <fieldset disabled={unsure} className="min-w-0 space-y-3">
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

          {(credit || offers.length > 0 || net > 0) && (
            <div className="space-y-2 rounded-xl border border-store-line bg-store-panel p-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-store-muted">Credit note <span className="font-normal normal-case">(if the customer has one)</span></p>
              {credit ? (
                <div className="flex items-center justify-between gap-2 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
                  <span><b className="font-mono">{credit.note_no}</b> · {money(credit.balance)} · till {credit.valid_until}</span>
                  <button onClick={() => setCredit(null)} aria-label="Remove the credit note" className="h-9 w-9 shrink-0 rounded-lg hover:bg-emerald-100">✕</button>
                </div>
              ) : (
                <>
                  {offers.map((c) => (
                    <button key={c.note_no} onClick={() => useNote(c)} disabled={net <= 0}
                            className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-left text-sm text-emerald-900 disabled:opacity-50">
                      <span><b className="font-mono">{c.note_no}</b> · till {c.valid_until}</span>
                      <b className="tabular-nums">Use {money(c.balance)}</b>
                    </button>
                  ))}
                  <form onSubmit={(e) => { e.preventDefault(); findNote(); }} className="flex gap-2">
                    <label htmlFor="cn" className="sr-only">Credit note number</label>
                    <input id="cn" value={creditText} onChange={(e) => setCreditText(e.target.value)} placeholder="VCN-0001" autoComplete="off" className={input} />
                    <button disabled={!creditText.trim()} className="h-11 rounded-lg border border-store-line px-4 text-sm font-semibold hover:bg-store-sunken disabled:opacity-40">Use</button>
                  </form>
                </>
              )}
            </div>
          )}

          <div className={`rounded-xl border border-store-line bg-store-panel p-4 ${total === 0 && (exchange || credit) ? "hidden" : ""}`}>
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-store-muted">Payment</p>
            <div className="grid grid-cols-4 gap-2">
              {PAYS.map((p) => (
                <button key={p.k} onClick={() => setPay(p.k)} aria-pressed={pay === p.k}
                        className={`h-11 rounded-lg border text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-store-nomad/40 ${pay === p.k ? "border-store-nomad bg-store-nomad text-white" : "border-store-line bg-store-panel text-store-ink hover:bg-store-sunken"}`}>
                  {p.label}
                </button>
              ))}
            </div>
          </div>
          </fieldset>

          <div className="space-y-3 rounded-xl border border-store-line bg-store-panel p-4">
            <div className="flex justify-between text-sm text-store-muted"><span>{exchange ? "New pieces" : "Pieces"}</span><span className="tabular-nums">{pieces}{exchange ? ` · ${money(goods)}` : ""}</span></div>
            {exchange && <div className="flex justify-between text-sm text-store-muted"><span>Coming back</span><span className="tabular-nums">− {money(returned)}</span></div>}
            {creditUsed > 0 && <div className="flex justify-between text-sm text-store-muted"><span>Credit note {credit?.note_no}</span><span className="tabular-nums">− {money(creditUsed)}</span></div>}
            <div className="flex items-baseline justify-between">
              <span className="text-sm font-semibold uppercase tracking-wide text-store-muted">{exchange || credit ? "To pay" : "Total"}</span>
              <span className="text-4xl font-bold tabular-nums">{money(total)}</span>
            </div>
            {short > 0 && (
              <p role="status" className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900">
                {cart.length === 0
                  ? `Coming back: ${money(returned)}. Scan or type the pieces the customer takes instead, or give the same piece again — worth the same or more.`
                  : `The new pieces are ${money(short)} short. Add pieces worth ${money(short)} more.`}
                {" "}No credit note, no refund.
              </p>
            )}
            {unsure && status === "idle" && (
              <p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900">
                The last charge got no answer. Press Charge again — it can&apos;t be billed twice. The bill can&apos;t be changed until then.
              </p>
            )}
            <button onClick={() => charge()} disabled={!canCharge}
                    className="h-14 w-full rounded-xl bg-store-nomad text-lg font-bold text-white shadow-sm hover:opacity-95 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-store-nomad/30 disabled:cursor-not-allowed disabled:opacity-50">
              {status === "charging" ? "Charging…" : blocker ?? <>{total === 0 ? "Finish — nothing to pay" : `Charge ${money(total)}`} <span className="text-sm font-medium opacity-80">(F9)</span></>}
            </button>
            {(cart.length > 0 || exchange) && (
              <button onClick={() => { if (confirm(unsure ? "The last charge got no answer, so this bill may already have gone through. Check Today's bills first.\n\nClear it anyway?" : "Clear this bill?")) clearBill(); }}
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
                    <Link href={`/bills?bill=${r.id}`} className="flex min-h-[44px] items-center gap-3 px-4 py-2 text-sm hover:bg-store-sunken">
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

      {/* ---------- outside exchange hours: a manager allows it ---------- */}
      {gate && (
        <div role="dialog" aria-modal="true" aria-labelledby="gate-title" className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-3 sm:items-center">
          <form className="w-full max-w-sm space-y-3 rounded-2xl bg-store-panel p-6 shadow-xl"
                onSubmit={(e) => { e.preventDefault(); charge(manager ? { approve: true } : { approval: mgr }); }}>
            <p id="gate-title" className="text-lg font-bold">Manager approval</p>
            <p className="text-sm text-store-muted">{gate}</p>
            {!manager && (
              <>
                <label className="block text-sm"><span className="mb-1 block font-medium">Manager&apos;s email</span>
                  <input type="email" required autoFocus autoComplete="off" value={mgr.email} onChange={(e) => setMgr({ ...mgr, email: e.target.value })} className={input} /></label>
                <label className="block text-sm"><span className="mb-1 block font-medium">Password</span>
                  <input type="password" required autoComplete="new-password" value={mgr.password} onChange={(e) => setMgr({ ...mgr, password: e.target.value })} className={input} /></label>
              </>
            )}
            {gateErr && <p role="alert" className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-sm font-medium text-rose-800">{gateErr}</p>}
            <button autoFocus={manager} disabled={status !== "idle"} className="h-12 w-full rounded-xl bg-store-nomad font-semibold text-white disabled:opacity-50 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-store-nomad/30">
              {status === "charging" ? "Saving…" : manager ? `Approve as ${soldBy}` : "Approve and finish"}
            </button>
            <button type="button" onClick={() => { setGate(null); setGateErr(null); setMgr({ email: "", password: "" }); }} className="h-11 w-full rounded-lg text-sm font-medium text-store-muted hover:bg-store-sunken">
              Cancel — come back in exchange hours
            </button>
          </form>
        </div>
      )}

      {/* ---------- the bill went through ---------- */}
      {done && (
        <div role="dialog" aria-modal="true" aria-labelledby="done-title" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-store-panel p-6 text-center shadow-xl">
            <p id="done-title" className="text-sm font-semibold uppercase tracking-wide text-emerald-700">{done.credit_note ? "Exchange done · credit note" : "Bill done"}</p>
            <p className="mt-1 font-mono text-lg font-bold">{done.bill_no}</p>
            <p className="mt-2 text-4xl font-bold tabular-nums">{money(done.credit_note ? done.credit_note.amount : done.total)}</p>
            {done.credit_note && (
              <p className="mt-2 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
                Credit note <b className="font-mono">{done.credit_note.no}</b>, valid till <b>{done.credit_note.valid_until}</b>. It is printed on the bill.
              </p>
            )}
            <div className="mt-6 grid grid-cols-2 gap-2">
              <a href={`/sale/${done.id}/receipt?print=1`} target="_blank" rel="noopener"
                 className="col-span-2 flex h-12 items-center justify-center gap-2 rounded-xl border-2 border-store-nomad font-semibold text-store-nomad hover:bg-store-sunken">
                <Printer className="h-5 w-5" aria-hidden /> Print receipt
              </a>
              <Link href={`/bills?bill=${done.id}`} className="flex h-12 items-center justify-center rounded-xl border border-store-line font-semibold hover:bg-store-sunken">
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

// Edit price on a bill line (v36, LD-686): the store price stays; an extra per piece is added on top
// and needs a reason — from the list, or typed in through "Other" (it joins the list once the bill
// goes through). "Stitch to order": the size is made for the customer — billed now, no stock used,
// handed over later — offered only for a size stock can't cover and with no sticker scanned.
const OTHER = "__other__";
function ExtraEditor({
  line, reasons, stitch, canStitch, onSave, onCancel,
}: {
  line: Line; reasons: string[]; stitch: boolean; canStitch: boolean;
  onSave: (x: { extra: number; reason: string | null; toOrder: boolean }) => void; onCancel: () => void;
}) {
  const listed = (r?: string | null) => (r ? reasons.find((x) => x.toLowerCase() === r.trim().toLowerCase()) : undefined);
  const [amount, setAmount] = useState(line.extra ? String(line.extra) : "");
  const [pick, setPick] = useState<string>(line.reason ? listed(line.reason) ?? OTHER : stitch ? listed("Stitching") ?? "" : "");
  const [typed, setTyped] = useState(line.reason && !listed(line.reason) ? line.reason : "");
  const [toOrder, setToOrder] = useState(stitch || !!line.toOrder);
  const extra = amount.trim() === "" ? 0 : Math.round(Number(amount) * 100) / 100;
  const reason = (pick === OTHER ? typed : pick).trim().replace(/\s+/g, " ");
  const bad = !Number.isFinite(extra) || extra < 0 || extra > 50000 ? "Enter ₹0 to ₹50,000."
    : extra > 0 && reason.length < 2 ? "Pick or type the reason for the extra charge." : null;
  const field = "h-11 rounded-lg border border-store-line bg-store-panel px-3 text-base outline-none focus-visible:border-store-nomad focus-visible:ring-2 focus-visible:ring-store-nomad/30";
  return (
    <form className="sticky left-4 max-w-[calc(100vw-4rem)] space-y-3 lg:static lg:max-w-none" onSubmit={(e) => { e.preventDefault(); if (bad) return; onSave({ extra, reason: extra > 0 ? listed(reason) ?? reason : null, toOrder }); }}>
      <p className="text-sm font-semibold">{line.name} · {line.size} <span className="font-normal text-store-muted">— store price {money(line.price)}</span></p>
      <div className="flex flex-wrap items-end gap-3">
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Extra charge per piece (₹)</span>
          <input autoFocus inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))}
                 placeholder="e.g. 200" className={`${field} w-40 tabular-nums`} />
        </label>
        {extra > 0 && (
          <label className="block min-w-[12rem] flex-1 text-sm">
            <span className="mb-1 block font-medium">Reason <span className="text-rose-600">*</span></span>
            <select value={pick} onChange={(e) => setPick(e.target.value)} className={`${field} w-full`}>
              <option value="">Choose a reason…</option>
              {reasons.map((r) => <option key={r} value={r}>{r}</option>)}
              <option value={OTHER}>Other — type a reason…</option>
            </select>
          </label>
        )}
        {extra > 0 && pick === OTHER && (
          <label className="block min-w-[12rem] flex-1 text-sm">
            <span className="mb-1 block font-medium">Type the reason</span>
            <input autoFocus value={typed} maxLength={40} onChange={(e) => setTyped(e.target.value)} placeholder="e.g. Sleeve shortening" className={`${field} w-full`} />
            <span className="mt-1 block text-xs text-store-muted">It is added to the list once this bill goes through.</span>
          </label>
        )}
      </div>
      {canStitch && <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" checked={toOrder} onChange={(e) => setToOrder(e.target.checked)} className="mt-0.5 h-5 w-5 accent-indigo-700" />
        <span><b>Stitch to order — hand over later.</b> <span className="text-store-muted">No stock is used; the bill shows it is still to be handed over, and Home lists it until it is.</span></span>
      </label>}
      {bad && amount.trim() !== "" && <p role="alert" className="text-sm font-medium text-rose-700">{bad}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <button disabled={!!bad} className="h-11 rounded-lg bg-store-nomad px-5 font-semibold text-white disabled:opacity-50 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-store-nomad/30">
          {extra > 0 ? `Save — ${money(line.price + extra)} a piece` : toOrder ? "Save" : "Save — no extra"}
        </button>
        <button type="button" onClick={onCancel} className="h-11 rounded-lg px-4 text-sm font-medium text-store-muted hover:bg-store-panel">Cancel</button>
        {(line.extra ?? 0) > 0 && (
          <button type="button" onClick={() => onSave({ extra: 0, reason: null, toOrder })} className="ml-auto h-11 rounded-lg px-4 text-sm font-medium text-rose-700 hover:bg-rose-50">
            Remove the extra
          </button>
        )}
      </div>
    </form>
  );
}
