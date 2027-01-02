# Store counter: extra charge with a reason, and stitched-to-order pieces

Date: 2 Jan 2027 · Status: approved by the user ("order to hand over later, go ahead and make it live")

## Why
A customer wanted SPARROW 03 · 2XL (VH-SP03-2XL); that size was not in stock anywhere. The store can stitch
it and charge extra. Today the counter can't: the server sets every store price itself (flat prices), and a
size that isn't in stock anywhere is booked as "found at the counter" and sold — false for a piece that
doesn't exist yet.

## What the user asked for / decided
- On a bill line: **Edit price** → enter how much **extra** is charged → a **reason** is required and offered
  from a list (Stitching, Alteration, Customise design, Embroidery / name, Express delivery), with **Other** to
  type one, which then **joins the list** for next time.
- A stitched piece is **an order handed over later** (option A): billed and paid now, **no stock moves**, the bill
  shows it is still owed, and it is marked handed over when it is.

## Design (builder's calls marked ✱)
- `sale_items` gets `extra` (₹ per piece, included in `unit_price`), `extra_reason`, `to_order`,
  `handed_over_at`, `handed_over_by` (IMS `db/ims-store-orders-v36.sql`). CHECKs: extra ≥ 0; extra > 0 needs a
  reason; a to-order line is a sold line. Table `store_charge_reasons` (seeded); a reason typed through Other
  is added when the bill goes through ✱ (not while typing, so an abandoned bill adds nothing).
- `store_checkout` (from the LIVE body, md5 1f19379…): stock lines go through `store_topup` + `process_sale_at`
  as today, then get their extra + reason; to-order lines are inserted straight into `sale_items` — no stock
  taken, no sticker, no "found" stock. A size may appear once among stock lines.
- `void_sale`: a to-order line puts nothing back into stock (it never took any).
- Exchange ✱: a to-order (stitched) line can't be exchanged (`returnable_qty` = 0); an extra charge is a service
  and is not given back — a returned piece is valued at its price without the extra (SQL and the two app-side
  valuations in `lib/store-checkout.ts` / `lib/exchange.ts`).
- Server (`lib/store-checkout.ts`): price = store price + extra (extra 0–₹50,000, 2–40 char reason); a to-order
  line carries no stickers.
- Counter: "Edit price" under each line's price → extra ₹ + reason list (+ Other → type) + "Stitch to order —
  hand over later (no stock used)". A line not in stock anywhere offers **Stitch to order** right on the row;
  to-order lines are left out of the "not in stock anywhere — add it?" confirm.
- Bill / 3-inch receipt: under the item — "+ ₹200 Stitching", and "To be stitched — hand over later" /
  "Handed over 5 Jan".
- Hand over ✱: store Home gets a **To hand over** card (customer, mobile, bill, item, reason, days waiting) with a
  **Handed over** button (any signed-in store staff), via `/api/store/orders`.
- Any signed-in store staff may add an extra ✱ (it raises the price; the store never lowers one).

## Non-goals
- No IMS app change in this release (the IMS folder holds another session's uncommitted, not-live work; an IMS
  deploy would ship it). IMS bill views show the line price (incl. extra) without the reason until a later pass.
- No partial lines (1 from stock + 1 stitched of the same size on one bill) ✱.
