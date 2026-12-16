"use client";

import { createContext, useContext, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { LayoutDashboard, ScanBarcode, ReceiptText, Package, Repeat, LogOut, MoreHorizontal, X } from "lucide-react";

// The store ERP frame. On a PC it is a desktop application window: a title bar
// (store, clock, who is signed in) over a module sidebar and the work area. On a
// phone it becomes a compact header + a bottom tab bar. One frame, two layouts —
// the switch is the screen width (lg = 1024px): PCs and landscape tablets get the
// window, phones get the mobile view.

export type ShellUser = { name: string; role: string; manager: boolean };
const UserCtx = createContext<ShellUser>({ name: "", role: "", manager: false });
export const useStoreUser = () => useContext(UserCtx);

const NAV = [
  { href: "/", label: "Home", icon: LayoutDashboard },
  { href: "/counter", label: "Counter", icon: ScanBarcode },
  { href: "/bills", label: "Bills", icon: ReceiptText },
  { href: "/inventory", label: "Inventory", icon: Package },
  { href: "/exchange", label: "Exchange", icon: Repeat },
];
const PHONE_TABS = 4; // the rest sit under More

const ROLE_LABEL: Record<string, string> = { admin: "Admin", store_manager: "Store manager", cashier: "Cashier" };
const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "?";

function Clock() {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);
  if (!now) return null;
  return (
    <span className="tabular-nums">
      {now.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Kolkata" })}
      {" · "}
      {now.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" })}
    </span>
  );
}

export default function StoreShell({
  user, storeName, signOutAction, children,
}: {
  user: ShellUser;
  storeName: string;
  signOutAction: () => Promise<void>;
  children: React.ReactNode;
}) {
  const path = usePathname();
  const [menu, setMenu] = useState(false); // phone "More" sheet
  const active = (href: string) => (href === "/" ? path === "/" : path === href || path.startsWith(href + "/"));
  const current = NAV.find((n) => active(n.href))?.label ?? "Store";

  const signOut = (
    <form action={signOutAction}>
      <button type="submit"
              className="flex min-h-[44px] w-full items-center gap-2 rounded-lg px-3 text-sm font-medium text-store-garnet hover:bg-store-sunken focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-store-garnet/40">
        <LogOut className="h-4 w-4" aria-hidden /> Sign out
      </button>
    </form>
  );

  return (
    <UserCtx.Provider value={user}>
      <div className="flex h-dvh flex-col bg-store-canvas print:h-auto print:bg-white font-[family-name:var(--font-lexend)] text-store-ink">
        {/* ---------- title bar ---------- */}
        <header className="flex h-14 shrink-0 print:hidden items-center gap-4 bg-store-nomad px-4 text-store-dune lg:h-12">
          <Link href="/" className="flex items-center gap-3 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-store-dune/50">
            <span className="text-sm font-semibold tracking-[0.35em] text-white">VHAGAR</span>
            <span className="hidden h-4 w-px bg-store-dune/30 sm:block" aria-hidden />
            <span className="hidden text-sm sm:block">{storeName}</span>
          </Link>
          <span className="text-sm font-semibold text-white lg:hidden">· {current}</span>
          <div className="ml-auto hidden items-center gap-5 text-xs lg:flex">
            <Clock />
            <div className="group relative">
              <button className="flex items-center gap-2 rounded-full py-1 pl-1 pr-3 hover:bg-store-nomad-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-store-dune/50"
                      aria-haspopup="menu">
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-store-dune text-xs font-bold text-store-nomad">{initials(user.name)}</span>
                <span className="text-left leading-tight">
                  <span className="block text-sm font-medium text-white">{user.name}</span>
                  <span className="block text-[11px]">{ROLE_LABEL[user.role] ?? user.role}</span>
                </span>
              </button>
              <div role="menu"
                   className="invisible absolute right-0 top-full z-40 mt-1 w-48 rounded-xl border border-store-line bg-store-panel p-1 text-store-ink opacity-0 shadow-lg transition group-focus-within:visible group-focus-within:opacity-100 group-hover:visible group-hover:opacity-100">
                {signOut}
              </div>
            </div>
          </div>
          <span className="ml-auto flex h-8 w-8 items-center justify-center rounded-full bg-store-dune text-xs font-bold text-store-nomad lg:hidden" aria-label={user.name}>
            {initials(user.name)}
          </span>
        </header>

        <div className="flex min-h-0 flex-1 print:block">
          {/* ---------- module sidebar (PC) ---------- */}
          <nav aria-label="Modules" className="hidden w-56 shrink-0 flex-col border-r border-store-line bg-store-panel p-3 lg:flex">
            <p className="px-3 pb-2 pt-1 text-[11px] font-semibold uppercase tracking-[0.18em] text-store-muted">Store</p>
            {NAV.map(({ href, label, icon: Icon }) => (
              <Link key={href} href={href} aria-current={active(href) ? "page" : undefined}
                    className={`mb-0.5 flex min-h-[44px] items-center gap-3 rounded-lg px-3 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-store-nomad/40 ${
                      active(href) ? "bg-store-nomad text-white" : "text-store-ink hover:bg-store-sunken"}`}>
                <Icon className="h-[18px] w-[18px]" aria-hidden /> {label}
              </Link>
            ))}
            <div className="mt-auto border-t border-store-line pt-3 text-xs text-store-muted">
              <p className="px-3">Signed in as</p>
              <p className="px-3 pb-2 font-semibold text-store-ink">{user.name}</p>
              {signOut}
            </div>
          </nav>

          {/* ---------- work area ---------- */}
          <main className="min-w-0 flex-1 overflow-y-auto pb-20 lg:pb-0 print:overflow-visible print:pb-0">{children}</main>
        </div>

        {/* ---------- bottom tabs (phone) ---------- */}
        <nav aria-label="Modules" className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-store-line bg-store-panel pb-[env(safe-area-inset-bottom)] lg:hidden print:hidden">
          {NAV.slice(0, PHONE_TABS).map(({ href, label, icon: Icon }) => (
            <Link key={href} href={href} aria-current={active(href) ? "page" : undefined}
                  className={`flex min-h-[56px] flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${active(href) ? "text-store-nomad" : "text-store-muted"}`}>
              <Icon className={`h-5 w-5 ${active(href) ? "stroke-[2.4]" : ""}`} aria-hidden /> {label}
            </Link>
          ))}
          <button onClick={() => setMenu(true)} className="flex min-h-[56px] flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-store-muted">
            <MoreHorizontal className="h-5 w-5" aria-hidden /> More
          </button>
        </nav>

        {menu && (
          <div className="fixed inset-0 z-40 flex items-end bg-black/40 lg:hidden" onClick={() => setMenu(false)}>
            <div role="dialog" aria-label="More" className="w-full rounded-t-2xl bg-store-panel p-4 pb-[calc(1rem+env(safe-area-inset-bottom))]" onClick={(e) => e.stopPropagation()}>
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <p className="font-semibold">{user.name}</p>
                  <p className="text-xs text-store-muted">{ROLE_LABEL[user.role] ?? user.role} · {storeName}</p>
                </div>
                <button onClick={() => setMenu(false)} aria-label="Close" className="flex h-11 w-11 items-center justify-center rounded-full hover:bg-store-sunken">
                  <X className="h-5 w-5" aria-hidden />
                </button>
              </div>
              {NAV.slice(PHONE_TABS).map(({ href, label, icon: Icon }) => (
                <Link key={href} href={href} onClick={() => setMenu(false)} aria-current={active(href) ? "page" : undefined}
                      className="flex min-h-[48px] items-center gap-3 rounded-lg px-3 text-sm font-medium hover:bg-store-sunken">
                  <Icon className="h-5 w-5 text-store-muted" aria-hidden /> {label}
                </Link>
              ))}
              {signOut}
            </div>
          </div>
        )}
      </div>
    </UserCtx.Provider>
  );
}

// Page title row used by every store screen.
export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3 px-4 pb-2 pt-5 lg:px-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight lg:text-2xl">{title}</h1>
        {subtitle && <p className="text-sm text-store-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}
