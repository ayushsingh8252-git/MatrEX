import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

/**
 * The landing page's look, for every page: dotted paper with soft green,
 * sun and coral washes behind the content.
 */
export function PaperBackdrop({ fixed, className }: { fixed?: boolean; className?: string }) {
  return (
    <div className={cn("pointer-events-none inset-0 -z-10 overflow-hidden", fixed ? "fixed" : "absolute", className)} aria-hidden>
      <div className="absolute inset-0 bg-dots-lg opacity-50 [mask-image:radial-gradient(ellipse_80%_60%_at_50%_0%,black,transparent)]" />
      <div className="absolute top-[-220px] left-1/2 h-[520px] w-[1100px] -translate-x-1/2 rounded-full bg-[radial-gradient(closest-side,rgb(50_213_131/0.13),transparent)]" />
      <div className="absolute top-40 -left-40 h-96 w-96 rounded-full bg-[radial-gradient(closest-side,rgb(242_207_60/0.16),transparent)]" />
      <div className="absolute top-24 -right-40 h-96 w-96 rounded-full bg-[radial-gradient(closest-side,rgb(255_122_92/0.12),transparent)]" />
    </div>
  );
}

/** Spaced coral mono eyebrow, as above the landing headline. */
export function Kicker({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <p className={cn("font-mono text-[10.5px] font-semibold tracking-[0.42em] text-coral-500 uppercase sm:text-[11px]", className)}>
      {children}
    </p>
  );
}

/** Serif display heading, as in the landing headlines. */
export function DisplayTitle({ children, className, as: Tag = "h1" }: { children: ReactNode; className?: string; as?: "h1" | "h2" | "p" }) {
  return (
    <Tag className={cn("font-serif text-[2.3rem] leading-[1.02] font-normal tracking-[-0.02em] text-balance text-ink-950 sm:text-[2.9rem]", className)}>
      {children}
    </Tag>
  );
}
