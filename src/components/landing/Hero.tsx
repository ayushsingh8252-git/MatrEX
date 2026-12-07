import { ArrowRight, Play, ShieldCheck } from "lucide-react";
import { Link } from "react-router";
import { HeroVisual } from "./HeroVisual";
import { RotatingRole } from "./RotatingRole";
import {
  Bolt,
  CurlyArrow,
  Eyeball,
  FallingSeeker,
  PaperPlane,
  ScatterText,
  Sparkle,
  SpinBadge,
  Ufo,
  usePrefersReducedMotion,
  useScrollProgress,
} from "./doodles";
import { LogoMark } from "@/components/ui/Logo";
import type { Catalog } from "@/hooks/useCatalog";
import { formatCount, usePublicStats } from "@/hooks/usePublicStats";

export function Hero({ catalog }: { catalog?: Catalog }) {
  const stats = usePublicStats();
  const verified = stats?.verifiedCareerPages ?? catalog?.companies.filter((c) => c.careerPageStatus === "verified").length;
  const reduced = usePrefersReducedMotion();
  // 0 → 1 as the product stage scrolls up: drives the "lay flat" tilt.
  const stage = useScrollProgress<HTMLDivElement>("--p", 1.05, 0.35, reduced);

  return (
    <section className="relative overflow-hidden pb-16">
      {/* backdrop: dotted paper, soft colour washes */}
      <div className="pointer-events-none absolute inset-0 bg-dots-lg opacity-70 [mask-image:radial-gradient(ellipse_70%_55%_at_50%_30%,black,transparent)]" />
      <div className="pointer-events-none absolute top-[-180px] left-1/2 h-[520px] w-[1000px] -translate-x-1/2 rounded-full bg-[radial-gradient(closest-side,rgb(50_213_131/0.16),transparent)]" />
      <div className="pointer-events-none absolute top-40 -left-40 h-80 w-80 rounded-full bg-[radial-gradient(closest-side,rgb(242_207_60/0.22),transparent)]" />
      <div className="pointer-events-none absolute top-24 -right-40 h-80 w-80 rounded-full bg-[radial-gradient(closest-side,rgb(255_122_92/0.16),transparent)]" />

      {/* ---------- doodle layer (decorative) ---------- */}
      <div className="pointer-events-none absolute inset-x-0 top-0 mx-auto h-[640px] max-w-7xl" aria-hidden>
        {/* top-left: a pair of curious eyes */}
        <div className="absolute top-16 left-[5%] hidden animate-float lg:block" style={{ ["--rot" as string]: "-8deg" }}>
          <div className="flex -space-x-2 animate-hero-in [animation-delay:700ms]">
            <Eyeball size={58} veins blinkDelay={1.2} />
            <Eyeball size={50} iris="#53b1fd" blinkDelay={1.35} className="mt-3" />
          </div>
        </div>
        {/* left: job seeker in free fall */}
        <div className="absolute top-[300px] left-[2%] hidden xl:block">
          <div className="animate-hero-in [animation-delay:900ms]">
            <FallingSeeker size={118} />
          </div>
        </div>
        {/* top-right: bolt + sparkles */}
        <div className="absolute top-14 right-[9%] hidden lg:block">
          <div className="animate-hero-in [animation-delay:800ms]">
            <Bolt size={62} rotate={12} />
          </div>
        </div>
        <Sparkle size={18} className="absolute top-44 right-[22%] hidden md:block" style={{ animationDelay: "0.4s" }} />
        <Sparkle size={12} color="#f0563f" className="absolute top-28 left-[24%] hidden md:block" style={{ animationDelay: "1.1s" }} />
        <Sparkle size={14} color="#12b76a" className="absolute top-[380px] right-[16%] hidden md:block" style={{ animationDelay: "0.8s" }} />
        {/* right: paper plane looping out of the headline */}
        <div className="absolute top-[250px] right-[1%] hidden xl:block">
          <div className="animate-hero-in [animation-delay:1100ms]">
            <PaperPlane size={210} />
          </div>
        </div>
        {/* mobile: one small eye so the page still has character */}
        <div className="absolute top-6 right-5 animate-float lg:hidden" style={{ ["--rot" as string]: "10deg" }}>
          <Eyeball size={38} blinkDelay={2} />
        </div>
      </div>

      <div className="relative mx-auto max-w-7xl px-5 pt-12 sm:px-8 sm:pt-16">
        <div className="mx-auto flex max-w-5xl flex-col items-center text-center">
          <p className="font-mono text-[10.5px] font-semibold tracking-[0.55em] text-coral-500 uppercase animate-hero-in sm:text-[11.5px] sm:tracking-[0.7em]">
            Beyond the job boards
          </p>

          <h1 className="mt-6 font-serif text-[2.9rem] leading-[1.02] font-normal tracking-[-0.02em] text-ink-950 sm:text-7xl md:text-[5.4rem] lg:text-[6rem]">
            <ScatterText text="Stop searching." delay={150} step={42} className="block" />
            <span className="mt-1 block animate-hero-in [animation-delay:650ms] sm:mt-0">
              <span className="sr-only">Get hired as a developer, designer, tester, analyst or engineer.</span>
              <span aria-hidden>
                Get hired as a{" "}
                <span className="block lg:inline-block">
                  <RotatingRole />
                </span>
              </span>
            </span>
          </h1>

          <p className="mt-7 max-w-2xl text-[16.5px] leading-relaxed text-pretty text-ink-500 animate-hero-in [animation-delay:850ms] sm:text-lg">
            MATRIX discovers fresh openings straight from company career pages, scores each one against your profile,
            and keeps every application moving — with you approving every step.
          </p>

          <div className="relative mt-9 flex w-full flex-col items-center justify-center gap-3 animate-hero-in [animation-delay:1000ms] sm:w-auto sm:flex-row">
            <Link
              to="/login?mode=signup"
              className="group inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-ink-950 px-6 text-[15px] font-medium text-white shadow-[0_0_0_1px_#0a0d12,0_10px_24px_-8px_rgb(10_13_18/0.7),inset_0_1px_0_rgb(255_255_255/0.18)] transition hover:-translate-y-0.5 hover:bg-ink-800 sm:w-auto"
            >
              Find My Next Job
              <ArrowRight className="size-4 transition group-hover:translate-x-0.5" />
            </Link>
            <Link
              to="/#how-it-works"
              className="group inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl border border-ink-200 bg-white px-6 text-[15px] font-medium text-ink-900 shadow-card transition hover:-translate-y-0.5 hover:border-ink-300 sm:w-auto"
            >
              <span className="grid size-5 place-items-center rounded-full bg-ink-950 text-white transition group-hover:bg-signal-500 group-hover:text-ink-950">
                <Play className="size-2.5 fill-current" />
              </span>
              Take the tour
            </Link>

            {/* margin annotation */}
            <div className="pointer-events-none absolute top-1/2 -right-52 hidden -translate-y-1/2 items-start gap-1 lg:flex" aria-hidden>
              <CurlyArrow className="mt-1 h-12 w-14 -scale-x-100" delay={1500} />
              <span className="font-serif text-[22px] leading-tight text-ink-600 italic">
                start
                <br />
                here
              </span>
            </div>
          </div>

          {stats && stats.candidates > 0 && (
            <p className="mt-7 inline-flex items-center gap-2.5 rounded-full border border-ink-200 bg-white/80 py-1.5 pr-4 pl-1.5 text-[13px] text-ink-700 shadow-card backdrop-blur animate-hero-in [animation-delay:1100ms]">
              <span className="flex -space-x-1.5" aria-hidden>
                {["#32d583", "#f2cf3c", "#ff7a5c", "#84caff"].map((c) => (
                  <span key={c} className="size-6 rounded-full border-2 border-white" style={{ background: c }} />
                ))}
              </span>
              <span>
                <b className="font-semibold text-ink-950">{formatCount(stats.candidates)}</b>{" "}
                {stats.candidates === 1 ? "job seeker has" : "job seekers have"} joined
                {stats.joinedThisWeek > 0 && <span className="hidden text-ink-500 sm:inline"> · {formatCount(stats.joinedThisWeek)} this week</span>}
              </span>
            </p>
          )}

          <p className="mt-6 text-[12.5px] text-ink-500 animate-hero-in [animation-delay:1150ms]">
            <ShieldCheck className="mr-1.5 -mt-0.5 inline size-3.5 text-signal-600" />
            {verified ? `${verified} official Gujarat career pages indexed.` : "Official career pages, indexed."} Nothing is sent
            without your approval.
          </p>
        </div>

        {/* ---------- product stage: stacked cards that lay flat on scroll ---------- */}
        <div className="relative mt-16 animate-hero-in [animation-delay:1200ms] sm:mt-20 [perspective:1800px]">
          {/* UFO beaming a fresh role into the console */}
          <div className="pointer-events-none absolute -top-40 right-[2%] z-30 hidden lg:block" aria-hidden>
            <div className="animate-float-slow">
              <Ufo size={132} />
            </div>
          </div>
          <div className="pointer-events-none absolute -bottom-10 -left-6 z-30 hidden md:block" aria-hidden>
            <SpinBadge size={118} center={<LogoMark className="size-8" />} />
          </div>

          <div
            ref={stage}
            className="relative origin-top will-change-transform"
            style={{
              transform:
                "rotateX(calc((1 - var(--p, 1)) * 24deg)) scale(calc(0.92 + var(--p, 1) * 0.08)) translateY(calc((1 - var(--p, 1)) * 24px))",
            }}
          >
            {/* glow */}
            <div className="pointer-events-none absolute -inset-6 -z-10 rounded-[32px] bg-flow opacity-25 blur-3xl" />
            {/* stacked back cards */}
            <StackCard className="-top-10 inset-x-[8%] opacity-60" />
            <StackCard className="-top-5 inset-x-[4%] opacity-90" />
            <HeroVisual catalog={catalog} />
          </div>
        </div>
      </div>
    </section>
  );
}

function StackCard({ className }: { className: string }) {
  return (
    <div className={`absolute h-24 rounded-2xl border border-ink-200 bg-white shadow-lift ${className}`} aria-hidden>
    </div>
  );
}
