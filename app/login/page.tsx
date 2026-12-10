import { redirect } from "next/navigation";
import { AuthError } from "next-auth";
import { signIn } from "@/auth";
import { STORE_LOCATION } from "@/lib/store-mode";
import { storeUser } from "@/lib/store-user";
import { lexend } from "@/components/store/fonts";
import GoogleButton from "@/components/store/GoogleButton";
import PasswordForm from "@/components/store/PasswordForm";
import StoreRail from "@/components/store/StoreRail";
import { STUDIO } from "@/components/store/studio";

export const dynamic = "force-dynamic";

// Store POS sign-in (the booth POS has no login). PC: the interactive store rail on
// the left, sign-in on the right. Phones: a slim brand header, then sign-in.
// Google (approval-gated) or email + password (staff an admin created) — auth.ts.
const NOTICE: Record<string, { tone: "wait" | "stop"; text: string }> = {
  pending: { tone: "wait", text: "Your account is waiting for approval. Ask the store manager to approve it in IMS → Admin → Users and give it a store role." },
  no_store: { tone: "stop", text: "Your account doesn't have store access yet. Ask an admin to give it the Store manager or Cashier role." },
  domain: { tone: "stop", text: "That Google account isn't one of ours. Sign in with your work account." },
  no_email: { tone: "stop", text: "Google didn't share an email address. Try again with your work account." },
  bad_password: { tone: "stop", text: "That email and password didn't work. Check both, or ask the store manager to reset your password in IMS → Admin → Users." },
  AccessDenied: { tone: "stop", text: "Sign-in was refused. If you're new, ask the store manager to approve your account." },
  Configuration: { tone: "stop", text: "Sign-in isn't set up on this site yet. Tell the admin (Google sign-in settings are missing)." },
};
NOTICE.too_many = { tone: "stop", text: "Too many wrong tries for this account. Wait 15 minutes and try again — or ask the store manager to reset your password." };
NOTICE.CredentialsSignin = NOTICE.bad_password;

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

  async function withPassword(fd: FormData) {
    "use server";
    try {
      await signIn("credentials", { email: fd.get("email"), password: fd.get("password"), redirectTo: next });
    } catch (e) {
      // a wrong password comes back as an AuthError; success is a redirect, which must go through
      if (e instanceof AuthError) {
        const why = e.type !== "CredentialsSignin" ? "AccessDenied" : (e as { code?: string }).code === "too_many" ? "too_many" : "bad_password";
        redirect(`/login?error=${why}${next !== "/" ? `&next=${encodeURIComponent(next)}` : ""}`);
      }
      throw e;
    }
  }

  return (
    <main className={`${lexend.variable} grid min-h-dvh bg-store-canvas font-[family-name:var(--font-lexend)] text-store-ink lg:h-dvh lg:grid-cols-[minmax(0,58fr)_minmax(420px,42fr)]`}>
      {/* ---------- the store: an interactive rail on PC, a slim brand header on phones ---------- */}
      <section className="relative overflow-hidden bg-store-nomad text-store-dune">
        {/* PC: the studio shows at once; the rail scene loads over it */}
        <div aria-hidden className="absolute inset-0 hidden lg:block" style={{ background: STUDIO }} />
        <StoreRail />

        <div className="relative px-6 py-7 sm:px-10 lg:hidden">
          <div aria-hidden className="pointer-events-none absolute -right-20 -top-10 h-56 w-56 rounded-full bg-store-clay/30 blur-3xl motion-safe:animate-[glow_9s_ease-in-out_infinite_alternate]" />
          <div className="relative flex items-center gap-3">
            <span className="text-sm font-semibold tracking-[0.35em] text-white">VHAGAR</span>
            <span className="h-4 w-px bg-store-dune/30" aria-hidden />
            <span className="text-sm">Retail Store · Kalher</span>
          </div>
          <h1 className="relative mt-6 text-[26px] font-semibold leading-[1.15] tracking-[-0.02em] text-white motion-safe:animate-[rise_.8s_ease-out_both]">
            Every piece. Every bill.<br />One counter.
          </h1>
        </div>
      </section>

      {/* ---------- sign-in ---------- */}
      <section className="flex items-center justify-center px-6 py-10 sm:px-10 lg:overflow-y-auto">
        <div className="w-full max-w-sm motion-safe:animate-[rise_.7s_.1s_ease-out_both]">
          <h2 className="text-[28px] font-semibold tracking-[-0.02em]">Welcome back</h2>
          <p className="mt-1 text-sm text-store-muted">Sign in to open the store.</p>

          {notice && (
            <p role="alert"
               className={`mt-6 rounded-xl border px-4 py-3 text-sm leading-relaxed ${notice.tone === "wait" ? "border-store-clay/40 bg-store-sunken text-store-ink" : "border-store-garnet/30 bg-store-garnet/5 text-store-garnet"}`}>
              {notice.text}
            </p>
          )}

          <form action={google} className="mt-7">
            <GoogleButton />
          </form>

          <div className="my-6 flex items-center gap-3 text-xs text-store-muted">
            <span className="h-px flex-1 bg-store-line" aria-hidden />
            or with your staff email
            <span className="h-px flex-1 bg-store-line" aria-hidden />
          </div>

          <PasswordForm action={withPassword} />

          <p className="mt-7 text-[13px] leading-relaxed text-store-muted">
            For store staff an admin has approved. No Google account? Your manager can set you up with an email and password in
            <b className="font-semibold text-store-ink"> IMS → Admin → Users</b>.
          </p>
          <p className="mt-8 text-xs text-store-muted/80">© {new Date().getFullYear()} Vhagar · LD Group</p>
        </div>
      </section>
    </main>
  );
}
