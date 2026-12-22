import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

export type BadgeTone = "neutral" | "signal" | "amber" | "sky" | "red" | "ink" | "outline";

const tones: Record<BadgeTone, string> = {
  neutral: "bg-ink-100 text-ink-700",
  signal: "bg-signal-50 text-signal-700 ring-1 ring-inset ring-signal-200",
  amber: "bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-200",
  sky: "bg-sky-50 text-sky-700 ring-1 ring-inset ring-sky-200",
  red: "bg-red-50 text-red-700 ring-1 ring-inset ring-red-200",
  ink: "bg-ink-950 text-white",
  outline: "bg-white text-ink-600 ring-1 ring-inset ring-ink-200",
};

const dots: Record<BadgeTone, string> = {
  neutral: "bg-ink-400",
  signal: "bg-signal-500",
  amber: "bg-amber-500",
  sky: "bg-sky-500",
  red: "bg-red-500",
  ink: "bg-signal-400",
  outline: "bg-ink-400",
};

export function Badge({
  tone = "neutral",
  dot,
  className,
  children,
  title,
}: {
  tone?: BadgeTone;
  dot?: boolean;
  className?: string;
  children: ReactNode;
  title?: string;
}) {
  return (
    <span
      title={title}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[11.5px] font-medium leading-5 whitespace-nowrap",
        tones[tone],
        className,
      )}
    >
      {dot && <span className={cn("size-1.5 rounded-full", dots[tone])} />}
      {children}
    </span>
  );
}

/** Explicit label for simulated records — required on every demo job/application. */
export function DemoBadge({ className }: { className?: string }) {
  return (
    <span
      title="Simulated record for the demo — not a verified live vacancy."
      className={cn(
        "inline-flex items-center rounded border border-dashed border-amber-400 bg-amber-50 px-1.5 py-px font-mono text-[10px] font-semibold tracking-wider text-amber-700 uppercase",
        className,
      )}
    >
      Demo data
    </span>
  );
}

/** Where a job listing comes from: "Demo data", "Official source" or "Added by you". */
export function SourceBadge({ verification, className }: { verification: "demo" | "live" | "external"; className?: string }) {
  if (verification === "demo") return <DemoBadge className={className} />;
  if (verification === "external")
    return (
      <span
        title="You added this job by pasting its link (Apply Anywhere). Only you see it."
        className={cn(
          "inline-flex items-center gap-1 rounded border border-sky-300 bg-sky-50 px-1.5 py-px font-mono text-[10px] font-semibold tracking-wider text-sky-700 uppercase",
          className,
        )}
      >
        <span className="size-1.5 rounded-full bg-sky-500" />
        Added by you
      </span>
    );
  return (
    <span
      title="Read from the company's official careers source"
      className={cn(
        "inline-flex items-center gap-1 rounded border border-signal-300 bg-signal-50 px-1.5 py-px font-mono text-[10px] font-semibold tracking-wider text-signal-700 uppercase",
        className,
      )}
    >
      <span className="size-1.5 rounded-full bg-signal-500" />
      Official source
    </span>
  );
}
