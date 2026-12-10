import { useEffect, useState } from "react";
import { CalendarClock, Copy, Send } from "lucide-react";
import type { Application } from "@/types";
import { Button } from "@/components/ui/Button";
import { NewBadge } from "@/components/ui/NewBadge";
import { markFeatureSeen } from "@/hooks/useFeatureSeen";
import { api, ApiError, type FollowUp, type FollowUpDraft } from "@/services/api";
import { useAppState } from "@/store/AppState";
import { formatDate, formatDateTime } from "@/lib/date";

const ACTIVE = ["Submitted", "Under Review", "Interview"];

/** "2026-12-10T15:30" in local time, for <input type="datetime-local">. */
function toLocalInput(iso?: string) {
  if (!iso) return "";
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * After applying: the interview date, and a polite follow-up when one is
 * due (7 and 14 days after applying, at most two). MATRIX shows the draft;
 * nothing is sent until the candidate presses Send.
 */
export function FollowUpSection({ app }: { app: Application }) {
  const { refreshAccount, notify } = useAppState();
  const [followUp, setFollowUp] = useState<FollowUp | null>(null);
  const [draft, setDraft] = useState<FollowUpDraft>();
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [when, setWhen] = useState(toLocalInput(app.interviewAt));
  const [note, setNote] = useState(app.interviewNote ?? "");
  const active = ACTIVE.includes(app.status) && !!app.appliedAt;

  useEffect(() => {
    setWhen(toLocalInput(app.interviewAt));
    setNote(app.interviewNote ?? "");
  }, [app.id, app.interviewAt, app.interviewNote]);

  useEffect(() => {
    setFollowUp(null);
    setDraft(undefined);
    if (!active) return;
    let live = true;
    api
      .listFollowUps()
      .then((list) => live && setFollowUp(list.find((f) => f.applicationId === app.id) ?? null))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [app.id, app.status, active]);

  if (!active) return null;

  const fail = (e: unknown) => notify({ tone: "warning", title: "Couldn't do that", description: e instanceof ApiError ? e.message : undefined });

  const openDraft = async () => {
    if (!followUp) return;
    markFeatureSeen("followups");
    setBusy(true);
    try {
      const d = await api.followUpDraft(followUp.id);
      setDraft(d);
      setSubject(d.subject);
      setBody(d.body);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const send = async () => {
    if (!followUp) return;
    setBusy(true);
    try {
      const r = await api.sendFollowUp(followUp.id, subject, body);
      notify({ tone: "success", title: "Follow-up sent", description: `To ${r.to}, with you in Cc.` });
      setFollowUp(null);
      setDraft(undefined);
      await refreshAccount();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const skip = async () => {
    if (!followUp) return;
    setBusy(true);
    try {
      await api.skipFollowUp(followUp.id);
      setFollowUp(null);
      setDraft(undefined);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    await navigator.clipboard.writeText(`${subject}\n\n${body}`);
    notify({ tone: "success", title: "Copied", description: "Paste it into your mail app or the company's portal." });
  };

  const saveInterview = async (clear = false) => {
    markFeatureSeen("followups");
    setBusy(true);
    try {
      await api.setInterview(app.id, clear || !when ? null : new Date(when).toISOString(), clear ? "" : note);
      await refreshAccount();
      notify({ tone: "success", title: clear ? "Interview date removed" : "Interview saved", description: clear ? undefined : "We'll remind you the day before on Telegram, if it's linked." });
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const due = followUp && new Date(followUp.dueAt) <= new Date();
  const interviewChanged = toLocalInput(app.interviewAt) !== when || (app.interviewNote ?? "") !== note;

  return (
    <div className="space-y-3 border-b border-ink-100 p-5">
      <p className="flex items-center gap-2 text-[12.5px] font-semibold text-ink-900">
        <CalendarClock className="size-3.5 text-ink-500" /> Next steps <NewBadge feature="followups" />
      </p>

      {/* follow-up */}
      {followUp &&
        (due ? (
          <div className="rounded-lg border border-signal-200 bg-signal-50/40 px-3 py-2.5">
            <p className="text-[12.5px] text-ink-800">
              It's been a while since you applied ({formatDate(followUp.appliedAt)}). A short, polite follow-up often helps.
            </p>
            {!draft ? (
              <div className="mt-2 flex flex-wrap items-center gap-3">
                <Button size="sm" variant="secondary" disabled={busy} onClick={openDraft}>
                  See the follow-up
                </Button>
                <button disabled={busy} onClick={skip} className="text-[12px] font-medium text-ink-500 underline hover:text-ink-900">
                  Not needed
                </button>
              </div>
            ) : (
              <div className="mt-2 space-y-2">
                <input
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  aria-label="Subject"
                  className="w-full rounded-lg border border-ink-200 px-3 py-1.5 text-[12.5px] text-ink-800 focus:border-ink-400 focus:outline-none"
                />
                <textarea
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  rows={8}
                  aria-label="Follow-up message"
                  className="w-full resize-y rounded-lg border border-ink-200 px-3 py-2 text-[12.5px] leading-relaxed text-ink-800 focus:border-ink-400 focus:outline-none"
                />
                <p className="text-[11.5px] text-ink-500">
                  {draft.canSend ? `Goes to ${draft.to}, the address your application went to, with you in Cc.` : "Copy it and send it from your mail app or the company's portal."}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  {draft.canSend && (
                    <Button size="sm" variant="signal" disabled={busy} leftIcon={<Send className="size-3.5" />} onClick={send}>
                      Send
                    </Button>
                  )}
                  <Button size="sm" variant="secondary" leftIcon={<Copy className="size-3.5" />} onClick={copy}>
                    Copy
                  </Button>
                  <button disabled={busy} onClick={skip} className="text-[12px] font-medium text-ink-500 underline hover:text-ink-900">
                    I followed up myself
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <p className="text-[12px] text-ink-500">We'll suggest a follow-up on {formatDate(followUp.dueAt)} if you haven't heard back.</p>
        ))}

      {/* interview */}
      <div>
        <label className="text-[12px] font-medium text-ink-600" htmlFor={`interview-${app.id}`}>
          Interview date
        </label>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <input
            id={`interview-${app.id}`}
            type="datetime-local"
            value={when}
            onChange={(e) => setWhen(e.target.value)}
            className="rounded-lg border border-ink-200 px-2.5 py-1.5 text-[12.5px] text-ink-800 focus:border-ink-400 focus:outline-none"
          />
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Note (round, link, who)"
            maxLength={300}
            aria-label="Interview note"
            className="min-w-0 flex-1 rounded-lg border border-ink-200 px-2.5 py-1.5 text-[12.5px] text-ink-800 focus:border-ink-400 focus:outline-none"
          />
        </div>
        <div className="mt-2 flex items-center gap-3">
          <Button size="sm" variant="secondary" disabled={busy || !when || !interviewChanged} onClick={() => saveInterview()}>
            Save
          </Button>
          {app.interviewAt && (
            <>
              <span className="text-[12px] text-ink-500">{formatDateTime(app.interviewAt)}</span>
              <button disabled={busy} onClick={() => saveInterview(true)} className="text-[12px] font-medium text-ink-500 underline hover:text-ink-900">
                Remove
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
