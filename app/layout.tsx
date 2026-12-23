import type { Metadata, Viewport } from "next";
import "./globals.css";
import { SiteGate } from "@/components/site-gate";
import { UpdateBanner } from "@/components/update-banner";

// The store POS (NEXT_PUBLIC_STORE_LOCATION) is its own installable app with a
// Google login; the booth POS keeps its name + PIN gate and phone-width layout.
const STORE = !!process.env.NEXT_PUBLIC_STORE_LOCATION;

export const metadata: Metadata = STORE
  ? {
      title: "Vhagar Store",
      description: "Vhagar Retail Store — counter and back office",
      manifest: "/store.webmanifest",
      appleWebApp: { capable: true, statusBarStyle: "black-translucent", title: "Vhagar Store" },
    }
  : {
      title: "Vhagar POS",
      description: "Scan-to-bill POS for Vhagar Clothing @ Bharat Tex 2026",
      manifest: "/manifest.json",
      appleWebApp: { capable: true, statusBarStyle: "black-translucent", title: "Vhagar" },
    };

// Next.js must never keep an answer for a page: every fetch() is "no-store" unless it asks otherwise.
// (Without this a page that read the database before cookies showed old bills — see lib/db.ts.)
export const fetchCache = "default-no-store";

export const viewport: Viewport = {
  themeColor: STORE ? "#22322A" : "#0e4d92",
  width: "device-width",
  initialScale: 1,
  ...(STORE ? {} : { maximumScale: 1 }), // stop iOS zoom-on-focus at the booth; the store keeps pinch-zoom (accessibility)
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        {STORE ? (
          <>
            <UpdateBanner />
            {children}
          </>
        ) : (
          <SiteGate>
            <UpdateBanner />
            <div className="mx-auto min-h-full max-w-md">{children}</div>
          </SiteGate>
        )}
      </body>
    </html>
  );
}
