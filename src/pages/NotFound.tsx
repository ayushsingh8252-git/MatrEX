import { Compass } from "lucide-react";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { ButtonLink } from "@/components/ui/Button";
import { LogoMark } from "@/components/ui/Logo";

export default function NotFound() {
  useDocumentTitle("Page not found");
  return (
    <div className="relative grid min-h-dvh place-items-center overflow-hidden px-6">
      <div className="pointer-events-none absolute inset-0 bg-grid mask-radial" />
      <div className="relative text-center">
        <LogoMark className="mx-auto size-10" />
        <p className="mt-6 font-mono text-[12px] tracking-[0.2em] text-ink-400 uppercase">Error 404</p>
        <h1 className="mt-2 text-4xl font-semibold tracking-[-0.03em] text-ink-950">This page isn't in the matrix.</h1>
        <p className="mt-3 text-ink-500">The link may be broken or the page may have moved.</p>
        <div className="mt-8 flex justify-center gap-2">
          <ButtonLink to="/">Go home</ButtonLink>
          <ButtonLink to="/jobs" variant="secondary" leftIcon={<Compass className="size-4" />}>
            Discover jobs
          </ButtonLink>
        </div>
      </div>
    </div>
  );
}
