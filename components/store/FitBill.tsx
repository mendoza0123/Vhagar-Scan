"use client";

import { useEffect, useRef, useState } from "react";

// Shows the bill at its real width, scaled down until the whole sheet fits the
// space. Printing drops the scaling. The PDF is made from a copy of #bill-doc,
// so the scaling here never reaches it.
export default function FitBill({ children }: { children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);

  useEffect(() => {
    const b = box.current!, s = sheet.current!;
    const fit = () => {
      if (s.offsetHeight && b.clientHeight) setScale(Math.min(1, b.clientHeight / s.offsetHeight, b.clientWidth / s.offsetWidth));
    };
    const ro = new ResizeObserver(fit);
    ro.observe(b);
    ro.observe(s);
    return () => ro.disconnect();
  }, []);

  return (
    <div ref={box} className="relative min-h-0 flex-1 overflow-hidden print:static print:overflow-visible">
      <div ref={sheet} style={{ transform: `translateX(-50%) scale(${scale})`, visibility: scale ? undefined : "hidden" }}
           // same font as the bill page and the PDF, not the store's
           className="absolute left-1/2 top-0 w-[820px] origin-top font-sans print:!visible print:static print:w-full print:!transform-none">
        {children}
      </div>
    </div>
  );
}
