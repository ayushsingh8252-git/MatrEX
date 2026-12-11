import { useState } from "react";
import { Check, Wand2, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { NewBadge } from "@/components/ui/NewBadge";
import { markFeatureSeen } from "@/hooks/useFeatureSeen";
import { api, ApiError, type ResumeProposal, type TailoredResume } from "@/services/api";
import { useAppState } from "@/store/AppState";

const IDEAS = ["Focus on backend work", "Make it shorter", "Put my most recent project first", "Use the job's wording"];

/**
 * "Change it": the candidate types what to change; the AI may only reword,
 * leave out or reorder their own lines. Each change is checked and shown
 * before/after; nothing changes until they press Keep.
 */
export function ResumeChangeBox({ applicationId, tailored, onChange }: { applicationId: string; tailored: TailoredResume; onChange: (t: TailoredResume) => void }) {
  const { settings, notify } = useAppState();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const proposal: ResumeProposal | null = tailored.proposal ?? null;

  if (!settings.aiDrafts) {
    return <p className="text-[11.5px] text-ink-400">Turn on AI help in Settings to change this resume by typing what you want.</p>;
  }

  const fail = (e: unknown) => notify({ tone: "warning", title: "Couldn't change the resume", description: e instanceof ApiError ? e.message : undefined });

  const propose = async () => {
    markFeatureSeen("resume-change");
    setBusy(true);
    try {
      const p = await api.proposeResumeChange(applicationId, text);
      onChange({ ...tailored, proposal: p });
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const decide = async (keep: boolean) => {
    setBusy(true);
    try {
      onChange(keep ? await api.keepResumeChange(applicationId) : await api.discardResumeChange(applicationId));
      if (keep) {
        notify({ tone: "success", title: "Change kept", description: "Your tailored resume and its Word file are updated." });
        setText("");
      }
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-2 rounded-lg border border-dashed border-ink-200 p-2.5">
      <p className="flex items-center gap-1.5 text-[12px] font-semibold text-ink-900">
        <Wand2 className="size-3.5 text-ink-500" /> Change it <NewBadge feature="resume-change" />
      </p>
      {!proposal ? (
        <>
          <div className="mt-1.5 flex gap-2">
            <input
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && text.trim() && !busy && void propose()}
              maxLength={300}
              placeholder="e.g. focus on backend work and make it shorter"
              aria-label="What to change"
              className="min-w-0 flex-1 rounded-lg border border-ink-200 px-2.5 py-1.5 text-[12.5px] text-ink-800 focus:border-ink-400 focus:outline-none"
            />
            <Button size="sm" variant="secondary" disabled={busy || !text.trim()} onClick={propose}>
              {busy ? "Working…" : "Preview"}
            </Button>
          </div>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {IDEAS.map((i) => (
              <button key={i} onClick={() => setText(i)} className="rounded-full border border-ink-200 px-2 py-0.5 text-[11px] text-ink-500 hover:border-ink-400 hover:text-ink-900">
                {i}
              </button>
            ))}
          </div>
          <p className="mt-1.5 text-[11px] text-ink-400">The AI can only reword, remove or reorder your own lines. It never adds skills, numbers or jobs.</p>
        </>
      ) : (
        <div className="mt-1.5 space-y-1.5 text-[12px]">
          <p className="text-ink-500">
            For “{proposal.instruction}”{proposal.note ? `: ${proposal.note}` : ""}
          </p>
          {proposal.changes.length === 0 && <p className="text-ink-600">No changes could be made within the rules.</p>}
          <ul className="space-y-1">
            {proposal.changes.map((c, i) => (
              <li key={i} className="text-ink-700">
                {c.kind === "reworded" && (
                  <>
                    <span className="block text-ink-400 line-through">{c.before}</span>
                    <span className="block">{c.after}</span>
                  </>
                )}
                {c.kind === "removed" && <span className="text-ink-500">Removed: <span className="line-through">{c.text}</span></span>}
                {c.kind === "sectionsReordered" && <span className="text-ink-500">Sections now: {c.order.join(" → ")}</span>}
                {c.kind === "linesReordered" && <span className="text-ink-500">Reordered lines under {c.heading}</span>}
              </li>
            ))}
          </ul>
          {proposal.refused.length > 0 && (
            <div className="rounded bg-amber-50 px-2 py-1 text-[11.5px] text-amber-800">
              Not done: {proposal.refused.join(" ")}
            </div>
          )}
          <div className="flex gap-2 pt-1">
            <Button size="sm" disabled={busy || proposal.changes.length === 0} leftIcon={<Check className="size-3.5" />} onClick={() => decide(true)}>
              Keep
            </Button>
            <Button size="sm" variant="secondary" disabled={busy} leftIcon={<X className="size-3.5" />} onClick={() => decide(false)}>
              Discard
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
