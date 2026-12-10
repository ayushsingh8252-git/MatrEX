import { useEffect, useState } from "react";
import { FileText, Trash2 } from "lucide-react";
import { Card, CardHeader } from "@/components/ui/Card";
import { Switch } from "@/components/ui/Form";
import { Button } from "@/components/ui/Button";
import { Notice, Skeleton } from "@/components/ui/Feedback";
import { api, ApiError, type ResumeDocument, type ResumeSection } from "@/services/api";
import { useAppState } from "@/store/AppState";

/**
 * Consent to keep the resume's text (needed for tailored resumes), and the
 * sections MATRIX read from it, which the candidate can correct. Tailoring
 * only ever uses these lines.
 */
export function ResumeTextCard({ resumeKey }: { resumeKey: string }) {
  const { settings, updateSettings, notify } = useAppState();
  const [doc, setDoc] = useState<ResumeDocument>();
  const [draft, setDraft] = useState<ResumeSection[]>();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    setDoc(undefined);
    setError(undefined);
    api
      .getResumeDocument()
      .then((d) => {
        setDoc(d);
        setDraft(d.sections ?? undefined);
      })
      .catch((e) => setError(e instanceof ApiError ? e.message : "Could not load your resume's sections."));
  }, [resumeKey, settings.keepResumeText]);

  const lines = (draft ?? []).reduce((n, s) => n + s.entries.reduce((m, e) => m + e.bullets.length, 0), 0);
  const changed = JSON.stringify(draft) !== JSON.stringify(doc?.sections ?? undefined);

  const setLine = (si: number, ei: number, bi: number, text: string | null) =>
    setDraft((d) =>
      d?.map((s, i) =>
        i !== si
          ? s
          : {
              ...s,
              entries: s.entries.map((e, j) =>
                j !== ei
                  ? e
                  : { ...e, bullets: text === null ? e.bullets.filter((_, k) => k !== bi) : e.bullets.map((b, k) => (k === bi ? { ...b, text } : b)) },
              ),
            },
      ),
    );

  const save = async () => {
    if (!draft) return;
    setSaving(true);
    try {
      const d = await api.saveResumeDocument(draft);
      setDoc(d);
      setDraft(d.sections ?? undefined);
      notify({ tone: "success", title: "Saved", description: "Tailored resumes will use these lines." });
    } catch (e) {
      notify({ tone: "warning", title: e instanceof ApiError ? e.message : "Could not save." });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card id="resume-text" className="scroll-mt-24">
      <CardHeader
        title="Resume text for tailoring"
        description="To tailor your resume to a job, MATRIX keeps its text (not your contact details). Off until you turn it on."
        action={<FileText className="size-4 text-ink-400" />}
      />
      <div className="space-y-3 p-5 pt-4">
        <div className="flex items-center justify-between gap-3">
          <p className="text-[12.5px] text-ink-500">
            Turning it off deletes the text and every tailored resume made from it.
          </p>
          <Switch label="Keep my resume text" checked={settings.keepResumeText} onChange={(v) => updateSettings({ keepResumeText: v })} />
        </div>
        {settings.keepResumeText && !doc && !error && <Skeleton className="h-10 w-full" />}
        {error && <Notice tone="ink">{error}</Notice>}
        {settings.keepResumeText && doc && !doc.sections && (
          <Notice tone="ink">MATRIX couldn't find sections in this file. Upload a PDF or DOCX with plain headings like "Experience".</Notice>
        )}
        {settings.keepResumeText && draft && (
          <>
            <button onClick={() => setOpen((o) => !o)} className="text-[12.5px] font-medium text-ink-600 underline hover:text-ink-900">
              {open ? "Hide" : "Review"} what MATRIX read: {draft.length} sections, {lines} lines
            </button>
            {open && (
              <div className="space-y-4">
                {draft.map((s, si) => (
                  <div key={s.id}>
                    <p className="font-mono text-[10.5px] font-semibold tracking-wider text-ink-500 uppercase">{s.title}</p>
                    {s.entries.map((e, ei) => (
                      <div key={e.id} className="mt-1.5">
                        {e.heading && <p className="text-[13px] font-medium text-ink-900">{e.heading}</p>}
                        <ul className="mt-1 space-y-1">
                          {e.bullets.map((b, bi) => (
                            <li key={b.id} className="flex items-start gap-2">
                              <textarea
                                value={b.text}
                                onChange={(ev) => setLine(si, ei, bi, ev.target.value)}
                                rows={Math.min(4, Math.ceil(b.text.length / 90))}
                                className="min-w-0 flex-1 resize-y rounded-lg border border-ink-200 px-2.5 py-1.5 text-[12.5px] text-ink-800 focus:border-ink-400 focus:outline-none"
                                aria-label={`Line in ${s.title}`}
                              />
                              <button
                                onClick={() => setLine(si, ei, bi, null)}
                                className="mt-1 rounded-md p-1.5 text-ink-400 hover:bg-red-50 hover:text-red-600"
                                aria-label="Remove line"
                              >
                                <Trash2 className="size-3.5" />
                              </button>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                ))}
                <Button size="sm" disabled={!changed || saving} onClick={save}>
                  {saving ? "Saving…" : "Save changes"}
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </Card>
  );
}
