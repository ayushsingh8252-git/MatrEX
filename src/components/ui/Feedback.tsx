import type { ReactNode } from "react";
import { AlertTriangle, RotateCw } from "lucide-react";
import { cn } from "@/lib/cn";
import { Button } from "./Button";

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn("skeleton rounded-md", className)} />;
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: {
  icon?: ReactNode;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center rounded-xl border border-dashed border-ink-200 bg-white/60 px-6 py-12 text-center",
        className,
      )}
    >
      {icon && (
        <div className="mb-4 grid size-11 place-items-center rounded-xl border border-ink-200 bg-white text-ink-500 shadow-card">
          {icon}
        </div>
      )}
      <h3 className="text-[15px] font-semibold text-ink-950">{title}</h3>
      {description && <p className="mt-1 max-w-sm text-sm text-ink-500">{description}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: Error; onRetry?: () => void }) {
  return (
    <EmptyState
      icon={<AlertTriangle className="size-5 text-amber-600" />}
      title="Something went wrong"
      description={error.message}
      action={
        onRetry && (
          <Button variant="secondary" size="sm" onClick={onRetry} leftIcon={<RotateCw className="size-3.5" />}>
            Try again
          </Button>
        )
      }
    />
  );
}

export function ProgressBar({ value, className, tone = "signal" }: { value: number; className?: string; tone?: "signal" | "ink" }) {
  return (
    <div className={cn("h-1.5 w-full overflow-hidden rounded-full bg-ink-100", className)}>
      <div
        className={cn("h-full rounded-full transition-[width] duration-700", tone === "signal" ? "bg-signal-500" : "bg-ink-900")}
        style={{ width: `${Math.max(0, Math.min(100, value))}%` }}
      />
    </div>
  );
}

/** Inline banner used to be explicit about demo / Phase 1 limits. */
export function Notice({
  children,
  tone = "amber",
  icon,
  className,
}: {
  children: ReactNode;
  tone?: "amber" | "ink" | "signal";
  icon?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-[13px] leading-relaxed",
        tone === "amber" && "border-amber-200 bg-amber-50/70 text-amber-900",
        tone === "ink" && "border-ink-200 bg-ink-50 text-ink-700",
        tone === "signal" && "border-signal-200 bg-signal-50 text-signal-800",
        className,
      )}
    >
      {icon && <span className="mt-0.5 shrink-0">{icon}</span>}
      <div className="min-w-0">{children}</div>
    </div>
  );
}
