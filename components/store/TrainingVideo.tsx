"use client";

import { useEffect, useRef, useState } from "react";
import { PlayCircle, X } from "lucide-react";

// Store Home: the 30-second "how to make a bill" training video.
// Mouse hover shows a muted preview; a click (or a tap on a phone) opens the player with sound.
// The file lives in public/training; it loads only when someone hovers or opens it.

const SRC = "/training/how-to-bill.mp4";

export default function TrainingVideo() {
  const [armed, setArmed] = useState(false); // preview <video> gets its src on the first hover
  const [peek, setPeek] = useState(false);   // hover preview showing
  const [open, setOpen] = useState(false);   // full player
  const peekRef = useRef<HTMLVideoElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const timer = useRef<number | undefined>(undefined);

  // the preview runs only while it is on screen (and not for people who asked for less motion)
  useEffect(() => {
    const v = peekRef.current;
    if (!v) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (peek && !open && !still) { v.currentTime = 0; v.play().catch(() => {}); }
    else v.pause();
  }, [peek, open, armed]);

  // player: Esc closes, focus goes to Close and comes back to the button
  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("keydown", onKey); btnRef.current?.focus(); };
  }, [open]);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const show = (e: React.PointerEvent) => {
    if (e.pointerType !== "mouse") return; // touch: the tap opens the player instead
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => { setArmed(true); setPeek(true); }, 120);
  };
  const hide = () => { window.clearTimeout(timer.current); setPeek(false); };
  const play = () => { hide(); setOpen(true); };

  return (
    <>
      <div className="relative" onPointerEnter={show} onPointerLeave={hide}>
        <button
          ref={btnRef} type="button" onClick={play} aria-haspopup="dialog"
          className="inline-flex h-11 items-center gap-2 rounded-xl border border-store-line bg-store-panel px-4 text-sm font-semibold text-store-nomad shadow-sm hover:border-store-nomad/40 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-store-nomad/25"
        >
          <PlayCircle className="h-4 w-4" aria-hidden /> How to bill
          <span className="rounded-md bg-store-sunken px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-store-muted">0:30</span>
        </button>

        {/* hover preview; pt-2 (not margin) keeps the pointer inside while it moves down onto it */}
        <div
          aria-hidden
          className={`absolute right-0 top-full z-30 w-80 pt-2 transition duration-150 ease-out ${
            peek ? "visible translate-y-0 opacity-100" : "pointer-events-none invisible -translate-y-1 opacity-0"}`}
        >
          <button type="button" tabIndex={-1} onClick={play}
                  className="block w-full overflow-hidden rounded-xl border border-store-line bg-store-panel text-left shadow-xl">
            <span className="relative block">
              <video ref={peekRef} src={armed ? SRC : undefined} preload={armed ? "auto" : "none"}
                     muted loop playsInline className="block aspect-video w-full bg-store-nomad object-cover" />
              <span className="absolute bottom-2 left-2 rounded-full bg-black/60 px-2 py-0.5 text-[11px] font-medium text-white">
                Preview · muted
              </span>
            </span>
            <span className="block px-3 py-2.5">
              <span className="block text-[11px] font-semibold uppercase tracking-[0.12em] text-store-muted">Training video</span>
              <span className="block text-sm font-semibold">How to make a bill at the Counter</span>
              <span className="block text-xs text-store-muted">New bill → scan → customer → charge → print. Click to watch with sound.</span>
            </span>
          </button>
        </div>
      </div>

      {open && (
        <div role="dialog" aria-modal="true" aria-labelledby="training-title"
             className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-3 sm:p-6"
             onClick={() => setOpen(false)}>
          <div className="w-full max-w-4xl overflow-hidden rounded-2xl bg-store-nomad shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-store-dune">Training video · 30 s</p>
                <p id="training-title" className="truncate font-semibold text-white">How to make a bill at the Counter</p>
              </div>
              <button ref={closeRef} type="button" onClick={() => setOpen(false)} aria-label="Close the video"
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-store-dune hover:bg-store-nomad-2 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-store-dune">
                <X className="h-5 w-5" aria-hidden />
              </button>
            </div>
            <video src={SRC} controls autoPlay playsInline preload="auto" className="block aspect-video w-full bg-black" />
          </div>
        </div>
      )}
    </>
  );
}
