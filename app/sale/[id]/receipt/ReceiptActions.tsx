"use client";

import { useEffect } from "react";
import Link from "next/link";
import { Printer, ArrowLeft, FileText } from "lucide-react";

// Screen-only controls above the receipt. With autoPrint the print dialog opens
// as soon as the receipt is drawn (pick the 80 mm thermal printer once; Chrome
// remembers it).
export default function ReceiptActions({ id, autoPrint }: { id: number; autoPrint: boolean }) {
  useEffect(() => {
    if (!autoPrint) return;
    const t = setTimeout(() => window.print(), 300); // let the fonts settle first
    return () => clearTimeout(t);
  }, [autoPrint]);

  const btn = "flex h-11 items-center gap-2 rounded-xl px-4 text-sm font-semibold";
  return (
    <div className="mx-auto mb-4 flex w-[72mm] min-w-fit flex-wrap justify-center gap-2 print:hidden">
      <button onClick={() => window.print()} className={`${btn} bg-store-nomad text-white`}>
        <Printer className="h-4 w-4" aria-hidden /> Print receipt
      </button>
      <Link href={`/bills?bill=${id}`} className={`${btn} border border-store-line bg-white`}>
        <FileText className="h-4 w-4" aria-hidden /> Full bill
      </Link>
      <Link href="/counter" className={`${btn} border border-store-line bg-white`}>
        <ArrowLeft className="h-4 w-4" aria-hidden /> Counter
      </Link>
    </div>
  );
}
