import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { Sparkles } from "lucide-react";
import { markFeatureSeen, useFreshReleases } from "@/hooks/useFeatureSeen";
import { formatRelative } from "@/lib/date";
import { cn } from "@/lib/cn";

/**
 * "What's new": a quiet top-bar button listing recent features. Shows only
 * while at least one release is inside its badge window; a dot marks
 * features the candidate hasn't tried.
 */
export function WhatsNew() {
  const { fresh, unseen } = useFreshReleases();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (fresh.length === 0) return null;

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        className="relative rounded-xl p-2.5 text-ink-600 hover:bg-ink-100 hover:text-ink-950"
        aria-label={`What's new${unseen.length ? ` (${unseen.length} new)` : ""}`}
        aria-expanded={open}
      >
        <Sparkles className="size-[18px]" />
        {unseen.length > 0 && <span className="absolute top-2 right-2 size-2 rounded-full bg-signal-500 ring-2 ring-white" />}
      </button>
      {open && (
        <div className="absolute right-0 mt-2 w-[min(320px,calc(100vw-2rem))] overflow-hidden rounded-xl border border-ink-200 bg-white shadow-float animate-fade-up">
          <p className="border-b border-ink-100 px-4 py-3 text-sm font-semibold text-ink-950">What's new</p>
          <ul className="max-h-96 divide-y divide-ink-100 overflow-y-auto scrollbar-thin">
            {fresh.map((r) => {
              const isUnseen = unseen.some((u) => u.id === r.id);
              return (
                <li key={r.id}>
                  <Link
                    to={r.to}
                    onClick={() => {
                      setOpen(false);
                      markFeatureSeen(r.id);
                    }}
                    className={cn("block px-4 py-3 transition hover:bg-ink-50", isUnseen && "bg-signal-50/40")}
                  >
                    <span className="flex items-center justify-between gap-3">
                      <span className="text-[13px] font-medium text-ink-900">{r.title}</span>
                      <span className="shrink-0 text-[11px] text-ink-400">{formatRelative(r.date)}</span>
                    </span>
                    <span className="mt-0.5 block text-[12.5px] text-ink-500">{r.body}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
