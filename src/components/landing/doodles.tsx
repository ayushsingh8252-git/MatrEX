import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { cn } from "@/lib/cn";

/**
 * Hand-drawn doodle kit for the landing page — original inline SVGs.
 * Thick ink outlines + flat fills + hard offset "sticker" shadows give the
 * collage feel; motion comes from the keyframes in index.css.
 */

const INK = "#0a0d12";
const STROKE = { stroke: INK, strokeWidth: 2.5, strokeLinecap: "round", strokeLinejoin: "round" } as const;
export const stickerShadow = "[filter:drop-shadow(3px_3px_0_rgb(10_13_18))]";

/* ------------------------------------------------------------------ */
/* Pointer tracking shared by every eyeball: one listener, direct DOM. */
/* ------------------------------------------------------------------ */
type TrackedEye = { pupil: SVGGElement; reach: number };
const tracked = new Set<TrackedEye>();
let pointer: { x: number; y: number } | null = null;
let frame = 0;

function paint() {
  frame = 0;
  if (!pointer) return;
  for (const { pupil, reach } of tracked) {
    const ball = pupil.parentElement as unknown as SVGGraphicsElement | null;
    if (!ball) continue;
    const r = ball.getBoundingClientRect();
    if (r.bottom < 0 || r.top > window.innerHeight) continue;
    const dx = pointer.x - (r.left + r.width / 2);
    const dy = pointer.y - (r.top + r.height / 2);
    const d = Math.hypot(dx, dy) || 1;
    const k = Math.min(1, d / 140) * reach;
    pupil.setAttribute("transform", `translate(${((dx / d) * k).toFixed(2)} ${((dy / d) * k).toFixed(2)})`);
  }
}
function onPointer(e: PointerEvent) {
  pointer = { x: e.clientX, y: e.clientY };
  if (!frame) frame = requestAnimationFrame(paint);
}
function onScroll() {
  if (pointer && !frame) frame = requestAnimationFrame(paint);
}
function track(eye: TrackedEye) {
  if (!tracked.size) {
    window.addEventListener("pointermove", onPointer, { passive: true });
    window.addEventListener("scroll", onScroll, { passive: true });
  }
  tracked.add(eye);
  return () => {
    tracked.delete(eye);
    if (!tracked.size) {
      window.removeEventListener("pointermove", onPointer);
      window.removeEventListener("scroll", onScroll);
    }
  };
}

interface DoodleProps {
  className?: string;
  style?: CSSProperties;
}

/** An eyeball that follows the cursor and blinks now and then. */
export function Eyeball({
  size = 56,
  iris = "#12b76a",
  veins = false,
  blinkDelay = 0,
  className,
  style,
}: DoodleProps & { size?: number; iris?: string; veins?: boolean; blinkDelay?: number }) {
  const pupil = useRef<SVGGElement>(null);
  useEffect(() => (pupil.current ? track({ pupil: pupil.current, reach: 9 }) : undefined), []);
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} className={className} style={style} aria-hidden>
      <g>
        <circle cx="32" cy="32" r="28" fill="#fff" {...STROKE} />
        {veins && (
          <g stroke="#f0563f" strokeWidth="1.2" fill="none" strokeLinecap="round" opacity="0.8">
            <path d="M6 30c5 1 7 3 10 2" />
            <path d="M8 42c4-2 7-1 9-3" />
            <path d="M57 24c-4 1-6 3-9 2" />
            <path d="M55 43c-3-1-6 0-8-2" />
          </g>
        )}
        <g ref={pupil} transform="translate(2 3)">
          <circle cx="32" cy="32" r="12" fill={iris} {...STROKE} strokeWidth={2} />
          <circle cx="32" cy="32" r="5.5" fill={INK} />
          <circle cx="28.5" cy="28.5" r="2.2" fill="#fff" />
        </g>
        <ellipse
          className="eyelid"
          style={{ ["--blink" as string]: `${blinkDelay}s` }}
          cx="32"
          cy="32"
          rx="28"
          ry="28"
          fill="#fbe27a"
          {...STROKE}
        />
      </g>
    </svg>
  );
}

/** Flickering lightning bolt. */
export function Bolt({ size = 48, color = "#f2cf3c", rotate = 0, className, style }: DoodleProps & { size?: number; color?: string; rotate?: number }) {
  return (
    <svg
      viewBox="0 0 64 64"
      width={size}
      height={size}
      className={cn("animate-bolt", stickerShadow, className)}
      style={{ ["--rot" as string]: `${rotate}deg`, ...style }}
      aria-hidden
    >
      <path d="M38 3 9 37h20l-6 24 32-38H35z" fill={color} {...STROKE} />
    </svg>
  );
}

/** Four-point sparkle. */
export function Sparkle({ size = 22, color = "#0a0d12", className, style }: DoodleProps & { size?: number; color?: string }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} className={cn("animate-twinkle", className)} style={style} aria-hidden>
      <path d="M12 1c1 7 4 10 11 11-7 1-10 4-11 11-1-7-4-10-11-11 7-1 10-4 11-11z" fill={color} />
    </svg>
  );
}

/** Saucer beaming up a job card. */
export function Ufo({ size = 150, className, style }: DoodleProps & { size?: number }) {
  const id = useId();
  return (
    <svg viewBox="0 0 140 170" width={size} height={(size * 170) / 140} className={className} style={style} aria-hidden>
      <defs>
        <linearGradient id={`${id}-beam`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#fbe27a" stopOpacity="0.95" />
          <stop offset="1" stopColor="#fbe27a" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path className="animate-beam" d="M52 52h36l38 118H14z" fill={`url(#${id}-beam)`} />
      {/* job card being lifted */}
      <g className="animate-float" style={{ ["--rot" as string]: "-8deg", transformBox: "fill-box", transformOrigin: "center" }}>
        <rect x="46" y="104" width="48" height="34" rx="5" fill="#fff" {...STROKE} strokeWidth={2} />
        <circle cx="56" cy="114" r="4" fill="#12b76a" />
        <path d="M64 112h22M64 118h14M52 128h34" stroke={INK} strokeWidth="2" strokeLinecap="round" />
      </g>
      {/* dome with a pilot eye */}
      <path d="M44 40c0-17 11-28 26-28s26 11 26 28" fill="#b2ddff" {...STROKE} />
      <circle cx="70" cy="30" r="8" fill="#fff" {...STROKE} strokeWidth={2} />
      <circle cx="72" cy="31" r="3.5" fill={INK} />
      {/* saucer */}
      <ellipse cx="70" cy="44" rx="62" ry="14" fill="#dcdfe4" {...STROKE} />
      <ellipse cx="70" cy="40" rx="40" ry="5" fill="#fff" opacity="0.7" />
      {[24, 47, 70, 93, 116].map((x, i) => (
        <circle
          key={x}
          cx={x}
          cy={i % 2 ? 50 : 48}
          r="3.6"
          fill={i % 2 ? "#ff7a5c" : "#32d583"}
          className="animate-twinkle"
          style={{ animationDelay: `${i * 0.3}s`, transformBox: "fill-box", transformOrigin: "center" }}
        />
      ))}
    </svg>
  );
}

/** Paper plane trailing a looping dashed path. */
export function PaperPlane({ size = 200, className, style }: DoodleProps & { size?: number }) {
  return (
    <svg viewBox="0 0 220 120" width={size} height={(size * 120) / 220} className={className} style={style} aria-hidden>
      <path
        d="M4 100c30-6 52-20 60-44 6-18-10-30-22-20-14 12 4 40 34 42 34 2 62-20 96-46"
        fill="none"
        stroke="#858c99"
        strokeWidth="2"
        strokeDasharray="6 6"
        strokeLinecap="round"
        className="animate-dash"
      />
      <g transform="translate(168 6) rotate(8)">
        <path d="M0 26 46 4 30 46 20 32z" fill="#fff" {...STROKE} />
        <path d="M20 32 46 4" fill="none" {...STROKE} strokeWidth={2} />
        <path d="M20 32l-2 12 8-8" fill="#dcdfe4" {...STROKE} strokeWidth={2} />
      </g>
    </svg>
  );
}

/** Hand-drawn underline that draws itself in. */
export function Squiggle({ className, color = "#f0563f", delay = 0 }: { className?: string; color?: string; delay?: number }) {
  return (
    <svg viewBox="0 0 240 24" preserveAspectRatio="none" className={className} aria-hidden>
      <path
        d="M4 15c26-11 46 7 76-3s48-9 78 1 52 6 78-6"
        fill="none"
        stroke={color}
        strokeWidth="5"
        strokeLinecap="round"
        className="draw-path"
        style={{ ["--len" as string]: 260, ["--d" as string]: `${delay}ms` }}
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

/** Curly hand-drawn arrow, for margin annotations. */
export function CurlyArrow({ className, delay = 0 }: { className?: string; delay?: number }) {
  return (
    <svg viewBox="0 0 90 70" className={className} aria-hidden>
      <path
        d="M6 8c22 2 40 10 42 26 2 14-14 18-16 8-2-12 22-14 34 0 6 7 9 14 10 22"
        fill="none"
        {...STROKE}
        strokeWidth={2.2}
        className="draw-path"
        style={{ ["--len" as string]: 170, ["--d" as string]: `${delay}ms` }}
      />
      <path d="M68 58l10 8 5-12" fill="none" {...STROKE} strokeWidth={2.2} />
    </svg>
  );
}

/** A job seeker in free fall, briefcase in hand, eyeball for a head. */
export function FallingSeeker({ size = 130, className, style }: DoodleProps & { size?: number }) {
  return (
    <div className={cn("animate-tumble", className)} style={style}>
      <svg viewBox="0 0 120 150" width={size} height={(size * 150) / 120} className={stickerShadow} aria-hidden>
        {/* legs */}
        <path d="M54 92 34 118l-14-4" fill="none" {...STROKE} strokeWidth={6} stroke="#3a4150" />
        <path d="M66 92l18 22 4 20" fill="none" {...STROKE} strokeWidth={6} stroke="#3a4150" />
        <path d="M12 108l10 2-2 10-12-4z" fill={INK} />
        <path d="M82 132l12 2-2 9-12-3z" fill={INK} />
        {/* arms */}
        <path d="M48 60 26 44l-8-14" fill="none" {...STROKE} strokeWidth={5} stroke="#5b6372" />
        <path d="M74 62l24 8 10 14" fill="none" {...STROKE} strokeWidth={5} stroke="#5b6372" />
        {/* torso */}
        <path d="M46 54h30l-6 42H52z" fill="#fff" {...STROKE} />
        <path d="M61 56l-4 10 4 22 4-22z" fill="#f0563f" {...STROKE} strokeWidth={1.8} />
        {/* briefcase */}
        <g transform="rotate(14 106 92)">
          <rect x="92" y="84" width="30" height="22" rx="3" fill="#f2cf3c" {...STROKE} />
          <path d="M101 84v-5h12v5" fill="none" {...STROKE} strokeWidth={2} />
        </g>
        {/* eyeball head */}
        <circle cx="61" cy="32" r="22" fill="#fff" {...STROKE} />
        <circle cx="66" cy="28" r="9" fill="#12b76a" {...STROKE} strokeWidth={2} />
        <circle cx="66" cy="28" r="4" fill={INK} />
        <circle cx="63.5" cy="25.5" r="1.6" fill="#fff" />
        {/* tiny sweat drops */}
        <path d="M30 18c-2 4-2 7 1 7s3-3-1-7z" fill="#53b1fd" stroke={INK} strokeWidth="1.4" />
      </svg>
    </div>
  );
}

/** Magnifying glass with an eye in the lens. */
export function Magnifier({ size = 64, className, style }: DoodleProps & { size?: number }) {
  return (
    <svg viewBox="0 0 72 72" width={size} height={size} className={cn(stickerShadow, className)} style={style} aria-hidden>
      <path d="M46 46l20 20" {...STROKE} strokeWidth={8} />
      <path d="M46 46l20 20" stroke="#f0563f" strokeWidth="4" strokeLinecap="round" />
      <circle cx="30" cy="30" r="24" fill="#fff" {...STROKE} strokeWidth={3} />
      <circle cx="33" cy="32" r="10" fill="#53b1fd" {...STROKE} strokeWidth={2} />
      <circle cx="33" cy="32" r="4.5" fill={INK} />
      <circle cx="30" cy="29" r="1.8" fill="#fff" />
    </svg>
  );
}

/** Rotating circular-text badge. */
export function SpinBadge({
  text = "YOUR NEXT JOB • ALREADY IN MOTION • ",
  size = 120,
  center,
  className,
  style,
}: DoodleProps & { text?: string; size?: number; center?: ReactNode }) {
  const id = useId();
  return (
    <div className={cn("relative grid place-items-center", className)} style={{ width: size, height: size, ...style }}>
      <svg viewBox="0 0 120 120" className="absolute inset-0 size-full animate-spin-slow" aria-hidden>
        <defs>
          <path id={`${id}-c`} d="M60 60m-46 0a46 46 0 1 1 92 0a46 46 0 1 1-92 0" />
        </defs>
        <circle cx="60" cy="60" r="58" fill="#fff" stroke={INK} strokeWidth="2" />
        <text fontFamily="Geist Mono, monospace" fontSize="10.5" fontWeight="600" letterSpacing="2.2" fill={INK}>
          <textPath href={`#${id}-c`}>{text}</textPath>
        </text>
      </svg>
      <div className="relative">{center}</div>
    </div>
  );
}

/** Small eyeballs drifting upwards like bubbles (decorative background). */
export function RisingEyes({ count = 7, className }: { count?: number; className?: string }) {
  return (
    <div className={cn("pointer-events-none absolute inset-0 overflow-hidden", className)} aria-hidden>
      {Array.from({ length: count }).map((_, i) => {
        const left = (i * 37 + 11) % 100;
        const s = 10 + ((i * 7) % 14);
        return (
          <svg
            key={i}
            viewBox="0 0 20 20"
            width={s}
            height={s}
            className="absolute bottom-0 animate-rise"
            style={{ left: `${left}%`, animationDelay: `${(i * 1.3) % 9}s`, animationDuration: `${8 + (i % 4) * 2}s` }}
          >
            <circle cx="10" cy="10" r="8.5" fill="#fff" stroke="#b2ddff" strokeWidth="1.5" />
            <circle cx={11 + (i % 3) - 1} cy="9" r="3.6" fill={i % 2 ? "#53b1fd" : "#32d583"} />
            <circle cx={11 + (i % 3) - 1} cy="9" r="1.6" fill={INK} />
          </svg>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Text effects                                                         */
/* ------------------------------------------------------------------ */

function rand(n: number) {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

/**
 * Letters start scattered around (rotated, offset) and tumble into place.
 * Pass `play={false}` to hold them until the block scrolls into view.
 */
export function ScatterText({
  text,
  className,
  delay = 0,
  step = 38,
  spread = 1,
  play = true,
}: {
  text: string;
  className?: string;
  delay?: number;
  step?: number;
  spread?: number;
  play?: boolean;
}) {
  let i = 0;
  const words = text.split(" ");
  return (
    <span className={className}>
      <span className="sr-only">{text}</span>
      <span aria-hidden>
        {words.map((w, wi) => (
          <span key={wi} className="inline-block whitespace-nowrap">
            {[...w].map((ch, ci) => {
              const n = i++;
              const vars = {
                "--tx": `${((rand(n) - 0.5) * 260 * spread).toFixed(0)}px`,
                "--ty": `${((rand(n + 50) - 0.65) * 200 * spread).toFixed(0)}px`,
                "--r": `${((rand(n + 99) - 0.5) * 200).toFixed(0)}deg`,
                "--d": `${delay + n * step}ms`,
              } as CSSProperties;
              return (
                <span key={ci} className="scatter-hover">
                  <span className={play ? "scatter-letter" : "inline-block opacity-0"} style={vars}>
                    {ch}
                  </span>
                </span>
              );
            })}
            {wi < words.length - 1 && " "}
          </span>
        ))}
      </span>
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Hooks                                                                */
/* ------------------------------------------------------------------ */

export function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(
    () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const on = () => setReduced(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return reduced;
}

/** True once the element has entered the viewport (fires once). */
export function useInView<T extends Element>(rootMargin = "0px 0px -15% 0px") {
  const ref = useRef<T>(null);
  const [inView, setInView] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || inView) return;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setInView(true);
          io.disconnect();
        }
      },
      { rootMargin },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [inView, rootMargin]);
  return [ref, inView] as const;
}

/**
 * Writes a 0→1 scroll progress for an element into a CSS variable on it,
 * without re-rendering. `start`/`end` are viewport fractions for the
 * element's top edge.
 */
export function useScrollProgress<T extends HTMLElement>(varName: string, start = 1, end = 0.3, reduced = false) {
  const ref = useRef<T>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (reduced) {
      el.style.setProperty(varName, "1");
      return;
    }
    let raf = 0;
    const update = () => {
      raf = 0;
      const vh = window.innerHeight;
      const top = el.getBoundingClientRect().top;
      const p = (vh * start - top) / (vh * (start - end));
      el.style.setProperty(varName, Math.min(1, Math.max(0, p)).toFixed(3));
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, [varName, start, end, reduced]);
  return ref;
}
