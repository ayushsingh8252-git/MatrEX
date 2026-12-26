import { Compass } from "lucide-react";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { ButtonLink } from "@/components/ui/Button";
import { DisplayTitle, Kicker, PaperBackdrop } from "@/components/ui/Paper";
import { Eyeball, Sparkle } from "@/components/landing/doodles";

export default function NotFound() {
  useDocumentTitle("Page not found");
  return (
    <main className="relative isolate grid min-h-dvh place-items-center overflow-hidden px-6">
      <PaperBackdrop />
      <Sparkle size={16} className="absolute top-[28%] left-[22%] hidden sm:block" />
      <Sparkle size={12} color="#f0563f" className="absolute right-[24%] bottom-[30%] hidden sm:block" />
      <div className="relative text-center">
        <div className="mx-auto flex w-fit -space-x-2 animate-float" style={{ ["--rot" as string]: "-6deg" }} aria-hidden>
          <Eyeball size={64} veins blinkDelay={0.8} />
          <Eyeball size={56} iris="#53b1fd" blinkDelay={0.95} className="mt-3" />
        </div>
        <Kicker className="mt-8">Error 404</Kicker>
        <DisplayTitle className="mx-auto mt-3 max-w-xl sm:text-[3.4rem]">
          This page isn't in the <span className="text-signal-600 italic">matrix.</span>
        </DisplayTitle>
        <p className="mt-4 text-ink-500">We looked everywhere. The link may be broken or the page may have moved.</p>
        <div className="mt-8 flex justify-center gap-2">
          <ButtonLink to="/">Go home</ButtonLink>
          <ButtonLink to="/jobs" variant="secondary" leftIcon={<Compass className="size-4" />}>
            Discover jobs
          </ButtonLink>
        </div>
      </div>
    </main>
  );
}
