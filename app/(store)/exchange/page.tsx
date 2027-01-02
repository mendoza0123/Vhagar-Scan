"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Search, ArrowRight } from "lucide-react";
import { money } from "@/lib/format";
import { normalizePhone } from "@/lib/phone";
import type { CreditNote, ExchangeBill, ExchangeRules } from "@/lib/exchange";
import { PageHeader } from "@/components/store/StoreShell";
import TrainingVideo from "@/components/store/TrainingVideo";
import { COUNTER_KEY, type ExchangeInBill } from "@/components/store/counter-bill";

// Exchange: find the bill, pick what comes back, then carry on at the Counter —
// the replacement pieces are scanned there and the customer pays any extra. The store
// gives no credit notes and no refunds: the new pieces must come to the same or more.

const CN_STATE: Record<CreditNote["state"], { text: string; cls: string }> = {
  open: { text: "Can be used", cls: "bg-emerald-50 text-emerald-800" },
  used: { text: "Used", cls: "bg-store-sunken text-store-muted" },
  expired: { text: "Expired", cls: "bg-rose-50 text-rose-800" },
  cancelled: { text: "Cancelled", cls: "bg-store-sunken text-store-muted" },
};

export default function ExchangePage() {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [rules, setRules] = useState<ExchangeRules | null>(null);
  const [bills, setBills] = useState<ExchangeBill[] | null>(null);
  const [bill, setBill] = useState<ExchangeBill | null>(null);
  const [pick, setPick] = useState<Record<number, number>>({});
  const [notes, setNotes] = useState<CreditNote[] | null>(null);
  const box = useRef<HTMLInputElement>(null);

  const open = useCallback((b: ExchangeBill) => {
    setBill(b);
    // a scanned piece is already picked
    setPick(Object.fromEntries(b.lines.filter((l) => l.scanned && l.left > 0).map((l) => [l.item, 1])));
  }, []);

  const find = useCallback(async (text: string) => {
    setBusy(true); setErr(null); setBill(null);
    try {
      const r = await fetch(`/api/exchange?q=${encodeURIComponent(text.trim())}`, { cache: "no-store" });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.message || "Could not search. Try again.");
      setRules(d.rules);
      if (text.trim().length < 3) { setBills(null); return; }
      setBills(d.bills);
      if (d.bills.length === 1) open(d.bills[0]);
    } catch (e: any) {
      setErr(e instanceof TypeError ? "No signal — try again." : e.message);
    } finally {
      setBusy(false);
    }
  }, [open]);

  useEffect(() => {
    const b = new URLSearchParams(window.location.search).get("bill") || "";
    setQ(b);
    find(b);
    fetch("/api/credit-notes", { cache: "no-store" }).then((r) => (r.ok ? r.json() : { notes: [] })).then((d) => setNotes(d.notes)).catch(() => setNotes([]));
  }, [find]);

  const back = bill ? bill.lines.filter((l) => (pick[l.item] || 0) > 0) : [];
  const value = back.reduce((s, l) => s + l.price * pick[l.item], 0);
  const pcs = back.reduce((n, l) => n + pick[l.item], 0);

  function toCounter() {
    if (!bill || !back.length) return;
    const exchange: ExchangeInBill = {
      of: bill.id, bill_no: bill.bill_no,
      lines: back.map((l) => ({ item: l.item, sku: l.sku, name: l.name, size: l.size, price: l.price, qty: pick[l.item], codes: l.scanned ? [l.scanned] : [] })),
    };
    let cur: any = {};
    try { cur = JSON.parse(localStorage.getItem(COUNTER_KEY) || "null") || {}; } catch { /* start fresh */ }
    if (cur.unsure) { setErr("The bill at the Counter got no answer yet. Open the Counter and press Charge again first."); return; }
    // the pieces already scanned at the counter stay; this is a new bill, so no old one-time key
    localStorage.setItem(COUNTER_KEY, JSON.stringify({
      ...cur, ckey: null, credit: null, exchange,
      name: bill.customer_name || "", phone: normalizePhone(bill.customer_phone) || "", email: bill.customer_email || "",
    }));
    router.push("/counter");
  }

  return (
    <>
      <PageHeader
        title="Exchange"
        subtitle={rules ? `Within ${rules.days} days of the bill${rules.from && rules.to ? ` · ${rules.from} to ${rules.to}` : " · any time of day"} · exchange only: no refund, no credit note` : "Exchange only — no refund, no credit note"}
        actions={<TrainingVideo id="exchange-a-piece" />}
      />
      <div className="grid gap-4 px-4 pb-6 pt-2 lg:grid-cols-[minmax(0,1fr)_360px] lg:px-6">
        <section className="min-w-0 space-y-3">
          <form onSubmit={(e) => { e.preventDefault(); find(q); box.current?.select(); }} className="flex gap-2">
            <div className="relative min-w-0 flex-1">
              <label htmlFor="ex-q" className="sr-only">Bill number, mobile or tag</label>
              <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-store-muted" aria-hidden />
              <input id="ex-q" ref={box} value={q} onChange={(e) => setQ(e.target.value)} autoFocus autoComplete="off"
                     placeholder="Scan the tag, or type the bill no / mobile"
                     className="h-14 w-full rounded-xl border-2 border-store-nomad bg-store-panel pl-12 pr-4 text-base outline-none focus-visible:ring-4 focus-visible:ring-store-nomad/20 sm:text-lg" />
            </div>
            <button disabled={busy} className="h-14 rounded-xl bg-store-nomad px-5 font-semibold text-white disabled:opacity-50 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-store-nomad/30">
              {busy ? "…" : "Find"}
            </button>
          </form>

          {rules && !rules.open_now && (
            <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5 text-sm font-medium text-amber-900">
              Exchanges are from {rules.from} to {rules.to}. A manager has to approve one made now — the Counter asks for it at the end.
            </p>
          )}
          {err && <p role="alert" className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2.5 text-sm font-medium text-rose-800">{err}</p>}

          {bills && bills.length === 0 && (
            <p className="rounded-2xl border border-dashed border-store-line bg-store-panel px-4 py-12 text-center text-sm text-store-muted">
              No store bill matches “{q.trim()}”. Try the mobile number, or the bill number printed at the top of the bill.
            </p>
          )}

          {bills && bills.length > 1 && (
            <ul className="divide-y divide-store-line overflow-hidden rounded-2xl border border-store-line bg-store-panel">
              {bills.map((b) => (
                <li key={b.id}>
                  <button onClick={() => open(b)} aria-pressed={bill?.id === b.id}
                          className={`flex min-h-[56px] w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-store-canvas focus-visible:bg-store-sunken focus-visible:outline-none ${bill?.id === b.id ? "bg-store-sunken" : ""}`}>
                    <span className="min-w-0 flex-1">
                      <span className="block font-mono text-xs font-semibold text-store-nomad">{b.bill_no}</span>
                      <span className="block truncate text-sm">{b.customer_name || "—"} · {b.lines.length} item{b.lines.length === 1 ? "" : "s"}</span>
                    </span>
                    <span className={`text-right text-xs ${b.too_old ? "font-semibold text-rose-700" : "text-store-muted"}`}>{b.date}<br />{ago(b.days_ago)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          {bill && (
            <div className="overflow-hidden rounded-2xl border border-store-line bg-store-panel">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 border-b border-store-line px-4 py-3">
                <p><span className="font-mono text-sm font-bold">{bill.bill_no}</span> <span className="text-sm text-store-muted">· {bill.customer_name || "—"}</span></p>
                <p className="text-sm text-store-muted">{bill.date} · {ago(bill.days_ago)}</p>
              </div>
              {bill.too_old ? (
                <p className="px-4 py-8 text-center text-sm font-medium text-rose-800">
                  This bill is {bill.days_ago} days old. Exchanges are allowed within {rules?.days} days only.
                </p>
              ) : (
                <ul className="divide-y divide-store-line">
                  {bill.lines.map((l) => {
                    const n = pick[l.item] || 0;
                    return (
                      <li key={l.item} className={`flex items-center gap-3 px-4 py-3 ${l.left === 0 ? "opacity-60" : ""}`}>
                        <span className="h-14 w-12 shrink-0 overflow-hidden rounded-lg bg-store-sunken">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          {l.image && <img src={l.image} alt="" referrerPolicy="no-referrer" className="h-full w-full object-cover" />}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex gap-1 text-sm font-semibold"><span className="truncate">{l.name}</span><span className="shrink-0 text-store-muted">· {l.size}</span></span>
                          <span className="block text-xs text-store-muted">{l.to_order ? "Stitched to order — can't be exchanged" : <>{money(l.price)} paid{l.qty > 1 ? " each" : ""} · bought {l.qty}{l.left < l.qty ? ` · ${l.qty - l.left} already exchanged` : ""}</>}</span>
                          {l.scanned && <span className="block font-mono text-xs text-store-ok">Tag {l.scanned}</span>}
                        </span>
                        <span className="flex items-center gap-1">
                          <button onClick={() => setPick({ ...pick, [l.item]: n - 1 })} disabled={n <= 0} aria-label={`One less ${l.name} ${l.size}`}
                                  className="h-11 w-11 rounded-lg border border-store-line text-lg font-bold hover:bg-store-sunken disabled:opacity-30">−</button>
                          <span className="w-8 text-center font-semibold tabular-nums">{n}</span>
                          <button onClick={() => setPick({ ...pick, [l.item]: n + 1 })} disabled={n >= l.left} aria-label={`One more ${l.name} ${l.size}`}
                                  className="h-11 w-11 rounded-lg border border-store-line text-lg font-bold hover:bg-store-sunken disabled:opacity-30">+</button>
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
              {!bill.too_old && (
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-store-line bg-store-canvas px-4 py-3">
                  <p className="text-sm">{pcs ? <>Coming back: <b>{pcs} pc{pcs === 1 ? "" : "s"}</b> · <b className="tabular-nums">{money(value)}</b></> : "Pick the pieces that are coming back."}</p>
                  <button onClick={toCounter} disabled={!pcs}
                          className="inline-flex h-12 items-center gap-2 rounded-xl bg-store-nomad px-5 font-semibold text-white disabled:opacity-40 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-store-nomad/30">
                    Continue at the Counter <ArrowRight className="h-4 w-4" aria-hidden />
                  </button>
                </div>
              )}
            </div>
          )}
        </section>

        <aside className="lg:self-start">
          <div className="overflow-hidden rounded-2xl border border-store-line bg-store-panel">
            <h2 className="border-b border-store-line px-4 py-3 text-sm font-semibold">Credit notes</h2>
            {!notes ? <p className="px-4 py-6 text-sm text-store-muted">Loading…</p>
              : notes.length === 0 ? <p className="px-4 py-6 text-sm text-store-muted">None given yet. One is made when a customer returns more than they take.</p>
              : (
                <ul className="divide-y divide-store-line">
                  {notes.map((c) => (
                    <li key={c.note_no} className="px-4 py-3 text-sm">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="font-mono font-bold">{c.note_no}</span>
                        <span className="font-semibold tabular-nums">{money(c.balance)}{c.balance < c.amount && c.balance > 0 ? <span className="font-normal text-store-muted"> of {money(c.amount)}</span> : null}</span>
                      </div>
                      <p className="truncate text-xs text-store-muted">{c.customer_name || "—"} · {c.customer_phone || "—"}</p>
                      <p className="mt-1 flex items-center justify-between gap-2 text-xs">
                        <span className={`rounded-full px-2 py-0.5 font-semibold ${CN_STATE[c.state].cls}`}>{CN_STATE[c.state].text}</span>
                        <span className="text-store-muted">till {c.valid_until} · <Link href={`/bills?bill=${c.sale_id}`} className="font-medium text-store-nomad hover:underline">{c.bill_no}</Link></span>
                      </p>
                    </li>
                  ))}
                </ul>
              )}
          </div>
        </aside>
      </div>
    </>
  );
}
const ago = (d: number) => (d === 0 ? "today" : d === 1 ? "yesterday" : `${d} days ago`);
