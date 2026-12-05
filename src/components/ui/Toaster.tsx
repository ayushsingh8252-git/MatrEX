import { CheckCircle2, Info, TriangleAlert, X } from "lucide-react";
import { useAppState } from "@/store/AppState";
import { cn } from "@/lib/cn";

export function Toaster() {
  const { toasts, dismissToast } = useAppState();
  return (
    <div className="pointer-events-none fixed right-4 bottom-4 z-[60] flex w-[min(380px,calc(100vw-2rem))] flex-col gap-2" aria-live="polite">
      {toasts.map((t) => (
        <div
          key={t.id}
          className="pointer-events-auto flex items-start gap-3 rounded-xl border border-ink-800 bg-ink-950 px-4 py-3 text-white shadow-float animate-fade-up"
        >
          <span className="mt-0.5">
            {t.tone === "success" ? (
              <CheckCircle2 className="size-4 text-signal-400" />
            ) : t.tone === "warning" ? (
              <TriangleAlert className="size-4 text-amber-400" />
            ) : (
              <Info className="size-4 text-ink-300" />
            )}
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium">{t.title}</p>
            {t.description && <p className={cn("mt-0.5 text-[13px] text-ink-300")}>{t.description}</p>}
          </div>
          <button onClick={() => dismissToast(t.id)} className="text-ink-400 hover:text-white" aria-label="Dismiss">
            <X className="size-4" />
          </button>
        </div>
      ))}
    </div>
  );
}
