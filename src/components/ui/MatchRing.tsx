import { cn } from "@/lib/cn";
import { matchTone } from "@/lib/matching";

const toneColor = { high: "var(--color-signal-500)", mid: "#f59e0b", low: "var(--color-ink-400)" };

/** Circular match-percentage indicator. */
export function MatchRing({ score, size = 44, className, label = "match" }: { score: number; size?: number; className?: string; label?: string }) {
  const stroke = size > 50 ? 5 : 3.5;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const tone = matchTone(score);
  return (
    <div className={cn("relative shrink-0", className)} style={{ width: size, height: size }} title={`${score}% ${label}`}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--color-ink-100)" strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={toneColor[tone]}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - score / 100)}
          className="transition-[stroke-dashoffset] duration-700"
        />
      </svg>
      <span
        className={cn(
          "absolute inset-0 grid place-items-center font-semibold tabular-nums text-ink-950",
          size > 50 ? "text-base" : "text-[11px]",
        )}
      >
        {score}
        <span className="sr-only">% {label}</span>
      </span>
    </div>
  );
}

export function MatchPill({ score }: { score: number }) {
  const tone = matchTone(score);
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] font-semibold tabular-nums",
        tone === "high" && "bg-signal-50 text-signal-700",
        tone === "mid" && "bg-amber-50 text-amber-700",
        tone === "low" && "bg-ink-100 text-ink-600",
      )}
    >
      {score}% match
    </span>
  );
}
