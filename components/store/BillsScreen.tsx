"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Download, Search, X } from "lucide-react";
import { money } from "@/lib/format";
import { PERIODS, billsQuery, methodName, payName, type BillFilters, type BillRow, type sumBills } from "@/lib/bill-filters";

// The store's Bills screen. PC: list | bill preview | actions, nothing scrolls
// but the list. Phone: the list alone; a tap opens the bill page.
const desktop = () => window.matchMedia("(min-width: 1024px)").matches;

const field = "h-11 rounded-lg border border-store-line bg-store-panel text-sm outline-none focus-visible:border-store-nomad focus-visible:ring-2 focus-visible:ring-store-nomad/30";
const Tag = ({ children, red }: { children: React.ReactNode; red?: boolean }) => (
  <span className={`ml-2 inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold no-underline ${red ? "bg-rose-100 text-rose-800" : "bg-amber-100 text-amber-900"}`}>{children}</span>
);

export default function BillsScreen({ filters, rows, totals, sellers, selectedId, linkedBill, capped, children }: {
  filters: BillFilters;
  rows: BillRow[];
  totals: ReturnType<typeof sumBills>;
  sellers: string[];
  selectedId: number | null;
  linkedBill: number | null; // ?bill= in the address
  capped: number | null; // the list was cut at this many
  children: React.ReactNode; // preview + actions of the selected bill
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [picked, setPicked] = useState<number | null>(null);
  const [text, setText] = useState(filters.q);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const typing = useRef(false);
  const latest = useRef(filters); // what was last asked for, so quick clicks add up
  const active = pending && picked ? picked : selectedId;

  useEffect(() => { latest.current = filters; if (!typing.current) setText(filters.q); }, [filters]);
  useEffect(() => () => clearTimeout(timer.current), []);
  // a link to one bill (from Home, Counter…) opened on a phone goes to the bill page
  useEffect(() => { if (linkedBill && !desktop()) router.replace(`/sale/${linkedBill}`); }, [linkedBill, router]);

  const go = (next: Partial<BillFilters>, bill?: number) => {
    clearTimeout(timer.current);
    typing.current = false;
    latest.current = { ...latest.current, ...next };
    const qs = billsQuery({ ...latest.current, bill });
    start(() => router.replace(qs ? `/bills?${qs}` : "/bills", { scroll: false }));
  };
  const type = (v: string) => {
    setText(v);
    typing.current = true;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => go({ q: v.trim().length >= 2 ? v.trim() : "" }), 300);
  };
  const pick = (e: React.MouseEvent, id: number) => {
    if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || !desktop()) return; // phones and new-tab clicks follow the link
    e.preventDefault();
    setPicked(id);
    go({}, id);
  };

  const filtered = filters.q || filters.paid || filters.by || filters.type;
  // serial number of each counted bill: the oldest is 1, so the newest (top of the list) carries the
  // same number as the count in the header. A voided bill is not counted there, so it gets a dash.
  const serial = useMemo(() => {
    const m = new Map<number, number>();
    let n = 0;
    for (let i = rows.length - 1; i >= 0; i--) if (rows[i].status === "completed") m.set(rows[i].id, ++n);
    return m;
  }, [rows]);
  const select = (label: string, key: "paid" | "by" | "type", options: [string, string][]) => (
    <select aria-label={label} value={filters[key]} onChange={(e) => go({ [key]: e.target.value })}
            className={`${field} min-w-0 px-2 text-xs 2xl:text-sm ${filters[key] ? "border-store-nomad font-semibold" : ""}`}>
      {options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
    </select>
  );

  return (
    <div className="lg:flex lg:h-full print:block print:h-auto">
      <section aria-label="Bill list" className="flex flex-col border-store-line bg-store-panel lg:min-h-0 lg:w-[340px] lg:shrink-0 lg:border-r 2xl:w-[460px] print:hidden">
        <div className="space-y-2 border-b border-store-line p-3">
          <div className="flex items-center gap-2">
            <h1 className="flex-1 text-xl font-semibold tracking-tight">Bills</h1>
            <a href={`/api/sales/export?view=bills&${billsQuery(filters)}`} className={`${field} inline-flex items-center gap-2 px-3 font-medium hover:bg-store-sunken`}>
              <Download className="h-4 w-4" aria-hidden /> CSV
            </a>
          </div>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-store-muted" aria-hidden />
            <input value={text} onChange={(e) => type(e.target.value)} aria-label="Search all bills" placeholder="All bills: no, name, mobile, item"
                   className={`${field} w-full pl-9 pr-10`} />
            {text && (
              <button onClick={() => { setText(""); go({ q: "" }); }} aria-label="Clear search"
                      className="absolute right-0 top-0 flex h-11 w-10 items-center justify-center text-store-muted hover:text-store-ink">
                <X className="h-4 w-4" aria-hidden />
              </button>
            )}
          </div>
          <div role="group" aria-label="Period" className="grid grid-cols-5 gap-1 rounded-lg bg-store-sunken p-1">
            {PERIODS.map(([p, label]) => {
              const on = !filters.q && filters.period === p;
              return (
                <button key={p} aria-pressed={on} onClick={() => { setText(""); go({ period: p, q: "" }); }}
                        className={`h-9 whitespace-nowrap rounded-md text-xs font-medium 2xl:text-[13px] ${on ? "bg-store-nomad text-white" : "hover:bg-store-panel"}`}>
                  {label}
                </button>
              );
            })}
          </div>
          {!filters.q && filters.period === "custom" && (
            <div className="grid grid-cols-2 gap-2">
              {(["from", "to"] as const).map((k) => (
                <label key={k} className="flex items-center gap-2 text-xs capitalize text-store-muted">
                  {k}
                  <input type="date" value={filters[k]} onChange={(e) => e.target.value && go({ [k]: e.target.value })}
                         className={`${field} min-w-0 flex-1 px-2 text-store-ink`} />
                </label>
              ))}
            </div>
          )}
          <div className="grid grid-cols-3 gap-2">
            {select("Paid by", "paid", [["", "Paid: all"], ["upi", "UPI"], ["cash", "Cash"], ["card", "Card"]])}
            {select("Sold by", "by", [["", "By: all"], ...sellers.map((s): [string, string] => [s, s])])}
            {select("Bill type", "type", [["", "Type: all"], ["exchange", "Exchanges"], ["void", "Voided"]])}
          </div>
        </div>

        <div className="border-b border-store-line bg-store-sunken px-4 py-2 text-xs text-store-muted" aria-live="polite">
          <p className="text-base font-semibold tabular-nums text-store-ink">
            {totals.bills} bill{totals.bills === 1 ? "" : "s"} · {totals.pcs} pcs · {money(totals.total)}
          </p>
          <p className="tabular-nums">
            {Object.entries(totals.paid).map(([k, v]) => `${methodName(k)} ${money(v)}`).join(" · ") || "Nothing collected"}
          </p>
          {filters.q && <p>Search results from all dates</p>}
          {capped && <p className="font-semibold text-store-garnet">Only the latest {capped} are shown — narrow the search or dates.</p>}
          {filtered && (
            <button onClick={() => { setText(""); go({ q: "", paid: "", by: "", type: "" }); }} className="font-semibold text-store-nomad underline">
              Clear filters
            </button>
          )}
        </div>

        <ul className="lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:overscroll-contain">
          {rows.length === 0 && (
            <li className="px-4 py-10 text-center text-sm text-store-muted">{filtered ? "No bill matches that." : "No bills for these days."}</li>
          )}
          {rows.map((r, i) => (
            <li key={r.id}>
              {rows[i - 1]?.day !== r.day && (
                <p className="px-4 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-store-muted">{r.day}</p>
              )}
              <Link href={`/sale/${r.id}`} onClick={(e) => pick(e, r.id)} aria-current={active === r.id ? "true" : undefined}
                    className={`flex min-h-[48px] items-center gap-3 border-b border-l-4 border-b-store-line border-l-transparent py-1.5 pl-3 pr-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-store-nomad/40 ${
                      active === r.id ? "lg:border-l-store-nomad lg:bg-store-canvas" : "hover:bg-store-canvas"}`}>
                <span aria-label={serial.has(r.id) ? `Number ${serial.get(r.id)}` : "Not counted"} className="w-7 shrink-0 text-right text-[11px] font-semibold tabular-nums text-store-muted">
                  {serial.get(r.id) ?? "–"}
                </span>
                <span className="min-w-0 flex-1">
                  <span className={`block text-sm font-medium ${r.status !== "completed" ? "text-store-muted line-through" : ""}`}>
                    {r.bill_no}{r.exchange && <Tag>Exchange</Tag>}{r.status !== "completed" && <Tag red>Void</Tag>}
                  </span>
                  <span className="block truncate text-xs text-store-muted">
                    {r.customer_name || "—"} · {r.at} · {r.pcs} pc{r.pcs === 1 ? "" : "s"} · {payName(r.payment_method)}
                  </span>
                </span>
                <span className={`text-sm font-semibold tabular-nums ${r.status !== "completed" ? "text-store-muted line-through" : ""}`}>{money(r.total)}</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <div aria-busy={pending} className={`hidden min-w-0 flex-1 transition-opacity lg:flex lg:min-h-0 print:block ${pending ? "opacity-50" : ""}`}>
        {children}
      </div>
    </div>
  );
}
