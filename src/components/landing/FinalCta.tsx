import { ArrowRight } from "lucide-react";
import { Link } from "react-router";
import { LogoMark } from "@/components/ui/Logo";
import { Bolt, Eyeball, FallingSeeker, RisingEyes, ScatterText, Sparkle, Ufo, useInView } from "./doodles";

export function FinalCta() {
  const [ref, inView] = useInView<HTMLDivElement>();
  return (
    <section className="px-3 py-20 sm:px-8 sm:py-24">
      <div
        ref={ref}
        className="relative mx-auto max-w-7xl overflow-hidden rounded-[28px] bg-[#0b0d14] px-6 py-20 text-center sm:px-12 sm:py-24"
      >
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(55%_60%_at_20%_0%,rgb(36_52_110/0.6),transparent),radial-gradient(45%_55%_at_85%_100%,rgb(110_60_30/0.5),transparent)]" />
        <div className="pointer-events-none absolute inset-0 bg-grain opacity-[0.1] mix-blend-overlay" />
        <div className="pointer-events-none absolute inset-0 bg-grid-dark mask-radial opacity-60" />
        <RisingEyes count={8} className="opacity-60" />

        {/* doodles */}
        <div className="pointer-events-none absolute top-8 left-[6%] hidden md:block" aria-hidden>
          <div className="animate-float-slow" style={{ ["--rot" as string]: "8deg" }}>
            <Ufo size={118} />
          </div>
        </div>
        <div className="pointer-events-none absolute right-[5%] bottom-6 hidden md:block" aria-hidden>
          <FallingSeeker size={112} />
        </div>
        <div className="pointer-events-none absolute top-10 right-[10%] hidden items-center gap-1 lg:flex" aria-hidden>
          <Eyeball size={44} veins blinkDelay={0.8} />
          <Eyeball size={36} iris="#53b1fd" blinkDelay={0.95} className="-mt-4" />
        </div>
        <Bolt size={44} rotate={-18} className="absolute bottom-10 left-[9%] hidden lg:block" />
        <Sparkle size={16} color="#fbe27a" className="absolute top-1/3 left-[22%]" />
        <Sparkle size={12} color="#ff7a5c" className="absolute right-[24%] bottom-1/4" style={{ animationDelay: "0.8s" }} />

        <div className="relative flex flex-col items-center">
          <LogoMark dark className="size-10" />
          <h2 className="mt-6 font-serif text-[2.6rem] leading-none tracking-[-0.02em] text-white sm:text-6xl md:text-7xl">
            Your next job.
          </h2>
          <ScatterText
            text="ALREADY IN MOTION."
            play={inView}
            step={45}
            spread={0.6}
            className="mt-3 block font-display text-[2.3rem] leading-none font-extrabold tracking-[-0.03em] text-sun-400 [text-shadow:4px_4px_0_rgb(110_60_30/0.9)] sm:text-6xl md:text-7xl"
          />
          <p className="mt-7 max-w-xl text-[16px] leading-relaxed text-ink-300">
            Create your profile, upload your resume and let MATRIX surface the openings worth your time.
          </p>
          <div className="mt-9 flex w-full flex-col gap-3 sm:w-auto sm:flex-row">
            <Link
              to="/login?mode=signup"
              className="group inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-coral-600 px-6 text-[15px] font-medium text-white shadow-[0_0_0_1px_rgb(255_255_255/0.15),0_10px_24px_-8px_rgb(240_86_63/0.8),inset_0_1px_0_rgb(255_255_255/0.3)] transition hover:-translate-y-0.5"
            >
              Find My Next Job
              <ArrowRight className="size-4 transition group-hover:translate-x-0.5" />
            </Link>
            <Link
              to="/companies"
              className="inline-flex h-12 items-center justify-center rounded-xl border border-white/15 bg-white/5 px-6 text-[15px] font-medium text-white transition hover:-translate-y-0.5 hover:bg-white/10"
            >
              Browse companies
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
