import Link from "next/link";
import StaffBadge from "@/components/staff-badge";
import StoreFrame from "@/components/store/StoreFrame";
import StoreHome from "@/components/store/StoreHome";
import { storeUser } from "@/lib/store-user";

export const dynamic = "force-dynamic";

// The store POS (NEXT_PUBLIC_STORE_LOCATION set) opens on the PC counter.
const STORE = !!process.env.NEXT_PUBLIC_STORE_LOCATION;

const TILES = [
  ...(STORE ? [{ href: "/counter", label: "Counter", emoji: "🖥️", primary: true, sub: "PC + scanner billing" }] : []),
  { href: "/sell", label: "Scan & Sell", emoji: "📷", primary: !STORE, sub: STORE ? "Bill from a phone" : "Scan a tag, build the bill" },
  { href: "/find", label: "Find", emoji: "🔎", sub: "Scan a piece — rack or carton?" },
  { href: "/rack", label: "Move pieces", emoji: "➡️", sub: "To rack, display, or back to a carton" },
  { href: "/stock", label: "Live Stock", emoji: "📦", sub: "Inventory by style & size" },
  { href: "/sales", label: "Sales Log", emoji: "🧾", sub: "Today's bills & total" },
  { href: "/admin", label: "Admin & Labels", emoji: "⚙️", sub: "Prices + print QR labels" },
];

export default async function Home() {
  // the store POS opens on its own Home inside the store frame
  if (STORE) {
    const u = await storeUser();
    return <StoreFrame><StoreHome userName={u?.name ?? ""} /></StoreFrame>;
  }
  return (
    <main className="flex min-h-screen flex-col gap-4 p-5">
      <header className="pb-2 pt-6">
        <h1 className="text-3xl font-bold tracking-tight text-brand">{STORE ? "Vhagar Retail Store" : "Vhagar POS"}</h1>
        <p className="text-sm text-slate-500">{STORE ? "Kalher · store POS" : "Bharat Tex 2026 · scan-to-bill"}</p>
        <div className="pt-2"><StaffBadge /></div>
      </header>

      <nav className="grid grid-cols-1 gap-3">
        {TILES.map((t) => (
          <Link
            key={t.href}
            href={t.href}
            className={`flex items-center gap-4 rounded-2xl border p-5 shadow-sm transition active:scale-[0.99] ${
              t.primary ? "border-brand bg-brand text-white" : "border-slate-200 bg-white"
            }`}
          >
            <span className="text-3xl">{t.emoji}</span>
            <span>
              <span className="block text-lg font-semibold">{t.label}</span>
              <span className={`block text-sm ${t.primary ? "text-blue-100" : "text-slate-500"}`}>{t.sub}</span>
            </span>
          </Link>
        ))}
      </nav>

      <footer className="mt-auto pt-6 text-center text-xs text-slate-400">
        Vhagar Clothing · LD Group
      </footer>
    </main>
  );
}
