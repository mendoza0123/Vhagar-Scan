import NextAuth from "next-auth";
import { NextResponse, type NextRequest } from "next/server";
import { authConfig } from "./auth.config";

// Store POS only: every page and API needs a signed-in, approved store user.
// The booth POS (no NEXT_PUBLIC_STORE_LOCATION) is untouched — NextAuth is not
// even constructed there, so it needs no AUTH_SECRET.
const STORE = !!process.env.NEXT_PUBLIC_STORE_LOCATION;
// local screenshots only: `next dev` with STORE_DEV_USER set skips sign-in
const DEV_BYPASS = process.env.NODE_ENV === "development" && !!process.env.STORE_DEV_USER;

const OPEN = ["/login", "/api/auth", "/api/version"];

const guard = STORE && NextAuth(authConfig).auth((req) => {
  const p = req.nextUrl.pathname;
  if (DEV_BYPASS || OPEN.some((o) => p === o || p.startsWith(o + "/"))) return NextResponse.next();
  if (!req.auth?.user) {
    if (p.startsWith("/api/"))
      return NextResponse.json({ error: "unauthorized", message: "Signed out — sign in again." }, { status: 401 });
    const url = new URL("/login", req.nextUrl.origin);
    if (p !== "/") url.searchParams.set("next", p + req.nextUrl.search);
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
});

export default guard || ((_req: NextRequest) => NextResponse.next());

export const config = {
  // everything except Next's own files and static assets
  matcher: ["/((?!_next/static|_next/image|favicon.ico|manifest.json|.*\\.(?:png|jpg|jpeg|svg|webp|ico|woff2?)$).*)"],
};
