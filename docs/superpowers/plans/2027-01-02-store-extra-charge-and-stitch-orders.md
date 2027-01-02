# Store extra charge + stitch-to-order — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A store bill line can carry an extra charge with a reason, and a size not in stock can be billed as
a stitched-to-order piece that takes no stock and is marked handed over later.

**Architecture:** One migration (IMS `db/ims-store-orders-v36.sql`, generated from the live function bodies)
adds the columns + reasons table and replaces `store_checkout`, `void_sale`, `returnable_qty`. The POS route
validates and prices; the counter edits; bill/receipt show; Home lists orders to hand over.

**Tech Stack:** Neon Postgres (plpgsql), Next.js 14 POS (`e:\vhagar-pos`), `@/lib/db` `sql`.

**Spec:** `docs/superpowers/specs/2027-01-02-store-extra-charge-and-stitch-orders-design.md`

## Global Constraints
- Build v36 from the LIVE bodies (store_checkout md5 1f1937973a04ebe3afe6379b9e19c9ed, void_sale 1d5b6894…,
  returnable_qty e0f8f243…); re-check the hashes right before applying.
- Apply v36 BEFORE pushing the POS: bill pages will read the new columns.
- Tests that write bills run on a Neon branch, never live.
- The IMS app is not deployed in this release.

## Review Focus
- A bill with ONLY a to-order line (no stock lines) → bill made, total = that line, no stock change.
- Voiding a bill with a to-order line → stock unchanged for that size; other lines restored as before.
- A typed reason differing only in case from a listed one ("stitching") → no duplicate in the list.
- Exchange of a bill with an extra on an in-stock line → valued without the extra; a to-order line → refused.
- Replay (same checkoutId) → the first bill back, nothing added twice.

### Task 1: v36 migration + check (IMS repo, db/ and scripts/)
- [ ] Generate `db/ims-store-orders-v36.sql` from scratch `fns/*.sql` with asserted replacements.
- [ ] `scripts/check-store-orders.mjs` (applies v36 in a transaction, always rolls back): extra + reason stored
  and in unit_price; to-order line → no stock movement, stock unchanged, total right; only-to-order bill; reason
  added once (case-insensitive); extra without reason refused; void leaves to-order stock alone; returnable 0
  for to-order; exchange value excludes extra; replay returns the same bill.
- [ ] Run on a fresh Neon branch of live: all ok; existing store checks (exchange, topup, sales, inventory) still ok.

### Task 2: POS server
- [ ] `lib/store-checkout.ts`: parse extra/reason/to_order; price = store price + extra; exchange valuation − extra.
- [ ] `lib/exchange.ts`: price − extra. `app/api/store/charge-reasons` GET; `app/api/store/orders` GET + POST hand-over.

### Task 3: POS screens
- [ ] Counter: Edit price panel, Stitch to order, payload, confirm excludes to-order.
- [ ] Bill + receipt lines; Home "To hand over" card.
- [ ] tsc, build (store + booth), browser test on the branch (desktop + phone).

### Task 4: Release
- [ ] Backup, re-check hashes, apply v36 live, push POS, verify `/api/version` and a read of the new columns.
