// node scripts/check-bill-filters.mjs — the store Bills screen's dates, filters and totals.
import assert from "node:assert/strict";
import { billFilters, billsQuery, filterBills, sumBills, payName } from "../lib/bill-filters.ts";

const now = Date.parse("2026-12-15T20:00:00Z"); // already 16 Dec in India
const span = (sp) => { const f = billFilters(sp, now); return `${f.from} ${f.to}`; };
assert.equal(span({}), "2026-12-10 2026-12-16"); // default: 7 days
assert.equal(span({ period: "today" }), "2026-12-16 2026-12-16");
assert.equal(span({ period: "yesterday" }), "2026-12-15 2026-12-15");
assert.equal(span({ period: "month" }), "2026-12-01 2026-12-16");
assert.equal(span({ period: "custom", from: "2026-12-14", to: "2026-12-12" }), "2026-12-12 2026-12-14"); // swapped
assert.equal(span({ period: "custom", from: "2026-02-31", to: "junk" }), "2026-12-16 2026-12-16"); // never reaches the database
assert.equal(billFilters({ q: " a " }).q, "");
assert.equal(billsQuery(billFilters({}, now)), "");
assert.equal(billsQuery({ ...billFilters({ period: "month", paid: "upi" }, now), bill: 7 }), "period=month&paid=upi&bill=7");

const bill = (o) => ({ status: "completed", pcs: 1, total: 100, payment_method: "upi", sold_by: "A", exchange: false, ...o });
const rows = [bill({}), bill({ payment_method: "cash + upi", sold_by: "B" }), bill({ status: "void" }), bill({ payment_method: "none", total: 0, exchange: true })];
const by = (sp) => filterBills(rows, billFilters(sp, now)).length;
assert.equal(by({ paid: "upi" }), 3);
assert.equal(by({ paid: "cash" }), 1);
assert.equal(by({ by: "B" }), 1);
assert.equal(by({ type: "void" }), 1);
assert.equal(by({ type: "exchange" }), 1);
assert.deepEqual(sumBills(rows), { bills: 3, pcs: 3, total: 200, paid: { upi: 100, split: 100 } });
assert.equal(payName("cash + upi"), "Cash + UPI");
assert.equal(payName("none"), "Nothing due");
console.log("bill filters: ok");
