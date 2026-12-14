"use client";

import { useEffect, useRef, useState } from "react";
import { STUDIO } from "./studio";

// The login's left panel: a steel rail of Vhagar shirts and tees in a studio.
// It opens straight at the rail — no intro to scroll past. The pieces slide in
// along the rod, then each one turns to face you once; after that it waits for
// the pointer. Hovering turns a piece from side-on to face you, its neighbours
// part, brushing past swings it, a chip names it, and Store · Shirts · Tees
// re-hangs the rail. CSS 3D + springs, no WebGL — it must stay light on the
// counter PC. Desktop only (lg+); phones never load it.
// Decorative: hidden from screen readers, nothing in it is focusable.

// Product-only cut-outs (no models): public/login/<id>.webp, 460 px wide, trimmed so
// the hanger's hook tip is the top edge, at the middle. h = height ÷ width.
type Piece = { id: string; name: string; kind: "shirt" | "tee"; h: number };
// ordered so neighbours contrast (colour, shirt/tee)
const PIECES: Piece[] = [
  { id: "shirt-sky-check", name: "Sky Blue Check Shirt", kind: "shirt", h: 620 / 460 },
  { id: "tee-black-slogan", name: "Black Slogan Tee", kind: "tee", h: 589 / 460 },
  { id: "shirt-rust-abstract", name: "Rust & Teal Abstract Shirt", kind: "shirt", h: 612 / 460 },
  { id: "tee-offwhite-slogan", name: "Off White Slogan Tee", kind: "tee", h: 594 / 460 },
  { id: "shirt-maroon", name: "Maroon Full-Sleeve Shirt", kind: "shirt", h: 591 / 460 },
  { id: "tee-sky-graphic", name: "Sky Blue Graphic Tee", kind: "tee", h: 577 / 460 },
  { id: "shirt-ecru-embroidered", name: "Ecru & Slate Embroidered Shirt", kind: "shirt", h: 610 / 460 },
  { id: "tee-dark-red-logo", name: "Dark Red Logo Tee", kind: "tee", h: 582 / 460 },
  { id: "shirt-black-stripe", name: "Black & Grey Stripe Shirt", kind: "shirt", h: 613 / 460 },
  { id: "shirt-navy-floral", name: "Navy Floral Shirt", kind: "shirt", h: 606 / 460 },
];
const TALLEST = Math.max(...PIECES.map((p) => p.h));
const src = (p: Piece) => `/login/${p.id}.webp`;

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
  const cardRefs = useRef<(HTMLDivElement | null)[]>([]);
  const tabBtnRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const [tab, setTab] = useState<TabK>("all");
  const [hover, setHover] = useState<number | null>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [ready, setReady] = useState(false); // the photos are decoded — hang them

  // all motion lives in refs; one rAF loop runs only while something still moves
  const m = useRef({
    reduce: false,
    inside: false, // the pointer is over the panel
    ptr: { x: sp(), y: sp(), vx: 0 },
    ink: { l: sp(), r: sp() },
    hover: null as number | null,
    cards: PIECES.map(() => ({ turn: sp(), shift: sp(), swing: sp(), base: sp(), vis: sp(0) })),
    placed: false,
    layout: { order: [] as number[], spacing: 0, cardW: 0, u: 1 },
    raf: 0,
    last: 0,
  });

  // ---- layout: where each visible piece hangs on the rod ----
  const { w, h } = size ?? { w: 900, h: 900 };
  const u = clamp(w / 1100, 0.62, 1.35);
  const order = PIECES.map((_, i) => i).filter((i) => tab === "all" || PIECES[i].kind === tab);
  const railW = w * 0.84;
  const spacing = Math.min(railW / (order.length + 0.9), 128 * u);
  // big enough to read the print, never taller than the space under the rod;
  // the same on every tab, so nothing jumps in size when the rail re-hangs
  const cardW = Math.min(340 * u, w * 0.31, (h * 0.46) / TALLEST);
  // a piece's resting place on the rod — a little left of centre, because hanging side-on its near half leans right
  const rest = (k: number) => (k - (order.length - 1) / 2) * spacing - cardW * 0.05;
  const rodY = h * 0.27;
  const floorY = h * 0.89;
  const depth = 1300 * u; // the CSS perspective
  m.current.layout = { order, spacing, cardW, u };

  // ---- write every transform from the current spring values (re-made each render; the loop reads the latest) ----
  const paint = () => {
    const s = m.current;
    const px = s.ptr.x.x, py = s.ptr.y.x;
    if (roomRef.current) {
      roomRef.current.style.transform =
        `translate3d(${-px * 10 * u}px, ${-py * 6 * u}px, 0) rotateY(${px * 4}deg) rotateX(${py * -3}deg)`;
    }

    const hi = s.hover;
    s.cards.forEach((c, i) => {
      const el = cardRefs.current[i];
      if (!el) return;
      const t = c.turn.x;
      const z = 90 * t * u; // it comes towards you — and down a touch, so its hook stays on the rod
      const y = (h / 2 - rodY) * (z / depth);
      // a piece leaving the rail is lifted off the rod as it fades
      el.style.transform =
        `translate3d(${c.base.x + c.shift.x}px, ${y + (c.vis.x - 1) * 26 * u}px, ${z}px) rotateZ(${c.swing.x}deg) ` +
        `rotateY(${-56 * (1 - t)}deg) rotateX(${4 * t}deg)`;
      el.style.opacity = String(clamp(c.vis.x));
      el.style.visibility = c.vis.x < 0.02 && c.vis.t === 0 ? "hidden" : "";
      el.style.zIndex = String(hi === i ? 40 : 20 - (hi == null ? 0 : Math.abs(order.indexOf(i) - order.indexOf(hi))));
      el.style.setProperty("--shade", String(clamp(1 - t)));
    });
    // the name chip sits under the hem of the piece that is facing you
    if (capRef.current) {
      if (hi != null) {
        const c = s.cards[hi];
        capRef.current.style.transform = `translate3d(${c.base.x + c.shift.x}px,0,0) translateX(-50%)`;
        capRef.current.style.opacity = String(clamp(c.turn.x * 1.4 - 0.2));
      } else capRef.current.style.opacity = "0";
    }
    if (tabsRef.current) {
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
      // the ink's leading edge is quicker than its trailing edge, so it stretches, then gathers
      const right = s.ink.r.t > s.ink.r.x + 0.5;
      adv(s.ink.l, right ? 110 : 280, right ? 21 : 33);
      adv(s.ink.r, right ? 280 : 110, right ? 33 : 21);
      for (const c of s.cards) {
        adv(c.turn, 120, crit(120, 0.82));
        adv(c.shift, 140, crit(140, 0.9));
        adv(c.base, 60, crit(60, 0.95));
        adv(c.vis, 70, crit(70, 1));
        if (R) { c.swing.x = 0; c.swing.v = 0; }
        else { step(c.swing, 26, 1.6, dt); c.swing.x = clamp(c.swing.x, -12, 12); } // a pendulum
      }
      paintRef.current();
      const moving =
        !still(s.ptr.x) || !still(s.ptr.y) || !still(s.ink.l, 0.05) || !still(s.ink.r, 0.05) ||
        s.cards.some((c) => !still(c.turn) || !still(c.shift, 0.05) || !still(c.swing, 0.01) || !still(c.base, 0.05) || !still(c.vis));
      s.raf = moving ? requestAnimationFrame(frame) : 0;
    };
    s.raf = requestAnimationFrame(frame);
  };
  const kick = () => kickRef.current();

  // ---- decode the photos first, so the rail fills in one move instead of popping in ----
  useEffect(() => {
    let live = true;
    const go = () => { if (live) setReady(true); };
    const slow = window.setTimeout(go, 4000); // weak signal: hang what has arrived
    Promise.allSettled(PIECES.map((p) => { const i = new Image(); i.src = src(p); return i.decode(); })).then(go);
    return () => { live = false; window.clearTimeout(slow); };
  }, []);

  // ---- size + reduced motion + pointer ----
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const s = m.current;
    s.reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    const move = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      s.inside = true;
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
      const box = piecesRef.current;
      if (!box) return;
      const r = box.getBoundingClientRect();
      const { order, spacing, cardW, u } = s.layout;
      const x = cx - r.left, y = cy - r.top;
      let best: number | null = null;
      if (y > -20 * u && y < cardW * TALLEST + 30 * u) {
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
      s.inside = false;
      s.ptr.x.t = 0; s.ptr.y.t = 0;
      if (s.hover != null) { s.hover = null; setHover(null); }
      kick();
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerdown", move);
    el.addEventListener("pointerleave", leave);
    kick();
    return () => {
      ro.disconnect();
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerdown", move);
      el.removeEventListener("pointerleave", leave);
      cancelAnimationFrame(s.raf);
      s.raf = 0;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- hang the pieces where the layout says; re-hang on a tab change ----
  useEffect(() => {
    const s = m.current;
    const hang = ready && size != null;
    PIECES.forEach((_, i) => {
      const k = order.indexOf(i);
      const c = s.cards[i];
      if (k >= 0) c.base.t = rest(k);
      c.vis.t = hang && k >= 0 ? 1 : 0;
      if (hang && !s.placed) {
        // the first time, they run in along the rod from the right, the last one from furthest away
        c.base.x = c.base.t + (s.reduce ? 0 : (140 + 46 * k) * u);
        if (!s.reduce) c.swing.v = 34;
      }
    });
    if (hang) s.placed = true;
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
  }, [tab, spacing, ready, size != null]);

  // ---- hover: the piece turns to face you, its neighbours part ----
  useEffect(() => {
    const s = m.current;
    s.hover = hover;
    const hk = hover == null ? -1 : order.indexOf(hover);
    const last = order.length - 1;
    const end = railW / 2 - 12 * u; // nothing is pushed past the posts
    const tight = Math.min(spacing, cardW * 0.14); // the closest two pieces may hang
    // how far in from an end the facing piece must be for the n pieces beyond it to fit
    const room = (n: number) => (n ? cardW * 0.5 + n * tight : cardW * 0.36);
    const hx = hk < 0 ? 0 : clamp(rest(hk), -end + room(hk), end - room(last - hk));
    PIECES.forEach((_, i) => {
      const c = s.cards[i];
      c.turn.t = i === hover ? 1 : 0;
      const k = order.indexOf(i);
      if (hk < 0 || k < 0) { c.shift.t = 0; return; }
      if (k === hk) { c.shift.t = hx - rest(k); return; }
      const a = Math.abs(k - hk);
      const push = cardW * 0.5 * (a === 1 ? 1 : a === 2 ? 0.75 : a === 3 ? 0.5 : a === 4 ? 0.3 : 0.15);
      const x = k > hk ? Math.min(rest(k) + push, end - cardW * 0.1 - (last - k) * tight) : Math.max(rest(k) - push, -end + k * tight);
      c.shift.t = x - rest(k);
    });
    kick();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hover, cardW, spacing, tab]);

  // ---- shown once: each piece on the rail turns to face you, then it rests ----
  // Stops for good when the pointer comes over, and waits while someone is typing.
  useEffect(() => {
    const s = m.current;
    if (!ready || s.reduce) return;
    let k = 0;
    const id = window.setInterval(() => {
      if (s.inside) { window.clearInterval(id); return; }
      if (document.hidden) return;
      if (document.activeElement instanceof HTMLInputElement) { setHover(null); return; }
      const { order } = s.layout;
      if (k >= order.length) { setHover(null); window.clearInterval(id); return; }
      setHover(order[k++]);
    }, 1900);
    return () => window.clearInterval(id);
  }, [ready, tab]);

  return (
    <div ref={root} aria-hidden className="absolute inset-0 select-none overflow-hidden" style={{ perspective: `${depth}px` }}>
      {/* ---------- the studio: a dark ceiling into warm Dune walls, a pale floor ---------- */}
      <div ref={roomRef} className="absolute inset-0 origin-center will-change-transform" style={{ transformStyle: "preserve-3d" }}>
        {/* the wall stands a garment's width behind the rail (scaled back up to fill the panel):
            at the rail's own depth it would slice the far half off every piece hanging side-on */}
        <div className="absolute inset-0" style={{ transform: `translateZ(${-cardW}px) scale(${1 + cardW / depth})` }}>
          <div className="absolute -inset-[8%]" style={{ background: STUDIO }} />
          <div className="absolute inset-x-[-8%] bottom-[-8%] top-[68%]" style={{ background: "radial-gradient(55% 50% at 50% 50%, rgba(255,255,255,.35), transparent)" }} />
        </div>

        {/* the embossed wall label */}
        <p className="absolute left-1/2 top-[11%] -translate-x-1/2 whitespace-nowrap font-semibold leading-[0.8] tracking-[-0.06em]"
           style={{ fontSize: 96 * u, color: "rgba(255,255,255,.07)", textShadow: "0 1px 0 rgba(255,255,255,.06), 0 -1px 0 rgba(0,0,0,.35)" }}>
          vhagar / clothing
        </p>

        {/* the rail: a steel П on bell feet */}
        <div className="absolute left-1/2 -translate-x-1/2" style={{ top: rodY, width: railW, height: floorY - rodY, transformStyle: "preserve-3d" }}>
          <Steel className="absolute inset-x-0 top-0" style={{ height: 7 * u }} />
          {[0, 1].map((side) => (
            <div key={side} className="absolute top-0 h-full" style={{ [side ? "right" : "left"]: 0, width: 9 * u } as React.CSSProperties}>
              <Steel className="absolute inset-x-0 top-0" style={{ bottom: 20 * u }} vertical />
              <div className="absolute bottom-0 left-1/2 -translate-x-1/2"
                   style={{ width: 64 * u, height: 22 * u, borderRadius: "50% 50% 5px 5px / 95% 95% 5px 5px",
                            background: "linear-gradient(90deg,#39413c,#b9bfba 38%,#eef0ec 50%,#9aa29d 64%,#353d38)" }} />
              <div className="absolute left-1/2 h-3 -translate-x-1/2 rounded-[50%] bg-black/30 blur-sm" style={{ bottom: -6, width: 90 * u }} />
            </div>
          ))}

          {/* the pieces: the photo's top edge is the hook, so it loops over the rod */}
          <div ref={piecesRef} className="pointer-events-none absolute left-1/2 top-0" style={{ transformStyle: "preserve-3d" }}>
            {PIECES.map((p, i) => (
              <div key={p.id} ref={(el) => { cardRefs.current[i] = el; }}
                   className="absolute top-0 opacity-0 will-change-transform"
                   style={{ width: cardW, height: cardW * p.h, marginLeft: -cardW / 2, marginTop: -3 * u, transformOrigin: "50% 0" }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={src(p)} alt="" draggable={false} className="block h-full w-full" style={{ filter: `drop-shadow(0 ${12 * u}px ${12 * u}px rgba(10,16,12,.38))` }} />
                {/* light on the cloth only: masked to the garment */}
                <div className="absolute inset-0 overflow-hidden"
                     style={{ WebkitMaskImage: `url(${src(p)})`, maskImage: `url(${src(p)})`, WebkitMaskSize: "100% 100%", maskSize: "100% 100%" }}>
                  <div className="absolute inset-0 bg-gradient-to-r from-black/45 via-black/10 to-transparent" style={{ opacity: "var(--shade,1)" }} />
                  <div className={`absolute inset-y-0 -left-[70%] w-[70%] bg-gradient-to-r from-transparent via-white/30 to-transparent ${hover === i ? "motion-safe:animate-[sheen_.75s_ease-out_forwards]" : "opacity-0"}`} />
                </div>
              </div>
            ))}
            {/* the name chip under the hem */}
            <div ref={capRef} className="pointer-events-none absolute left-0 whitespace-nowrap rounded-[3px] bg-store-nomad px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-white opacity-0 shadow"
                 style={{ top: cardW * TALLEST + 34 * u }}>
              {hover != null ? PIECES[hover].name : ""}
            </div>
          </div>
        </div>
      </div>

      {/* ---------- header ---------- */}
      {/* the lockup file is a padded square — crop to the dragon + wordmark */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/brand/lockup-stone.png" alt="" draggable={false} className="pointer-events-none absolute left-6 top-4 h-[66px] w-[110px] object-cover" />
      <div className="pointer-events-none absolute right-8 top-8 flex gap-8 text-[14px] font-medium text-white/90">
        <span>Retail Store</span><span>// Kalher</span>
      </div>

      {/* ---------- Store · Shirts · Tees ---------- */}
      <div ref={tabsRef} className="absolute bottom-7 left-1/2 flex -translate-x-1/2">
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
