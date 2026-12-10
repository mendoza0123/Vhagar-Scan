"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import { STUDIO } from "./studio";

// The login's left panel — after the MotionSites "Loops Virtual Store" hero, made
// for Vhagar. A poster over a softly blurred studio; the wheel (or "Walk in")
// flies the poster past you and lands in front of a steel rail of Vhagar pieces.
// At the rail a piece turns from side-on to face you on hover (hem tilts, a sheen
// sweeps), its neighbours part, brushing past swings it, a chip names it, and
// Store · Shirts · Tees re-hangs the rail. CSS 3D + springs, no WebGL — it must
// stay light on the counter PC. Desktop only (lg+); phones never load it.
// Decorative: hidden from screen readers, nothing in it is focusable.

type Piece = { id: string; name: string; kind: "shirt" | "tee" };
// ordered so neighbours contrast (colour, shirt/tee)
const PIECES: Piece[] = [
  { id: "shirt-mustard-slub", name: "Mustard Slub Shirt", kind: "shirt" },
  { id: "tee-white-vibe", name: "White Vibe Tee", kind: "tee" },
  { id: "shirt-mint-stripe", name: "Mint & White Stripe Shirt", kind: "shirt" },
  { id: "tee-dark-red-logo", name: "Dark Red Logo Tee", kind: "tee" },
  { id: "shirt-blush-check", name: "Blush & White Check Shirt", kind: "shirt" },
  { id: "tee-sky-contrast", name: "Sky Blue Contrast Tee", kind: "tee" },
  { id: "shirt-ecru-embroidered", name: "Ecru & Slate Embroidered Shirt", kind: "shirt" },
  { id: "tee-white-silhouette", name: "White Silhouette Tee", kind: "tee" },
  { id: "shirt-rose-abstract", name: "Blush & Rose Abstract Shirt", kind: "shirt" },
  { id: "shirt-blush-abstract", name: "Blush Abstract Shirt", kind: "shirt" },
];
const TABS = [
  { k: "all", label: "Store" },
  { k: "shirt", label: "Shirts" },
  { k: "tee", label: "Tees" },
] as const;
type TabK = (typeof TABS)[number]["k"];

// ---- springs: x'' = k(t − x) − c·x' ----
type Sp = { x: number; v: number; t: number };
const sp = (x = 0): Sp => ({ x, v: 0, t: x });
const crit = (k: number, zeta: number) => 2 * zeta * Math.sqrt(k);
function step(s: Sp, k: number, c: number, dt: number) {
  s.v += (k * (s.t - s.x) - c * s.v) * dt;
  s.x += s.v * dt;
}
const still = (s: Sp, e = 0.0005) => Math.abs(s.t - s.x) < e && Math.abs(s.v) < e;
const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);

// poster groups: offset from the centre (px at u = 1), parallax travel, how early each leaves on the zoom
const POSTER = [
  { key: "top", ox: 0, oy: -200, travel: 18, lead: 1.0 },
  { key: "name", ox: 0, oy: -40, travel: 27, lead: 1.1 },
  { key: "chips", ox: 170, oy: 80, travel: 48, lead: 1.35 },
  { key: "notes", ox: -180, oy: 120, travel: 36, lead: 1.22 },
  { key: "link", ox: 0, oy: 290, travel: 15, lead: 0.92 },
] as const;

export default function StoreRail() {
  const [desk, setDesk] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1024px)");
    const on = () => setDesk(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return desk ? <Scene /> : null;
}

function Scene() {
  const root = useRef<HTMLDivElement>(null);
  const roomRef = useRef<HTMLDivElement>(null);
  const piecesRef = useRef<HTMLDivElement>(null);
  const capRef = useRef<HTMLDivElement>(null);
  const tabsRef = useRef<HTMLDivElement>(null);
  const inkRef = useRef<HTMLDivElement>(null);
  const hintRef = useRef<HTMLButtonElement>(null);
  const groupRefs = useRef<(HTMLDivElement | null)[]>([]);
  const cardRefs = useRef<(HTMLDivElement | null)[]>([]);
  const tabBtnRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const [tab, setTab] = useState<TabK>("all");
  const [hover, setHover] = useState<number | null>(null);
  const [size, setSize] = useState({ w: 900, h: 900 });

  // all motion lives in refs; one rAF loop runs only while something still moves
  const m = useRef({
    reduce: false,
    ptr: { x: sp(), y: sp(), vx: 0 },
    zoom: sp(),          // 0 = the poster, 1 = at the rail
    lead: 0,             // where the wheel has pushed the zoom
    committed: false,
    ink: { l: sp(), r: sp() },
    hover: null as number | null,
    cards: PIECES.map(() => ({ turn: sp(), shift: sp(), swing: sp(), base: sp(), vis: sp(1) })),
    placed: false,
    layout: { order: [] as number[], spacing: 0, cardW: 0, cardH: 0, u: 1 },
    raf: 0,
    last: 0,
  });

  // ---- layout: where each visible piece hangs on the rod ----
  const u = clamp(size.w / 1100, 0.62, 1.35);
  const visible = PIECES.map((p) => tab === "all" || p.kind === tab);
  const order = PIECES.map((_, i) => i).filter((i) => visible[i]);
  const railW = size.w * 0.84;
  const spacing = Math.min(railW / (order.length + 0.6), 124 * u);
  const cardW = Math.min(200 * u, spacing * 2.3);
  const cardH = cardW * 1.36;
  const rodY = size.h * 0.3;
  const floorY = size.h * 0.89;
  m.current.layout = { order, spacing, cardW, cardH, u };

  // ---- write every transform from the current spring values (re-made each render; the loop reads the latest) ----
  const paint = () => {
    const s = m.current;
    const p = s.zoom.x;
    const px = s.ptr.x.x, py = s.ptr.y.x;

    // the poster drifts against the pointer; on the zoom it flies past (scale 1 → 3.6, blur to 44 px), nearest first
    POSTER.forEach((g, i) => {
      const el = groupRefs.current[i];
      if (!el) return;
      const e = ease(clamp(p * g.lead));
      const sc = 1 + 2.6 * e;
      const tx = g.ox * u * sc - px * g.travel * u;
      const ty = g.oy * u * sc - py * g.travel * u * 0.6;
      el.style.transform = `translate(-50%,-50%) translate3d(${tx}px,${ty}px,0) scale(${sc})`;
      el.style.filter = e > 0.002 ? `blur(${44 * e}px)` : "none";
      el.style.opacity = String(clamp(1 - e * 1.25));
    });
    if (hintRef.current) {
      hintRef.current.style.opacity = String(clamp(1 - p * 3));
      hintRef.current.style.pointerEvents = p > 0.3 ? "none" : "";
    }

    // the room: blurred and turned away behind the poster; the camera swings in by p²
    const cam = p * p;
    if (roomRef.current) {
      const near = clamp(p / 0.85);
      const blur = 8 * (1 - near);
      roomRef.current.style.transform =
        `translate3d(${-px * 10 * u}px, ${-py * 6 * u}px, 0) scale(${1 + 0.12 * (1 - cam)}) ` +
        `rotateY(${24 * (1 - cam) + px * 4 * cam}deg) rotateX(${py * -5 * cam}deg)`;
      roomRef.current.style.filter = blur > 0.05 ? `blur(${blur}px)` : "none";
      roomRef.current.style.pointerEvents = p > 0.6 ? "" : "none";
    }

    // the pieces
    const hi = s.hover;
    s.cards.forEach((c, i) => {
      const el = cardRefs.current[i];
      if (!el) return;
      const t = c.turn.x;
      el.style.transform =
        `translate3d(${c.base.x + c.shift.x}px, ${(1 - c.vis.x) * 70}px, ${36 * t * u}px) rotateZ(${c.swing.x}deg) ` +
        `rotateY(${-56 * (1 - t)}deg) rotateX(${9 * t}deg)`;
      el.style.opacity = String(clamp(c.vis.x));
      el.style.visibility = c.vis.x < 0.02 && c.vis.t === 0 ? "hidden" : "";
      el.style.zIndex = String(hi === i ? 40 : 20 - (hi == null ? 0 : Math.abs(order.indexOf(i) - order.indexOf(hi))));
    });
    // the name chip follows the hovered piece's hem
    if (capRef.current) {
      if (hi != null) {
        const c = s.cards[hi];
        capRef.current.style.transform = `translate3d(${c.base.x + c.shift.x}px,0,0) translateX(-50%)`;
        capRef.current.style.opacity = String(clamp(c.turn.x * 1.4 - 0.2));
      } else capRef.current.style.opacity = "0";
    }
    // the tabs rise in as the zoom lands
    if (tabsRef.current) {
      const e = clamp((p - 0.6) / 0.4);
      tabsRef.current.style.transform = `translate(-50%, ${(1 - e) * 40}px)`;
      tabsRef.current.style.opacity = String(e);
      tabsRef.current.style.pointerEvents = e > 0.8 ? "" : "none";
      tabsRef.current.style.setProperty("--ink-l", `${s.ink.l.x}px`);
      tabsRef.current.style.setProperty("--ink-r", `${s.ink.r.x}px`);
    }
    if (inkRef.current) {
      inkRef.current.style.left = `${s.ink.l.x}px`;
      inkRef.current.style.width = `${Math.max(0, s.ink.r.x - s.ink.l.x)}px`;
    }
  };
  const paintRef = useRef(paint);
  paintRef.current = paint;

  // ---- the frame loop (stable; reads the newest paint) ----
  const kickRef = useRef(() => {});
  kickRef.current = () => {
    const s = m.current;
    if (s.raf) return;
    s.last = performance.now();
    const frame = (now: number) => {
      const dt = Math.min(0.033, (now - s.last) / 1000) || 0.016;
      s.last = now;
      const R = s.reduce;
      const adv = (x: Sp, k: number, c: number) => {
        if (R) { x.x = x.t; x.v = 0; } else step(x, k, c, dt);
      };
      adv(s.ptr.x, 60, crit(60, 0.95));
      adv(s.ptr.y, 60, crit(60, 0.95));
      adv(s.zoom, 40, crit(40, 0.95));
      // the ink's leading edge is quicker than its trailing edge, so it stretches, then gathers
      const right = s.ink.r.t > s.ink.r.x + 0.5;
      adv(s.ink.l, right ? 110 : 280, right ? 21 : 33);
      adv(s.ink.r, right ? 280 : 110, right ? 33 : 21);
      for (const c of s.cards) {
        adv(c.turn, 120, crit(120, 0.82));
        adv(c.shift, 140, crit(140, 0.9));
        adv(c.base, 90, crit(90, 0.95));
        adv(c.vis, 70, crit(70, 1));
        if (R) { c.swing.x = 0; c.swing.v = 0; }
        else { step(c.swing, 26, 1.6, dt); c.swing.x = clamp(c.swing.x, -12, 12); } // a pendulum
      }
      paintRef.current();
      const moving =
        !still(s.ptr.x) || !still(s.ptr.y) || !still(s.zoom, 0.0002) || !still(s.ink.l, 0.05) || !still(s.ink.r, 0.05) ||
        s.cards.some((c) => !still(c.turn) || !still(c.shift, 0.05) || !still(c.swing, 0.01) || !still(c.base, 0.05) || !still(c.vis));
      s.raf = moving ? requestAnimationFrame(frame) : 0;
    };
    s.raf = requestAnimationFrame(frame);
  };
  const kick = () => kickRef.current();

  // ---- size + reduced motion + pointer + wheel ----
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const s = m.current;
    s.reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    const move = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      s.ptr.x.t = clamp(((e.clientX - r.left) / r.width) * 2 - 1, -1, 1);
      s.ptr.y.t = clamp(((e.clientY - r.top) / r.height) * 2 - 1, -1, 1);
      s.ptr.vx = e.movementX;
      pick(e.clientX, e.clientY);
      kick();
    };
    // which piece is under the pointer: by its slot on the rod (its resting place),
    // not by hit-testing — the turned piece is wider than its slot and the
    // neighbours part, so hit-testing would flicker in the gaps
    const pick = (cx: number, cy: number) => {
      const w = piecesRef.current;
      if (!w || s.zoom.x < 0.85) return;
      const r = w.getBoundingClientRect();
      const { order, spacing, cardW, cardH, u } = s.layout;
      const x = cx - r.left, y = cy - r.top;
      let best: number | null = null;
      if (y > -20 * u && y < cardH + 30 * u) {
        let d = Infinity;
        for (const i of order) {
          const dd = Math.abs(x - s.cards[i].base.t);
          if (dd < d) { d = dd; best = i; }
        }
        if (d > Math.max(spacing / 2, cardW * 0.42)) best = null;
      }
      if (best !== s.hover) {
        if (best != null) s.cards[best].swing.v += clamp(s.ptr.vx * 2.2, -45, 45); // brushing past sets it swinging
        s.hover = best;
        setHover(best);
      }
    };
    const leave = () => {
      s.ptr.x.t = 0; s.ptr.y.t = 0;
      if (s.hover != null) { s.hover = null; setHover(null); }
      kick();
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      s.lead = clamp(s.lead + e.deltaY / (window.innerHeight * 1.1));
      if (!s.committed && s.lead > 0.7) { s.committed = true; s.lead = 1; }
      else if (s.committed && s.lead < 0.3) { s.committed = false; s.lead = 0; setHover(null); }
      s.zoom.t = s.committed ? 1 : s.lead;
      kick();
    };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape" && s.committed) go(false); };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerleave", leave);
    el.addEventListener("wheel", wheel, { passive: false });
    window.addEventListener("keydown", esc);
    kick();
    return () => {
      ro.disconnect();
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerleave", leave);
      el.removeEventListener("wheel", wheel);
      window.removeEventListener("keydown", esc);
      cancelAnimationFrame(s.raf);
      s.raf = 0;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- hang the pieces where the layout says; re-hang on a tab change ----
  useEffect(() => {
    const s = m.current;
    const span = spacing * (order.length - 1);
    PIECES.forEach((_, i) => {
      const k = order.indexOf(i);
      const c = s.cards[i];
      if (k >= 0) { c.base.t = -span / 2 + k * spacing; c.vis.t = 1; }
      else c.vis.t = 0;
      if (!s.placed) { c.base.x = c.base.t; c.vis.x = c.vis.t; } // first paint: no slide-in
    });
    s.placed = true;
    // the ink goes to the active tab
    const bar = tabsRef.current, btn = tabBtnRefs.current[TABS.findIndex((t) => t.k === tab)];
    if (bar && btn) {
      const b = bar.getBoundingClientRect(), r = btn.getBoundingClientRect();
      s.ink.l.t = r.left - b.left;
      s.ink.r.t = r.right - b.left;
      if (s.ink.r.x === 0) { s.ink.l.x = s.ink.l.t; s.ink.r.x = s.ink.r.t; }
    }
    kick();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, spacing]);

  // ---- hover: the piece turns to face you, its neighbours part ----
  useEffect(() => {
    const s = m.current;
    s.hover = hover;
    const hk = hover == null ? -1 : order.indexOf(hover);
    const gap = cardW * 0.62;
    PIECES.forEach((_, i) => {
      const c = s.cards[i];
      c.turn.t = i === hover ? 1 : 0;
      const k = order.indexOf(i);
      if (hk < 0 || k < 0 || k === hk) { c.shift.t = 0; return; }
      const d = k - hk, a = Math.abs(d);
      c.shift.t = Math.sign(d) * gap * (a === 1 ? 1 : a === 2 ? 0.62 : a === 3 ? 0.3 : 0.12);
    });
    kick();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hover, cardW, tab]);

  const go = (to: boolean) => {
    const s = m.current;
    s.committed = to; s.lead = to ? 1 : 0; s.zoom.t = to ? 1 : 0;
    if (!to) setHover(null);
    kick();
  };

  return (
    <div ref={root} aria-hidden className="absolute inset-0 select-none overflow-hidden" style={{ perspective: `${1300 * u}px` }}>
      {/* ---------- the studio: a dark ceiling into warm Dune walls, a pale floor ---------- */}
      <div ref={roomRef} className="absolute inset-0 origin-center will-change-transform" style={{ transformStyle: "preserve-3d" }}>
        <div className="absolute -inset-[8%]" style={{ background: STUDIO }} />
        <div className="absolute inset-x-[-8%] bottom-[-8%] top-[72%]" style={{ background: "radial-gradient(55% 70% at 50% 30%, rgba(255,255,255,.35), transparent 70%)" }} />

        {/* the embossed wall label */}
        <p className="absolute left-1/2 top-[11%] -translate-x-1/2 whitespace-nowrap font-semibold leading-[0.8] tracking-[-0.06em]"
           style={{ fontSize: 96 * u, color: "rgba(255,255,255,.07)", textShadow: "0 1px 0 rgba(255,255,255,.06), 0 -1px 0 rgba(0,0,0,.35)" }}>
          vhagar / clothing
        </p>

        {/* the rail: a steel П on bell feet */}
        <div className="absolute left-1/2 -translate-x-1/2" style={{ top: rodY, width: railW, height: floorY - rodY, transformStyle: "preserve-3d" }}>
          <Steel className="absolute inset-x-0 top-0" style={{ height: 9 * u }} />
          {[0, 1].map((side) => (
            <div key={side} className="absolute top-0 h-full" style={{ [side ? "right" : "left"]: 0, width: 9 * u } as React.CSSProperties}>
              <Steel className="absolute inset-x-0 top-0" style={{ bottom: 20 * u }} vertical />
              <div className="absolute bottom-0 left-1/2 -translate-x-1/2"
                   style={{ width: 64 * u, height: 22 * u, borderRadius: "50% 50% 5px 5px / 95% 95% 5px 5px",
                            background: "linear-gradient(90deg,#39413c,#b9bfba 38%,#eef0ec 50%,#9aa29d 64%,#353d38)" }} />
              <div className="absolute left-1/2 h-3 -translate-x-1/2 rounded-[50%] bg-black/30 blur-sm" style={{ bottom: -6, width: 90 * u }} />
            </div>
          ))}

          {/* the pieces */}
          <div ref={piecesRef} className="pointer-events-none absolute left-1/2 top-0" style={{ transformStyle: "preserve-3d" }}>
            {PIECES.map((p, i) => (
              <div key={p.id} ref={(el) => { cardRefs.current[i] = el; }}
                   className="absolute top-0 will-change-transform"
                   style={{ width: cardW, marginLeft: -cardW / 2, marginTop: -16 * u, transformOrigin: `50% ${16 * u}px`, transformStyle: "preserve-3d" }}>
                <Hanger w={cardW} u={u} />
                <div className="relative overflow-hidden rounded-[5px] bg-[#e8e2d6]"
                     style={{ height: cardH, boxShadow: "0 22px 30px -14px rgba(10,16,12,.65), 0 2px 6px rgba(10,16,12,.3)" }}>
                  <Image src={`/login/${p.id}.jpg`} alt="" fill sizes={`${Math.ceil(cardW)}px`} className="object-cover object-top" priority={i < 5} />
                  <div className="absolute inset-0 bg-gradient-to-r from-black/30 via-transparent to-white/10" />
                  <div className={`absolute inset-y-0 -left-[70%] w-[70%] bg-gradient-to-r from-transparent via-white/40 to-transparent ${hover === i ? "motion-safe:animate-[sheen_.75s_ease-out_forwards]" : "opacity-0"}`} />
                </div>
              </div>
            ))}
            {/* the name chip under the hem */}
            <div ref={capRef} className="pointer-events-none absolute left-0 whitespace-nowrap rounded-[3px] bg-store-dune px-2 py-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-store-nomad opacity-0 shadow"
                 style={{ top: cardH + 32 * u }}>
              {hover != null ? PIECES[hover].name : ""}
            </div>
          </div>
        </div>
      </div>

      {/* ---------- the poster ---------- */}
      <div className="pointer-events-none absolute inset-0">
        {POSTER.map((g, i) => (
          <div key={g.key} ref={(el) => { groupRefs.current[i] = el; }}
               className="absolute left-1/2 top-1/2 whitespace-nowrap will-change-transform"
               style={{ transform: `translate(-50%,-50%) translate3d(${g.ox * u}px,${g.oy * u}px,0)` }}>
            <div className="motion-safe:animate-[rise_.9s_ease-out_both]" style={{ animationDelay: `${0.1 + i * 0.07}s` }}>
              {g.key === "top" && (
                <p className="text-center font-medium leading-[0.9] tracking-[-0.05em] text-white" style={{ fontSize: 40 * u }}>
                  Shirts &amp; Tees /<br />Retail Store
                </p>
              )}
              {g.key === "name" && (
                <div className="flex items-center" style={{ gap: 16 * u }}>
                  <span className="flex" style={{ gap: 4 * u }}>
                    {[0, 1].map((k) => (
                      <span key={k} className="rounded-full border border-white/40 bg-white/20 shadow-[inset_0_-6px_12px_rgba(255,255,255,.25),inset_0_4px_10px_rgba(0,0,0,.25)]"
                            style={{ width: 42 * u, height: 42 * u }} />
                    ))}
                  </span>
                  <span className="font-semibold leading-[0.8] tracking-[-0.08em]"
                        style={{ fontSize: 150 * u, color: "rgba(255,255,255,.30)", textShadow: "0 -2px 0 rgba(0,0,0,.18), 0 6px 22px rgba(255,255,255,.16)" }}>
                    vhagar<sup className="align-super text-[0.16em] tracking-normal">®</sup>
                  </span>
                </div>
              )}
              {g.key === "chips" && (
                <div className="relative" style={{ width: 190 * u, height: 84 * u }}>
                  {([["Shirts", 0, 0], ["Tees", 58, 28], ["Polos", 20, 56]] as const).map(([t, x, y]) => (
                    <span key={t} className="absolute rounded-[3px] bg-store-dune px-2 py-0.5 font-semibold text-store-nomad shadow-sm"
                          style={{ left: x * u, top: y * u, fontSize: 17 * u }}>{t}</span>
                  ))}
                </div>
              )}
              {g.key === "notes" && (
                <div className="relative font-medium text-white" style={{ width: 150 * u, height: 84 * u, fontSize: 18 * u }}>
                  <span className="absolute" style={{ left: 0, top: 0 }}>Scan</span>
                  <span className="absolute" style={{ left: 60 * u, top: 28 * u }}>Bill</span>
                  <span className="absolute" style={{ left: 18 * u, top: 56 * u }}>Exchange</span>
                </div>
              )}
              {g.key === "link" && <span className="font-medium text-white/80" style={{ fontSize: 17 * u }}>vhagar.co</span>}
            </div>
          </div>
        ))}
      </div>

      {/* walk in */}
      <button ref={hintRef} type="button" tabIndex={-1} onClick={() => go(true)}
              className="absolute bottom-8 left-1/2 -translate-x-1/2 rounded-full bg-store-nomad/85 px-5 py-2.5 text-xs font-semibold text-white shadow-lg backdrop-blur-sm transition-colors hover:bg-store-nomad">
        Scroll to walk in ↓
      </button>

      {/* ---------- header ---------- */}
      <button type="button" tabIndex={-1} onClick={() => go(false)} className="absolute left-6 top-4" title="Back to the poster">
        {/* the lockup file is a padded square — crop to the dragon + wordmark */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/lockup-stone.png" alt="" className="h-[66px] w-[110px] object-cover" />
      </button>
      <div className="absolute right-8 top-8 flex gap-8 text-[14px] font-medium text-white/90">
        <span>Retail Store</span><span>// Kalher</span>
      </div>

      {/* ---------- Store · Shirts · Tees ---------- */}
      <div ref={tabsRef} className="absolute bottom-7 left-1/2 flex opacity-0" style={{ transform: "translate(-50%,40px)" }}>
        {TABS.map((t, i) => (
          <button key={t.k} ref={(el) => { tabBtnRefs.current[i] = el; }} type="button" tabIndex={-1}
                  onClick={() => { setHover(null); setTab(t.k); }}
                  className={`h-8 bg-store-dune text-[13px] font-semibold text-store-nomad ${t.k === "all" ? "w-[200px]" : "px-4"}`}>
            {t.label}
          </button>
        ))}
        {/* one ink glides to the active tab; the labels on it are a clipped light copy */}
        <div ref={inkRef} className="pointer-events-none absolute inset-y-0 bg-store-nomad" />
        <div className="pointer-events-none absolute inset-0 flex" style={{ clipPath: "inset(0 calc(100% - var(--ink-r,0px)) 0 var(--ink-l,0px))" }}>
          {TABS.map((t) => (
            <span key={t.k} className={`flex h-8 items-center justify-center text-[13px] font-semibold text-white ${t.k === "all" ? "w-[200px]" : "px-4"}`}>{t.label}</span>
          ))}
        </div>
      </div>

      {/* ---------- film grain ---------- */}
      <div className="pointer-events-none absolute -inset-10 opacity-[0.09] mix-blend-overlay motion-safe:animate-[grain_.6s_steps(6)_infinite]"
           style={{ backgroundImage: GRAIN, backgroundSize: "160px 160px" }} />
    </div>
  );
}

const GRAIN =
  "url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2' stitchTiles='stitch'/><feColorMatrix type='saturate' values='0'/></filter><rect width='100%' height='100%' filter='url(%23n)'/></svg>\")";

function Steel({ className = "", style, vertical }: { className?: string; style?: React.CSSProperties; vertical?: boolean }) {
  return (
    <div className={className}
         style={{
           ...style,
           borderRadius: 9,
           background: vertical
             ? "linear-gradient(90deg,#2f3833,#a7ada8 30%,#f4f5f2 46%,#c3c8c3 58%,#59625c 80%,#2c3430)"
             : "linear-gradient(180deg,#f6f7f4,#c4c9c4 35%,#7d857f 60%,#d7dbd6 78%,#4a524d)",
           boxShadow: "0 6px 14px rgba(0,0,0,.3)",
         }} />
  );
}

function Hanger({ w, u }: { w: number; u: number }) {
  // a hook over the rod and a wooden shoulder bar the piece hangs from
  const h = 30 * u;
  const c = w / 2;
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="block overflow-visible" aria-hidden>
      <path d={`M ${c} ${h * 0.7} L ${c} ${h * 0.42} C ${c} ${h * 0.12}, ${c + 11 * u} ${h * 0.02}, ${c + 11 * u} ${h * 0.3}`}
            fill="none" stroke="#a2a9a4" strokeWidth={2.2 * u} strokeLinecap="round" />
      <path d={`M ${w * 0.1} ${h - 2} Q ${c} ${h * 0.5} ${w * 0.9} ${h - 2}`} fill="none" stroke="#7a5a3c" strokeWidth={5 * u} strokeLinecap="round" />
    </svg>
  );
}
