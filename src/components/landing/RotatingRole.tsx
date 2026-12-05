import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type TransitionEvent,
} from "react";
import {
  BarChart3,
  Bug,
  Code2,
  PenTool,
  Server,
  type LucideIcon,
} from "lucide-react";
import { usePrefersReducedMotion } from "./doodles";

interface Role {
  word: string;
  icon: LucideIcon;
  text: string;
  chipBg: string;
  chipFg: string;
  line: string;
}

export const ROLES: Role[] = [
  {
    word: "Developer.",
    icon: Code2,
    text: "#039855",
    chipBg: "#d1fadf",
    chipFg: "#027a48",
    line: "#12b76a",
  },
  {
    word: "Designer.",
    icon: PenTool,
    text: "#e2472f",
    chipBg: "#ffe1d8",
    chipFg: "#d63d27",
    line: "#f0563f",
  },
  {
    word: "Tester.",
    icon: Bug,
    text: "#0284c7",
    chipBg: "#e0f2fe",
    chipFg: "#0369a1",
    line: "#0ba5ec",
  },
  {
    word: "Analyst.",
    icon: BarChart3,
    text: "#d97706",
    chipBg: "#fdf0b0",
    chipFg: "#b45309",
    line: "#dcb51c",
  },
  {
    word: "Engineer.",
    icon: Server,
    text: "#0a0d12",
    chipBg: "#eceef1",
    chipFg: "#1a1f29",
    line: "#0a0d12",
  },
];

/** Every row is taller than a line so descenders never peek into the window. */
const ROW = 1.5; // em
const EASE = "cubic-bezier(0.76, 0, 0.24, 1)";
const DURATION = 700; // ms

/**
 * "[icon] Developer." — a slot-machine roll through roles. The word and the
 * icon roll up together inside clipped windows, the width eases to the next
 * word, and the underline stays put and only changes colour. The list ends
 * with a copy of the first role so the loop never rolls backwards.
 */
export function RotatingRole({ interval = 2600 }: { interval?: number }) {
  const reduced = usePrefersReducedMotion();
  const [{ step, animate }, setState] = useState({ step: 0, animate: true });
  const [paused, setPaused] = useState(false);
  const [widths, setWidths] = useState<number[]>([]);
  const measure = useRef<(HTMLSpanElement | null)[]>([]);
  const N = ROLES.length;
  const index = step % N;
  const role = ROLES[index];
  const items = [...ROLES, ROLES[0]];

  useEffect(() => {
    if (reduced || paused) return;
    const t = window.setInterval(() => {
      if (document.hidden) return;
      // fallback wrap in case a transitionend was missed (e.g. background tab)
      setState((s) =>
        s.step >= N
          ? { step: 0, animate: false }
          : { step: s.step + 1, animate: true },
      );
    }, interval);
    return () => window.clearInterval(t);
  }, [reduced, paused, interval, N]);

  useLayoutEffect(() => {
    const read = () =>
      setWidths(measure.current.map((el) => el?.offsetWidth ?? 0));
    read();
    document.fonts?.ready.then(read);
    window.addEventListener("resize", read);
    return () => window.removeEventListener("resize", read);
  }, []);

  // after rolling onto the trailing copy, jump (invisibly) back to the real first row
  const onRollEnd = (e: TransitionEvent<HTMLSpanElement>) => {
    if (e.target !== e.currentTarget || e.propertyName !== "transform") return;
    if (step === N) setState({ step: 0, animate: false });
  };

  const roll = animate ? `transform ${DURATION}ms ${EASE}` : "none";
  const fade = animate ? `opacity ${DURATION}ms ${EASE}` : "none";

  return (
    <span
      className="inline-flex items-center gap-[0.18em] whitespace-nowrap"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
    >
      {/* icon chip: background tints, icon rolls */}
      <span
        className="relative inline-block size-[0.82em] shrink-0 overflow-hidden rounded-[0.22em] shadow-[0_2px_0_rgb(10_13_18/0.9)] ring-2 ring-ink-950"
        style={{
          background: role.chipBg,
          transition: `background-color ${DURATION}ms ${EASE}`,
        }}
      >
        <span
          className="absolute inset-x-0 top-0 flex flex-col"
          style={{
            transform: `translateY(${-step * 0.82}em)`,
            transition: roll,
          }}
        >
          {items.map((r, k) => {
            const Icon = r.icon;
            return (
              <span
                key={k}
                className="grid size-[0.82em] shrink-0 place-items-center"
                style={{ color: r.chipFg }}
              >
                <Icon className="size-[0.46em]" strokeWidth={2.2} />
              </span>
            );
          })}
        </span>
      </span>

      {/* word: width eases to the incoming word */}
      <span
        className="relative inline-block text-left"
        style={{
          width: widths[index] || undefined,
          transition: animate ? `width ${DURATION}ms ${EASE}` : "none",
        }}
      >
        {/* clipped window: only one row (plus descenders) is ever visible */}
        <span className="relative block [clip-path:inset(-0.25em_-0.12em_-0.1em_-0.12em)]">
          {/* in-flow placeholder keeps the text baseline aligned with the headline */}
          <span className="invisible whitespace-nowrap">{ROLES[0].word}</span>
          <span
            className="absolute top-0 left-0 flex flex-col items-start"
            style={{
              transform: `translateY(${-step * ROW}em)`,
              transition: roll,
            }}
            onTransitionEnd={onRollEnd}
          >
            {items.map((r, k) => (
              <span
                key={k}
                className="block whitespace-nowrap"
                style={{
                  height: `${ROW}em`,
                  color: r.text,
                  opacity: k === step ? 1 : 0,
                  transition: fade,
                }}
              >
                {r.word}
              </span>
            ))}
          </span>
        </span>

        {/* underline: below the window, so rolling words never cross it */}
        <svg
          viewBox="0 0 240 24"
          preserveAspectRatio="none"
          className="pointer-events-none absolute -bottom-[0.27em] left-0 h-[0.16em] w-full"
          aria-hidden
        >
          <path
            d="M4 15c26-11 46 7 76-3s48-9 78 1 52 6 78-6"
            fill="none"
            strokeWidth="4.5"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
            className="draw-path"
            style={{
              ["--len" as string]: 260,
              ["--d" as string]: "900ms",
              stroke: role.line,
              transition: `stroke ${DURATION}ms ${EASE}`,
            }}
          />
        </svg>

        {/* hidden measurers */}
        {ROLES.map((r, k) => (
          <span
            key={r.word}
            ref={(el) => {
              measure.current[k] = el;
            }}
            className="invisible absolute top-0 left-0 whitespace-nowrap"
            aria-hidden
          >
            {r.word}
          </span>
        ))}
      </span>
    </span>
  );
}
