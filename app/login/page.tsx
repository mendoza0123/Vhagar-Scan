import { redirect } from "next/navigation";
import { ScanBarcode, Boxes, ReceiptText } from "lucide-react";
import { signIn } from "@/auth";
import { STORE_LOCATION } from "@/lib/store-mode";
import { storeUser } from "@/lib/store-user";
import { lexend } from "@/components/store/fonts";
import GoogleButton from "@/components/store/GoogleButton";

export const dynamic = "force-dynamic";

// Store POS sign-in (the booth POS has no login). Split screen: a brand panel and
// the sign-in panel; one column on phones. Google only; approval-gated (auth.ts).
const NOTICE: Record<string, { tone: "wait" | "stop"; text: string }> = {
  pending: { tone: "wait", text: "Your account is waiting for approval. Ask the store manager to approve it in IMS → Admin → Users and give it a store role." },
  no_store: { tone: "stop", text: "Your account doesn't have store access yet. Ask an admin to give it the Store manager or Cashier role." },
  domain: { tone: "stop", text: "That Google account isn't one of ours. Sign in with your work account." },
  no_email: { tone: "stop", text: "Google didn't share an email address. Try again with your work account." },
  AccessDenied: { tone: "stop", text: "Sign-in was refused. If you're new, ask the store manager to approve your account." },
  Configuration: { tone: "stop", text: "Sign-in isn't set up on this site yet. Tell the admin (Google sign-in settings are missing)." },
};

// Only a path on this site: browsers read "\" as "/", so "/\evil.com" would leave the site.
const safeNext = (n?: string) => {
  if (!n || !n.startsWith("/") || n.startsWith("//") || /[\\\x00-\x1f]/.test(n) || n.startsWith("/login")) return "/";
  try {
    const u = new URL(n, "http://x.invalid");
    const out = u.pathname + u.search + u.hash;
    // check the normalised result too: "/.//evil.com" becomes "//evil.com"
    if (u.origin !== "http://x.invalid" || out.startsWith("//") || out.startsWith("/\\") || out.startsWith("/login")) return "/";
    return out;
  } catch {
    return "/";
  }
};

export default async function LoginPage({ searchParams }: { searchParams: { error?: string; next?: string } }) {
  if (!STORE_LOCATION) redirect("/");
  const next = safeNext(searchParams.next);
  if (await storeUser()) redirect(next);
  const notice = searchParams.error ? NOTICE[searchParams.error] ?? NOTICE.AccessDenied : null;

  async function google() {
    "use server";
    await signIn("google", { redirectTo: next });
  }

  return (
    <main className={`${lexend.variable} grid min-h-dvh bg-store-canvas font-[family-name:var(--font-lexend)] text-store-ink lg:grid-cols-[minmax(0,42fr)_minmax(0,58fr)]`}>
      {/* ---------- brand panel ---------- */}
      <section className="relative flex flex-col overflow-hidden bg-store-nomad px-6 py-8 text-store-dune sm:px-10 lg:py-12">
        {/* slow warm light, like a lamp on the counter — off for reduced motion */}
        <div aria-hidden className="pointer-events-none absolute -right-24 top-1/3 h-96 w-96 rounded-full bg-store-clay/30 blur-3xl motion-safe:animate-[glow_9s_ease-in-out_infinite_alternate]" />
        <div aria-hidden className="pointer-events-none absolute -left-32 bottom-0 h-80 w-80 rounded-full bg-store-dune/10 blur-3xl" />

        <div className="relative flex items-center gap-3">
          <span className="text-sm font-semibold tracking-[0.35em] text-white">VHAGAR</span>
          <span className="h-4 w-px bg-store-dune/30" aria-hidden />
          <span className="text-sm">Retail Store</span>
        </div>

        <div className="relative my-8 flex flex-1 flex-col justify-center lg:my-0">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/lockup-stone.png" alt="Vhagar" className="mb-6 hidden w-40 motion-safe:animate-[rise_.8s_ease-out_both] lg:block" />
          <h1 className="max-w-md text-3xl font-semibold leading-[1.15] tracking-[-0.02em] text-white motion-safe:animate-[rise_.8s_.08s_ease-out_both] sm:text-4xl">
            Every piece. Every bill.<br />One counter.
          </h1>
          <p className="mt-4 max-w-sm text-sm leading-relaxed motion-safe:animate-[rise_.8s_.16s_ease-out_both]">
            The Kalher store&apos;s counter and back office — billing with a scanner, the store&apos;s own stock, and bills with HSN.
          </p>
          <ul className="mt-8 hidden space-y-3 text-sm lg:block">
            {[
              { Icon: ScanBarcode, t: "Scan a tag, bill in seconds" },
              { Icon: Boxes, t: "The store's own live stock" },
              { Icon: ReceiptText, t: "Store bills with HSN, exchange-only terms" },
            ].map(({ Icon, t }, i) => (
              <li key={t} className="flex items-center gap-3 motion-safe:animate-[rise_.8s_ease-out_both]" style={{ animationDelay: `${0.24 + i * 0.08}s` }}>
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/10"><Icon className="h-4 w-4 text-white" aria-hidden /></span>
                {t}
              </li>
            ))}
          </ul>
        </div>

        <p className="relative hidden text-xs text-store-dune/70 lg:block">© {new Date().getFullYear()} Vhagar · LD Group</p>
      </section>

      {/* ---------- sign-in panel ---------- */}
      <section className="flex items-center justify-center px-6 py-10 sm:px-10">
        <div className="w-full max-w-sm motion-safe:animate-[rise_.7s_.1s_ease-out_both]">
          <h2 className="text-[28px] font-semibold tracking-[-0.02em]">Welcome back</h2>
          <p className="mt-1 text-sm text-store-muted">Sign in with your work Google account to open the store.</p>

          {notice && (
            <p role="alert"
               className={`mt-6 rounded-xl border px-4 py-3 text-sm leading-relaxed ${notice.tone === "wait" ? "border-store-clay/40 bg-store-sunken text-store-ink" : "border-store-garnet/30 bg-store-garnet/5 text-store-garnet"}`}>
              {notice.text}
            </p>
          )}

          <form action={google} className="mt-8">
            <GoogleButton />
          </form>

          <div className="mt-8 flex items-center gap-3 text-xs text-store-muted">
            <span className="h-px flex-1 bg-store-line" aria-hidden />
            Who can sign in
            <span className="h-px flex-1 bg-store-line" aria-hidden />
          </div>
          <p className="mt-3 text-sm leading-relaxed text-store-muted">
            Store staff approved by an admin. The first time you sign in, your account is sent for approval — your manager gives it a
            <b className="font-semibold text-store-ink"> Store manager</b> or <b className="font-semibold text-store-ink">Cashier</b> role.
          </p>
        </div>
      </section>
    </main>
  );
}
