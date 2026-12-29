"use client";

import { useEffect, useId, useRef, useState } from "react";
import { PlayCircle, X } from "lucide-react";
import { trainingVideo, type TrainingVideoId } from "@/lib/training";

// A store training video button. Everything about the video comes from lib/training.ts.
// Mouse hover shows a muted preview of part 1; a click (or a tap on a phone) opens the player with sound.
// Nothing downloads until someone hovers or opens it: the store's internet can be slow.
// A video in parts never moves on by itself: when a part ends, a button offers the next one.

const FAILED = "Video nahi khula. Internet check karke phir try kijiye.";

export default function TrainingVideo({ id }: { id: TrainingVideoId }) {
  const video = trainingVideo(id);
  const parts = video.parts;
  const many = parts.length > 1;

  const [armed, setArmed] = useState(false);           // preview <video> gets its src on the first hover
  const [peek, setPeek] = useState(false);             // hover preview showing
  const [peekFailed, setPeekFailed] = useState(false); // preview didn't load
  const [open, setOpen] = useState(false);             // full player
  const [part, setPart] = useState(0);                 // part in the player
  const [ended, setEnded] = useState(false);           // that part has played to the end
  const [failed, setFailed] = useState(false);         // that part didn't load
  const peekRef = useRef<HTMLVideoElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const titleId = useId();

  const cur = parts[part];
  const next = part + 1 < parts.length ? part + 1 : null;

  // the preview runs only while it is on screen (and not for people who asked for less motion)
  useEffect(() => {
    const v = peekRef.current;
    if (!v) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (peek && !open && !still && !peekFailed) { v.currentTime = 0; v.play().catch(() => {}); }
    else v.pause();
  }, [peek, open, armed, peekFailed]);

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
    timer.current = window.setTimeout(() => {
      if (peekFailed) { setPeekFailed(false); peekRef.current?.load(); } // try again on the next hover
      setArmed(true); setPeek(true);
    }, 120);
  };
  const hide = () => { window.clearTimeout(timer.current); setPeek(false); };
  // choosing a part (even the one showing) starts it again, which also retries one that failed
  const choose = (i: number) => { setPart(i); setEnded(false); setFailed(false); };
  const play = () => { hide(); choose(0); setOpen(true); };

  return (
    <>
      <div className="relative" onPointerEnter={show} onPointerLeave={hide}>
        <button
          ref={btnRef} type="button" onClick={play} aria-haspopup="dialog"
          className="inline-flex h-11 items-center gap-2 rounded-xl border border-store-line bg-store-panel px-4 text-sm font-semibold text-store-nomad shadow-sm hover:border-store-nomad/40 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-store-nomad/25"
        >
          <PlayCircle className="h-4 w-4" aria-hidden /> {video.button}
          <span className="rounded-md bg-store-sunken px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-store-muted">
            {many ? `${parts.length} parts` : parts[0].length}
          </span>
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
              <video ref={peekRef} src={armed ? parts[0].file : undefined} preload={armed ? "auto" : "none"}
                     onError={() => { if (armed) setPeekFailed(true); }}
                     muted loop playsInline className="block aspect-video w-full bg-store-nomad object-cover" />
              {peekFailed ? (
                <span className="absolute inset-0 flex items-center justify-center p-4 text-center text-xs font-medium text-white">
                  {FAILED}
                </span>
              ) : (
                <span className="absolute bottom-2 left-2 rounded-full bg-black/60 px-2 py-0.5 text-[11px] font-medium text-white">
                  {many ? "Preview · Part 1 · muted" : "Preview · muted"}
                </span>
              )}
            </span>
            <span className="block px-3 py-2.5">
              <span className="block text-[11px] font-semibold uppercase tracking-[0.12em] text-store-muted">Training video</span>
              <span className="block text-sm font-semibold">{video.title}</span>
              <span className="block text-xs text-store-muted">{video.description}. Click to watch with sound.</span>
            </span>
          </button>
        </div>
      </div>

      {open && (
        <div role="dialog" aria-modal="true" aria-labelledby={titleId}
             className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-3 sm:p-6"
             onClick={() => setOpen(false)}>
          <div className="w-full max-w-4xl overflow-hidden rounded-2xl bg-store-nomad shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-store-dune">
                  Training video · {many ? `Part ${part + 1} of ${parts.length} · ` : ""}{cur.length}
                </p>
                <p id={titleId} className="truncate font-semibold text-white">{video.title}</p>
              </div>
              <button ref={closeRef} type="button" onClick={() => setOpen(false)} aria-label="Close the video"
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-store-dune hover:bg-store-nomad-2 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-store-dune">
                <X className="h-5 w-5" aria-hidden />
              </button>
            </div>

            {many && (
              <div role="group" aria-label="Parts" className="flex gap-2 px-4 pb-3">
                {parts.map((p, i) => (
                  <button key={p.file} type="button" onClick={() => choose(i)} aria-pressed={i === part}
                          className={`min-h-[44px] min-w-0 flex-1 rounded-lg px-3 py-1.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-store-dune ${
                            i === part ? "bg-store-dune text-store-nomad" : "border border-white/15 text-store-dune hover:bg-store-nomad-2 hover:text-white"}`}>
                    <span className="block text-sm font-semibold">Part {i + 1}</span>
                    <span className="block text-xs leading-snug opacity-80">{p.title} · {p.length}</span>
                  </button>
                ))}
              </div>
            )}

            <div className="relative bg-black">
              {failed ? (
                <p role="alert" className="flex aspect-video w-full items-center justify-center px-6 text-center text-sm font-medium text-white sm:text-base">
                  {FAILED}
                </p>
              ) : (
                <video key={cur.file} src={cur.file} controls autoPlay playsInline preload="auto"
                       onEnded={() => setEnded(true)} onPlay={() => setEnded(false)} onError={() => setFailed(true)}
                       className="block aspect-video w-full bg-black" />
              )}
              {ended && next !== null && !failed && (
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/40">
                  <button type="button" autoFocus onClick={() => choose(next)}
                          className="pointer-events-auto inline-flex h-12 items-center gap-2 rounded-xl bg-store-dune px-5 font-semibold text-store-nomad shadow-lg hover:bg-white focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-store-dune/50">
                    <PlayCircle className="h-5 w-5" aria-hidden /> Part {next + 1} dekhiye
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
