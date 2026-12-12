import { useEffect, useState } from "react";
import { Link } from "react-router";
import { Download, Sparkles, Wand2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Switch } from "@/components/ui/Form";
import { NewBadge } from "@/components/ui/NewBadge";
import { markFeatureSeen } from "@/hooks/useFeatureSeen";
import { api, ApiError, type TailoredResume } from "@/services/api";
import { useAppState } from "@/store/AppState";
import { ResumeChangeBox } from "@/components/applications/ResumeChangeBox";

/**
 * "Tailored resume" inside an application's package: the candidate's own
 * lines picked and ordered for this job, optionally rephrased by AI (each
 * line checked, and labelled). Used only when the candidate switches it on.
 */
export function TailorSection({ applicationId }: { applicationId: string }) {
  const { settings, notify } = useAppState();
  const [t, setT] = useState<TailoredResume | null>();
  const [busy, setBusy] = useState(false);
  const [useAi, setUseAi] = useState(false);
  const [details, setDetails] = useState(false);

  useEffect(() => {
    setT(undefined);
    api
      .getTailored(applicationId)
      .then(setT)
      .catch(() => setT(null));
  }, [applicationId]);

  const make = async () => {
    setBusy(true);
    markFeatureSeen("tailor");
    try {
      setT(await api.tailorResume(applicationId, useAi && settings.aiDrafts));
    } catch (e) {
      notify({ tone: "warning", title: "Couldn't tailor the resume", description: e instanceof ApiError ? e.message : undefined });
    } finally {
      setBusy(false);
    }
  };

  const choose = async (chosen: boolean) => {
    try {
      setT(await api.chooseTailored(applicationId, chosen));
    } catch (e) {
      notify({ tone: "warning", title: e instanceof ApiError ? e.message : "Couldn't change that." });
    }
  };

  if (t === undefined) return null;

  const header = (
    <p className="flex items-center gap-2 text-[12.5px] font-semibold text-ink-900">
      <Wand2 className="size-3.5 text-ink-500" /> Tailored resume <NewBadge feature="tailor" />
    </p>
  );

  if (!settings.keepResumeText) {
    return (
      <div className="mt-3 rounded-lg border border-dashed border-ink-200 px-3 py-2.5">
        {header}
        <p className="mt-1 text-[12px] text-ink-500">
          Send a version of your resume ordered for this job, from your own lines.{" "}
          <Link to="/profile#resume-text" className="font-medium text-ink-800 underline">
            Turn on "Keep my resume text"
          </Link>{" "}
          to use it.
        </p>
      </div>
    );
  }

  const aiControl = settings.aiDrafts && (
    <label className="flex items-center gap-2 text-[12px] text-ink-600">
      <input type="checkbox" checked={useAi} onChange={(e) => setUseAi(e.target.checked)} className="accent-[var(--color-signal-600)]" />
      Let AI rephrase the strongest lines (checked; marked as AI)
    </label>
  );

  if (t === null) {
    return (
      <div className="mt-3 rounded-lg border border-ink-200/80 px-3 py-2.5">
        {header}
        <p className="mt-1 text-[12px] text-ink-500">Your own lines, the ones that show what this job asks for first. Nothing is added.</p>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <Button size="sm" variant="secondary" disabled={busy} onClick={make}>
            {busy ? "Tailoring…" : "Tailor for this job"}
          </Button>
          {aiControl}
        </div>
      </div>
    );
  }

  const c = t.content;
  const experience = c.sections.filter((s) => s.kind === "experience" || s.kind === "projects");
  return (
    <div className="mt-3 rounded-lg border border-ink-200/80 px-3 py-2.5">
      <div className="flex items-center justify-between gap-3">
        {header}
        <Switch label="Send the tailored resume" checked={t.chosen} onChange={choose} />
      </div>
      <p className="mt-1 text-[12px] text-ink-500">
        {t.chosen ? "This version goes with the application." : "Your uploaded resume goes with the application."} Shows{" "}
        {c.matched.length} of the job's skills; {c.moved} lines moved up, {c.dropped} left out
        {t.aiLines > 0 && `, ${t.aiLines} rephrased by AI`}.
        {c.missing.length > 0 && ` Not on your resume: ${c.missing.slice(0, 4).join(", ")} (never added).`}
      </p>
      {t.stale && (
        <p className="mt-1.5 rounded-md bg-amber-50 px-2 py-1 text-[12px] text-amber-800">
          Your resume&apos;s text has changed since this was made. Tailor again to use the new text and layout.
        </p>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <a
          href={api.tailoredFileUrl(applicationId)}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-ink-200 bg-white px-3 text-[12.5px] font-medium text-ink-800 hover:bg-ink-50"
        >
          <Download className="size-3.5" /> Download (.docx)
        </a>
        <button onClick={() => setDetails((d) => !d)} className="text-[12px] font-medium text-ink-500 underline hover:text-ink-900">
          {details ? "Hide lines" : "See the lines"}
        </button>
        <button onClick={make} disabled={busy} className="text-[12px] font-medium text-ink-500 underline hover:text-ink-900">
          {busy ? "Tailoring…" : "Tailor again"}
        </button>
      </div>
      <ResumeChangeBox applicationId={applicationId} tailored={t} onChange={setT} />
      {details && (
        <div className="mt-2 space-y-2">
          {aiControl}
          {experience.map((s) =>
            s.entries.map((e) => (
              <div key={e.id}>
                {e.heading && <p className="text-[12.5px] font-medium text-ink-900">{e.heading}</p>}
                <ul className="mt-0.5 space-y-1">
                  {e.lines.map((l) => (
                    <li key={l.id} className="text-[12px] text-ink-700">
                      • {l.text}
                      {l.ai && (
                        <span className="ml-1 inline-flex items-center gap-0.5 rounded bg-sky-50 px-1 text-[10.5px] font-medium text-sky-700" title={`Your line: ${l.original}`}>
                          <Sparkles className="size-2.5" /> AI
                        </span>
                      )}
                      {l.ai && l.original && <span className="block pl-3 text-[11.5px] text-ink-400 line-through">{l.original}</span>}
                    </li>
                  ))}
                </ul>
                {e.dropped > 0 && <p className="text-[11.5px] text-ink-400">{e.dropped} less relevant lines left out</p>}
              </div>
            )),
          )}
        </div>
      )}
    </div>
  );
}
