import { useIsNew } from "@/hooks/useFeatureSeen";
import { cn } from "@/lib/cn";

/**
 * A small "New" label next to a feature, shown until the candidate uses it
 * (call `markFeatureSeen(feature)` on first use) or its release window ends.
 * Renders nothing otherwise, so it can sit anywhere.
 */
export function NewBadge({ feature, className }: { feature: string; className?: string }) {
  const isNew = useIsNew(feature);
  if (!isNew) return null;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full bg-signal-50 px-1.5 py-px font-mono text-[9.5px] font-semibold tracking-wider text-signal-700 uppercase ring-1 ring-inset ring-signal-200",
        className,
      )}
    >
      <span className="size-1.5 animate-pulse rounded-full bg-signal-500" aria-hidden />
      New
    </span>
  );
}
