import { ArrowRight } from "lucide-react";
import { ButtonLink } from "@/components/ui/Button";
import { Accent } from "@/components/ui/SectionHeading";
import { LogoMark } from "@/components/ui/Logo";

export function FinalCta() {
  return (
    <section className="px-5 py-20 sm:px-8 sm:py-24">
      <div className="relative mx-auto max-w-7xl overflow-hidden rounded-2xl bg-ink-950 px-6 py-16 text-center sm:px-12 sm:py-20">
        <div className="pointer-events-none absolute inset-0 bg-grid-dark mask-radial" />
        <div className="pointer-events-none absolute -bottom-40 left-1/2 h-80 w-[700px] -translate-x-1/2 rounded-full bg-[radial-gradient(closest-side,rgb(50_213_131/0.22),transparent)]" />
        <div className="relative flex flex-col items-center">
          <LogoMark dark className="size-10" />
          <h2 className="mt-6 max-w-3xl text-4xl font-semibold tracking-[-0.035em] text-balance text-white sm:text-6xl">
            Your next job. <Accent>Already in motion.</Accent>
          </h2>
          <p className="mt-5 max-w-xl text-[16px] leading-relaxed text-ink-300">
            Create your profile, upload your resume and let MATRIX surface the openings worth your time.
          </p>
          <div className="mt-9 flex flex-col gap-3 sm:flex-row">
            <ButtonLink to="/login?mode=signup" variant="signal" size="lg" rightIcon={<ArrowRight className="size-4" />}>
              Find My Next Job
            </ButtonLink>
            <ButtonLink to="/companies" size="lg" className="border border-white/15 bg-white/5 hover:bg-white/10">
              Browse companies
            </ButtonLink>
          </div>
        </div>
      </div>
    </section>
  );
}
