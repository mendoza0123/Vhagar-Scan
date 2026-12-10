import { notFound } from "next/navigation";
import { STORE_LOCATION } from "@/lib/store-mode";
import StoreFrame from "@/components/store/StoreFrame";

// Store ERP screens (Counter, Bills…) — only on the store POS.
export default function StoreLayout({ children }: { children: React.ReactNode }) {
  if (!STORE_LOCATION) notFound();
  return <StoreFrame>{children}</StoreFrame>;
}
