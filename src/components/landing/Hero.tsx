import { ArrowRight, ShieldCheck } from "lucide-react";
import { ButtonLink } from "@/components/ui/Button";
import { Accent } from "@/components/ui/SectionHeading";
import { HeroVisual } from "./HeroVisual";
import type { Catalog } from "@/hooks/useCatalog";

export function Hero({ catalog }: { catalog?: Catalog }) {
  const verified = catalog?.companies.filter((c) => c.careerPageStatus === "verified").length;
  return (
    <section className="relative overflow-hidden">
      {/* background: fine grid fading out + soft signal glow */}
      <div className="pointer-events-none absolute inset-0 -top-16 bg-grid mask-radial opacity-80" />
      <div className="pointer-events-none absolute top-[-200px] left-1/2 h-[520px] w-[900px] -translate-x-1/2 rounded-full bg-[radial-gradient(closest-side,rgb(50_213_131/0.16),transparent)]" />

      <div className="relative mx-auto max-w-7xl px-5 pt-14 sm:px-8 sm:pt-20">
        <div className="mx-auto flex max-w-4xl flex-col items-center text-center">
          <a
            href="#how-it-works"
            className="group inline-flex items-center gap-2 rounded-full border border-ink-200 bg-white/80 py-1 pr-3 pl-1 text-[12.5px] text-ink-600 shadow-card backdrop-blur transition hover:border-ink-300 animate-fade-up"
          >
            <span className="inline-flex items-center gap-1.5 rounded-full bg-ink-950 px-2 py-0.5 font-mono text-[10.5px] font-medium tracking-wide text-white uppercase">
              <span className="size-1.5 rounded-full bg-signal-400 animate-pulse-dot" />
              Vadodara
            </span>
            <span>
              {verified ? `${verified} official career pages indexed` : "Official career pages, indexed"}
            </span>
            <ArrowRight className="size-3.5 transition group-hover:translate-x-0.5" />
          </a>

          <h1 className="mt-7 text-[2.7rem] leading-[0.98] font-semibold tracking-[-0.045em] text-balance text-ink-950 sm:text-6xl md:text-[5.2rem] animate-fade-up [animation-delay:60ms]">
            Stop Searching.
            <br />
            Start <Accent>Getting Hired.</Accent>
          </h1>

          <p className="mt-6 max-w-2xl text-[17px] leading-relaxed text-pretty text-ink-500 sm:text-lg animate-fade-up [animation-delay:120ms]">
            MATRIX discovers fresh opportunities directly from company career pages and helps you find the jobs that
            match your skills.
          </p>

          <div className="mt-9 flex w-full flex-col items-center justify-center gap-3 sm:w-auto sm:flex-row animate-fade-up [animation-delay:180ms]">
            <ButtonLink to="/login?mode=signup" size="lg" className="w-full sm:w-auto" rightIcon={<ArrowRight className="size-4" />}>
              Find My Next Job
            </ButtonLink>
            <ButtonLink to="/jobs" size="lg" variant="secondary" className="w-full sm:w-auto">
              Explore Opportunities
            </ButtonLink>
          </div>

          <p className="mt-5 text-[12.5px] text-ink-500 animate-fade-up [animation-delay:240ms]">
            <ShieldCheck className="mr-1.5 -mt-0.5 inline size-3.5 text-signal-600" />
            Every company links to its official source. Nothing is sent without your approval.
          </p>
        </div>

        <div className="relative mt-14 sm:mt-16 animate-fade-up [animation-delay:300ms]">
          <HeroVisual catalog={catalog} />
        </div>
      </div>
    </section>
  );
}
