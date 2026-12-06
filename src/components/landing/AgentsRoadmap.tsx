import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { Check, ShieldCheck } from "lucide-react";
import { AGENTS } from "@/data/agents";
import { Bolt, RisingEyes, ScatterText, Sparkle, Ufo, useInView } from "./doodles";
import { cn } from "@/lib/cn";

/** Keycap colours: face, darker edge (the "travel"), glow when pressed. */
const KEY_STYLE: Record<string, { face: string; edge: string; glow: string }> = {
  discovery: { face: "#32d583", edge: "#027a48", glow: "rgb(50 213 131 / 0.55)" },
  matching: { face: "#f2cf3c", edge: "#a88a0f", glow: "rgb(242 207 60 / 0.5)" },
  resume: { face: "#ff7a5c", edge: "#b8321e", glow: "rgb(255 122 92 / 0.5)" },
  application: { face: "#84caff", edge: "#1570ef", glow: "rgb(132 202 255 / 0.5)" },
  outreach: { face: "#f6f7f8", edge: "#858c99", glow: "rgb(255 255 255 / 0.4)" },
};

export function AgentsRoadmap() {
  const [active, setActive] = useState(AGENTS[0].id);
  const agent = AGENTS.find((a) => a.id === active)!;
  const index = AGENTS.findIndex((a) => a.id === active);
  const [headRef, headIn] = useInView<HTMLDivElement>();
  const sectionRef = useRef<HTMLElement>(null);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);

  // Physical keyboard: press A / Y / U / S / H while the section is on screen.
  useEffect(() => {
    let visible = false;
    const el = sectionRef.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => (visible = e.isIntersecting), { threshold: 0.35 });
    io.observe(el);
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (!visible || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement;
      if (t.closest("input, textarea, select, [contenteditable='true']")) return;
      const hit = AGENTS.find((a) => a.key.toLowerCase() === e.key.toLowerCase());
      if (hit) setActive(hit.id);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      io.disconnect();
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  const onArrows = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    const next = (index + (e.key === "ArrowRight" ? 1 : AGENTS.length - 1)) % AGENTS.length;
    setActive(AGENTS[next].id);
    tabs.current[next]?.focus();
  };

  return (
    <section
      id="agents"
      ref={sectionRef}
      className="relative scroll-mt-24 overflow-hidden bg-[#0b0d14] py-24 text-white sm:py-32"
    >
      {/* poster backdrop: deep blue + rust washes, film grain, faint grid */}
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(60%_50%_at_15%_10%,rgb(36_52_110/0.55),transparent),radial-gradient(50%_45%_at_90%_85%,rgb(110_60_30/0.45),transparent)]" />
      <div className="pointer-events-none absolute inset-0 bg-grid-dark opacity-40 mask-fade-y" />
      <div className="pointer-events-none absolute inset-0 bg-grain opacity-[0.09] mix-blend-overlay" />
      <RisingEyes count={9} className="opacity-70" />

      <div className="pointer-events-none absolute top-14 left-[6%] hidden lg:block" aria-hidden>
        <div className="animate-float-slow" style={{ ["--rot" as string]: "-10deg" }}>
          <Ufo size={120} />
        </div>
      </div>
      <Bolt size={54} rotate={-14} className="absolute top-24 right-[8%] hidden md:block" />
      <Sparkle size={16} color="#fbe27a" className="absolute top-[42%] left-[4%]" />
      <Sparkle size={12} color="#ff7a5c" className="absolute right-[5%] bottom-24" style={{ animationDelay: "1s" }} />

      <div className="relative mx-auto max-w-6xl px-5 sm:px-8">
        <div ref={headRef} className="flex flex-col items-center text-center">
          <p className="font-mono text-[10.5px] font-semibold tracking-[0.55em] text-coral-400 uppercase sm:text-[11.5px] sm:tracking-[0.7em]">
            On the roadmap
          </p>
          <h2 className="mt-6 font-serif text-[2.6rem] leading-none tracking-[-0.02em] text-white sm:text-6xl">Five agents.</h2>
          <ScatterText
            text="ONE PIPELINE."
            play={headIn}
            step={55}
            spread={0.7}
            className="mt-2 block font-display text-[3.1rem] leading-none font-extrabold tracking-[-0.03em] text-sun-400 [text-shadow:4px_4px_0_rgb(110_60_30/0.9)] sm:text-[5.5rem]"
          />
          <p className="mt-7 max-w-2xl text-[16px] leading-relaxed text-pretty text-ink-300 sm:text-[17px]">
            Phase 1 is the foundation: directory, discovery, matching and tracking. These agents plug in next — none of
            them run yet.
          </p>
        </div>

        {/* keyboard */}
        <div className="mx-auto mt-14 max-w-3xl">
          <div
            role="tablist"
            aria-label="Agents"
            onKeyDown={onArrows}
            className="grid grid-cols-5 gap-2 rounded-[22px] border border-white/10 bg-gradient-to-b from-white/[0.08] to-white/[0.02] p-2.5 pb-4 shadow-[inset_0_1px_0_rgb(255_255_255/0.08),0_30px_60px_-20px_rgb(0_0_0/0.8)] sm:gap-3 sm:p-4 sm:pb-6"
          >
            {AGENTS.map((a, i) => {
              const k = KEY_STYLE[a.id];
              const selected = a.id === active;
              return (
                <button
                  key={a.id}
                  ref={(el) => {
                    tabs.current[i] = el;
                  }}
                  role="tab"
                  id={`agent-tab-${a.id}`}
                  aria-selected={selected}
                  aria-controls="agent-panel"
                  tabIndex={selected ? 0 : -1}
                  onClick={() => setActive(a.id)}
                  className="keycap flex aspect-[1/1.05] flex-col justify-between rounded-xl p-2 text-left text-ink-950 sm:rounded-2xl sm:p-3"
                  style={{ background: k.face, ["--edge" as string]: k.edge, ["--glow" as string]: k.glow } as CSSProperties}
                >
                  <span className="font-display text-[1.6rem] leading-none font-extrabold sm:text-[2.6rem]">{a.key}</span>
                  <span className="hidden text-[11px] leading-tight font-semibold sm:block">{a.name.replace(" Agent", "")}</span>
                  <span className="font-mono text-[8.5px] font-semibold tracking-wide opacity-70 sm:hidden">{a.phase.replace("Phase ", "P")}</span>
                </button>
              );
            })}
          </div>
          <div className="mt-6 flex justify-center">
            <p className="rounded-full bg-gradient-to-r from-signal-400 via-sun-400 to-coral-400 p-px">
              <span className="block rounded-full bg-[#0b0d14] px-4 py-1.5 text-[12.5px] text-ink-200">
                Tap a key — or press <Kbd>A</Kbd> <Kbd>Y</Kbd> <Kbd>U</Kbd> <Kbd>S</Kbd> <Kbd>H</Kbd> on your keyboard
              </span>
            </p>
          </div>
        </div>

        {/* detail */}
        <div
          key={agent.id}
          id="agent-panel"
          role="tabpanel"
          aria-labelledby={`agent-tab-${agent.id}`}
          className="mx-auto mt-10 grid max-w-5xl grid-cols-1 gap-6 rounded-2xl border border-white/10 bg-white/[0.04] p-6 backdrop-blur sm:p-8 md:grid-cols-[1.15fr_1fr] animate-fade-up"
        >
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-md border border-white/15 px-2 py-0.5 font-mono text-[11px] text-ink-200">
                0{index + 1} · {agent.phase}
              </span>
              <span className="rounded-md border border-dashed border-amber-400/60 px-2 py-0.5 font-mono text-[10.5px] font-semibold tracking-wide text-amber-300 uppercase">
                Not in Phase 1
              </span>
            </div>
            <h3 className="mt-4 text-2xl font-semibold tracking-tight">{agent.name}</h3>
            <p className="mt-2 text-[15px] leading-relaxed text-ink-300">{agent.description}</p>
            <p className="mt-6 inline-flex items-center gap-2 rounded-lg border border-signal-400/25 bg-signal-400/10 px-3 py-2 text-[13px] text-signal-200">
              <ShieldCheck className="size-4 shrink-0 text-signal-400" /> {agent.guardrail}
            </p>
          </div>
          <ul className="space-y-2.5 self-center">
            {agent.does.map((d, i) => (
              <li
                key={d}
                className="flex items-start gap-3 rounded-xl border border-white/10 bg-[#0b0d14]/60 px-3.5 py-3 text-[14px] text-ink-100 animate-fade-up"
                style={{ animationDelay: `${120 + i * 90}ms` }}
              >
                <span
                  className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full text-ink-950"
                  style={{ background: KEY_STYLE[agent.id].face }}
                >
                  <Check className="size-3" strokeWidth={3} />
                </span>
                {d}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}

function Kbd({ children }: { children: string }) {
  return (
    <kbd
      className={cn(
        "mx-0.5 inline-grid size-5 place-items-center rounded border border-white/20 bg-white/10 font-mono text-[10.5px] font-semibold text-white",
      )}
    >
      {children}
    </kbd>
  );
}
