import { useEffect, useState } from "react";
import { Brain, Trash2 } from "lucide-react";
import { Card, CardHeader } from "@/components/ui/Card";
import { Switch } from "@/components/ui/Form";
import { Button } from "@/components/ui/Button";
import { Notice, Skeleton } from "@/components/ui/Feedback";
import { NewBadge } from "@/components/ui/NewBadge";
import { markFeatureSeen } from "@/hooks/useFeatureSeen";
import { api, ApiError, type MemoryFact, type MemoryState, type ProfileChange } from "@/services/api";
import { useAppState } from "@/store/AppState";
import { formatDate } from "@/lib/date";

/** Plain names for fact keys; anything else is shown with its key spelled out. */
const LABELS: Record<string, string> = {
  avoid_role: "Roles you pass on",
  prefer_role: "Roles you go for",
  prefers_mode: "Work mode you prefer",
  avoid_mode: "Work mode you pass on",
  avoid_company: "Companies you pass on",
  avoid_location: "Places you pass on",
  min_salary_lpa: "Lowest salary you consider (LPA)",
  avoid_seniority: "Seniority you pass on",
  target_role: "Target role",
  target_salary_lpa: "Target salary (LPA)",
  timeline: "When you want to move",
  open_to_relocate: "Open to relocating",
  notice_period: "Notice period",
};

const SOURCES: Record<string, string> = {
  profile: "from your profile",
  hide_reason: "from why you hid jobs",
  behaviour: "from jobs you saved, applied to or skipped",
  chat: "from the assistant",
  agent: "from the application agent",
};

const TIMELINE: Record<string, string> = { now: "Now", "3_months": "Within 3 months", "6_months": "Within 6 months", exploring: "Just exploring" };

function label(f: MemoryFact) {
  const q = (f.value as { question?: unknown } | null)?.question;
  if (typeof q === "string") return q;
  return LABELS[f.key] ?? f.key.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
}

function showFact(f: MemoryFact): string {
  const v = f.value as { answer?: unknown } | null;
  if (v && typeof v === "object" && "answer" in v) return show(v.answer);
  if (f.key === "timeline" && typeof f.value === "string") return TIMELINE[f.value] ?? f.value;
  return show(f.value);
}

function show(v: unknown): string {
  if (Array.isArray(v)) return v.map(show).join(", ");
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return typeof o.name === "string" ? o.name : Object.values(o).map(show).join(", ");
  }
  return String(v ?? "");
}

const GROUPS: { kind: MemoryFact["kind"]; title: string }[] = [
  { kind: "goal", title: "Your goals" },
  { kind: "stated", title: "You told MATRIX" },
  { kind: "learned", title: "Learned from your activity" },
];

/** Profile changes (kept two years), collapsed; clearable. */
function ProfileHistory() {
  const { notify } = useAppState();
  const [items, setItems] = useState<ProfileChange[]>();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    api
      .profileHistory()
      .then(setItems)
      .catch(() => setItems([]));
  }, []);
  if (!items || items.length === 0) return null;
  const clear = async () => {
    await api.clearProfileHistory();
    setItems([]);
    notify({ tone: "success", title: "Profile history cleared" });
  };
  return (
    <div>
      <div className="flex items-center justify-between">
        <p className="font-mono text-[10.5px] font-semibold tracking-wider text-ink-500 uppercase">Profile changes</p>
        <button onClick={() => setOpen((o) => !o)} className="text-[12px] font-medium text-ink-500 underline hover:text-ink-900">
          {open ? "Hide" : `Show ${items.length}`}
        </button>
      </div>
      {open && (
        <>
          <ul className="mt-1 divide-y divide-ink-100 text-[12.5px]">
            {items.map((h) => (
              <li key={h.at} className="py-2">
                <span className="text-[11.5px] text-ink-400">{formatDate(h.at)}</span>
                {h.changes.map((c) => (
                  <p key={c.field} className="text-ink-700">
                    <span className="text-ink-900">{c.field}:</span>{" "}
                    {c.added || c.removed
                      ? [c.added?.length ? `added ${c.added.join(", ")}` : "", c.removed?.length ? `removed ${c.removed.join(", ")}` : ""].filter(Boolean).join("; ")
                      : `${c.before} → ${c.after}`}
                  </p>
                ))}
              </li>
            ))}
          </ul>
          <p className="mt-1 text-[11.5px] text-ink-400">
            Kept for two years.{" "}
            <button onClick={clear} className="font-medium underline hover:text-red-600">
              Clear history
            </button>
          </p>
        </>
      )}
    </div>
  );
}

/** Everything MATRIX keeps about the candidate, each item deletable. */
export function MemoryCard() {
  const { settings, updateSettings, notify } = useAppState();
  const [mem, setMem] = useState<MemoryState>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState<string>();

  useEffect(() => {
    api
      .getMemory()
      .then(setMem)
      .catch((e) => setError(e instanceof ApiError ? e.message : "Could not load what MATRIX remembers."));
  }, [settings.learnFromActivity]);

  const run = async (key: string, fn: () => Promise<MemoryState>, done: string) => {
    setBusy(key);
    markFeatureSeen("memory");
    try {
      setMem(await fn());
      notify({ tone: "success", title: done });
    } catch (e) {
      notify({ tone: "warning", title: e instanceof ApiError ? e.message : "Could not delete that." });
    } finally {
      setBusy(undefined);
    }
  };

  const facts = mem?.facts ?? [];
  const learned = facts.filter((f) => f.kind === "learned").length;

  return (
    <Card id="memory" className="scroll-mt-24">
      <CardHeader
        title={
          <span className="inline-flex items-center gap-2">
            What MATRIX remembers <NewBadge feature="memory" />
          </span>
        }
        description="What MATRIX keeps about you to improve matches and drafts. Delete any of it at any time; it's all in your data download."
        action={<Brain className="size-4 text-ink-400" />}
      />
      <div className="space-y-4 px-5 pt-3 pb-5">
        <div className="flex flex-col gap-3 rounded-xl border border-ink-100 bg-ink-50/60 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-[14px] font-medium text-ink-900">Learn from what I do</p>
            <p className="text-[12.5px] text-ink-500">
              Jobs you save, apply to, hide (and why) or keep skipping shape your matches. Stays in MATRIX; off until you
              turn it on. Turning it off stops learning; delete what was learned below.
            </p>
          </div>
          <Switch
            label="Learn from what I do"
            checked={settings.learnFromActivity}
            onChange={(v) => {
              markFeatureSeen("memory");
              updateSettings({ learnFromActivity: v });
            }}
          />
        </div>

        {!mem && !error && <Skeleton className="h-16 w-full" />}
        {error && <Notice tone="ink">{error}</Notice>}
        {mem && facts.length === 0 && (
          <p className="text-[13px] text-ink-500">
            Nothing yet.{" "}
            {settings.learnFromActivity
              ? "MATRIX will learn from jobs you save, hide and apply to."
              : "Turn on learning above, or add goals on your Resume page."}
          </p>
        )}

        {GROUPS.map(({ kind, title }) => {
          const items = facts.filter((f) => f.kind === kind);
          if (items.length === 0) return null;
          return (
            <div key={kind}>
              <p className="mb-1 font-mono text-[10.5px] font-semibold tracking-wider text-ink-500 uppercase">{title}</p>
              <ul className="divide-y divide-ink-100 text-[13px]">
                {items.map((f) => (
                  <li key={f.id} className="flex items-start justify-between gap-4 py-2">
                    <span className="min-w-0">
                      <span className="text-ink-900">{label(f)}:</span> <span className="text-ink-700">{showFact(f)}</span>
                      <span className="block text-[11.5px] text-ink-400">
                        {SOURCES[f.source] ?? f.source} · since {formatDate(f.validFrom)}
                      </span>
                    </span>
                    <button
                      onClick={() => run(f.id, () => api.forgetMemory(f.id), "Forgotten")}
                      disabled={busy === f.id}
                      className="shrink-0 rounded-md p-1.5 text-ink-400 transition hover:bg-red-50 hover:text-red-600 disabled:opacity-50"
                      aria-label={`Forget ${label(f)}`}
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}

        <ProfileHistory />

        {learned > 0 && (
          <Button
            variant="secondary"
            size="sm"
            disabled={busy === "learned"}
            onClick={() => run("learned", () => api.forgetMemoryKind("learned"), "MATRIX forgot what it learned")}
          >
            Forget everything learned
          </Button>
        )}
      </div>
    </Card>
  );
}
