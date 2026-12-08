import { NextRequest, NextResponse } from "next/server";
import { unstable_noStore as noStore } from "next/cache";
import { parsePrint, logPrint, restickError } from "@/lib/restick";

export const dynamic = "force-dynamic";

// POST /api/label-prints {restick_id?, style_code?, what, labels, by?}
// The label sheet records every print here; Admin → QR Re-stick (POS) and
// QR Labels (IMS) show the log. A record only, so no PIN — like the old
// "mark printed" call it replaces.
export async function POST(req: NextRequest) {
  noStore();
  const p = parsePrint(await req.json().catch(() => ({})));
  if (typeof p === "string") return NextResponse.json({ error: "bad_input", message: p }, { status: 400 });
  try {
    await logPrint(p);
    return NextResponse.json({ ok: true });
  } catch (err) {
    const e = restickError(err);
    return NextResponse.json(e, { status: e.status });
  }
}
