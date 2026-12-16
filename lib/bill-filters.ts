// Store Bills filters: URL params -> what the list and the CSV show. Pure (no
// imports) so scripts/check-bill-filters.mjs can run it with plain node.

export const PERIODS = [["today", "Today"], ["yesterday", "Yesterday"], ["7d", "7 days"], ["month", "Month"], ["custom", "Dates…"]] as const;

export type BillFilters = { period: string; from: string; to: string; q: string; paid: string; by: string; type: string };
export type BillRow = {
  id: number; bill_no: string; customer_name: string | null; customer_phone: string | null; sold_by: string | null;
  payment_method: string | null; total: number; status: string; exchange: boolean; at: string; day: string; pcs: number;
};

// a day the database will accept: 2026-02-31 and friends are refused
const realDay = (s?: string) =>
  s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s ? s : null;

export function billFilters(sp: Record<string, string | undefined>, now = Date.now()): BillFilters {
  // India time, whatever zone the server is in
  const day = (back: number) => new Date(now + 330 * 60_000 - back * 86_400_000).toISOString().slice(0, 10);
  const period = PERIODS.some(([p]) => p === sp.period) ? sp.period! : "7d";
  let from = day(0);
  let to = from;
  if (period === "yesterday") from = to = day(1);
  else if (period === "7d") from = day(6);
  else if (period === "month") from = to.slice(0, 8) + "01";
  else if (period === "custom") {
    from = realDay(sp.from) ?? from;
    to = realDay(sp.to) ?? from;
    if (to < from) [from, to] = [to, from];
  }
  const q = (sp.q ?? "").trim();
  return {
    period, from, to,
    q: q.length >= 2 ? q : "",
    paid: ["upi", "cash", "card"].includes(sp.paid ?? "") ? sp.paid! : "",
    by: sp.by ?? "",
    type: ["exchange", "void"].includes(sp.type ?? "") ? sp.type! : "",
  };
}

export function billsQuery(f: BillFilters & { bill?: number }): string {
  const p = new URLSearchParams();
  if (f.period !== "7d") p.set("period", f.period);
  if (f.period === "custom") { p.set("from", f.from); p.set("to", f.to); }
  for (const k of ["q", "paid", "by", "type"] as const) if (f[k]) p.set(k, f[k]);
  if (f.bill) p.set("bill", String(f.bill));
  return p.toString();
}

/** "cash + upi" -> ["cash","upi"]. Old "credit" means card. */
export const payTokens = (pm: string | null) =>
  (pm || "cash").toLowerCase().split(/[^a-z]+/).filter(Boolean).map((t) => (t === "credit" ? "card" : t));

const METHOD: Record<string, string> = { upi: "UPI", cash: "Cash", card: "Card", other: "Other", split: "Split" };
export const methodName = (t: string) => METHOD[t] ?? t;
/** How a bill was paid, for people: "Cash + UPI", "Nothing due". */
export const payName = (pm: string | null) => (pm === "none" ? "Nothing due" : payTokens(pm).map(methodName).join(" + "));

export const filterBills = (rows: BillRow[], f: BillFilters) =>
  rows.filter((r) =>
    (!f.paid || payTokens(r.payment_method).includes(f.paid)) &&
    (!f.by || r.sold_by === f.by) &&
    (!f.type || (f.type === "void" ? r.status !== "completed" : r.exchange)));

/** Totals of the completed bills shown. A split bill's amounts aren't stored per method, so it is its own bucket. */
export function sumBills(rows: BillRow[]) {
  let bills = 0, pcs = 0, total = 0;
  const paid: Record<string, number> = {};
  for (const r of rows) {
    if (r.status !== "completed") continue;
    bills++; pcs += r.pcs; total += r.total;
    const t = payTokens(r.payment_method);
    const key = t.length > 1 ? "split" : t[0];
    if (r.total && key !== "none") paid[key] = (paid[key] || 0) + r.total;
  }
  return { bills, pcs, total, paid };
}
