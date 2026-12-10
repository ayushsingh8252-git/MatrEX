import { useEffect, useState } from "react";
import { Download, Mail, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { NewBadge } from "@/components/ui/NewBadge";
import { markFeatureSeen } from "@/hooks/useFeatureSeen";
import { api, ApiError, type CoverLetter } from "@/services/api";
import { useAppState } from "@/store/AppState";

/**
 * Cover letter for one application, collapsed by default. Written from the
 * candidate's facts (AI middle only with AI help on, checked and marked);
 * they can edit it. It goes as the email's opening, or into a form's
 * "Cover letter" box.
 */
export function CoverLetterSection({ applicationId, channel }: { applicationId: string; channel: "email" | "page" }) {
  const { settings, notify } = useAppState();
  const [letter, setLetter] = useState<CoverLetter | null>();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [useAi, setUseAi] = useState(false);

  useEffect(() => {
    setLetter(undefined);
    api
      .getCoverLetter(applicationId)
      .then((l) => {
        setLetter(l);
        setText(l.body);
      })
      .catch(() => setLetter(null));
  }, [applicationId]);

  const run = async (fn: () => Promise<CoverLetter>, done?: string) => {
    setBusy(true);
    markFeatureSeen("cover-letter");
    try {
      const l = await fn();
      setLetter(l);
      setText(l.body);
      setOpen(true);
      if (done) notify({ tone: "success", title: done });
    } catch (e) {
      notify({ tone: "warning", title: "Couldn't do that", description: e instanceof ApiError ? e.message : undefined });
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    try {
      await api.removeCoverLetter(applicationId);
      setLetter(null);
      setText("");
    } finally {
      setBusy(false);
    }
  };

  if (letter === undefined) return null;
  const goesWhere = channel === "email" ? "It becomes the opening of your application email." : "It goes into the form's cover letter box, if it has one.";

  return (
    <div className="mt-3 rounded-lg border border-ink-200/80 px-3 py-2.5">
      <div className="flex items-center justify-between gap-3">
        <p className="flex items-center gap-2 text-[12.5px] font-semibold text-ink-900">
          <Mail className="size-3.5 text-ink-500" /> Cover letter <NewBadge feature="cover-letter" />
          {letter?.ai && (
            <span className="inline-flex items-center gap-0.5 rounded bg-sky-50 px-1 text-[10.5px] font-medium text-sky-700">
              <Sparkles className="size-2.5" /> {letter.edited ? "AI, edited by you" : "Written by AI"}
            </span>
          )}
        </p>
        {letter && (
          <button onClick={() => setOpen((o) => !o)} className="text-[12px] font-medium text-ink-500 underline hover:text-ink-900">
            {open ? "Hide" : "Show"}
          </button>
        )}
      </div>
      {!letter ? (
        <>
          <p className="mt-1 text-[12px] text-ink-500">A short letter from your profile and the job. {goesWhere}</p>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => run(() => api.writeCoverLetter(applicationId, useAi && settings.aiDrafts))}>
              {busy ? "Writing…" : "Write a cover letter"}
            </Button>
            {settings.aiDrafts && (
              <label className="flex items-center gap-2 text-[12px] text-ink-600">
                <input type="checkbox" checked={useAi} onChange={(e) => setUseAi(e.target.checked)} className="accent-[var(--color-signal-600)]" />
                Let AI write the middle (checked; marked as AI)
              </label>
            )}
          </div>
        </>
      ) : (
        <>
          <p className="mt-1 text-[12px] text-ink-500">{goesWhere}</p>
          {open && (
            <div className="mt-2 space-y-2">
              <textarea
                value={text}
                onChange={(e) => setText(e.target.value)}
                rows={10}
                className="w-full resize-y rounded-lg border border-ink-200 px-3 py-2 text-[12.5px] leading-relaxed text-ink-800 focus:border-ink-400 focus:outline-none"
                aria-label="Cover letter"
              />
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" disabled={busy || text.trim() === letter.body.trim()} onClick={() => run(() => api.editCoverLetter(applicationId, text), "Saved")}>
                  Save
                </Button>
                <a
                  href={api.coverLetterFileUrl(applicationId)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-ink-200 bg-white px-3 text-[12.5px] font-medium text-ink-800 hover:bg-ink-50"
                >
                  <Download className="size-3.5" /> .docx
                </a>
                <button disabled={busy} onClick={() => run(() => api.writeCoverLetter(applicationId, useAi && settings.aiDrafts))} className="text-[12px] font-medium text-ink-500 underline hover:text-ink-900">
                  Write again
                </button>
                <button disabled={busy} onClick={remove} className="text-[12px] font-medium text-ink-500 underline hover:text-red-600">
                  Don't use a letter
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
