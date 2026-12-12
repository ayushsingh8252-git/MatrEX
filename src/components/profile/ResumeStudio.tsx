import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router";
import { ArrowRight, CheckCircle2, CircleAlert, Download, FileCheck2, Lightbulb, RotateCcw, Sparkles, X } from "lucide-react";
import { Card, CardHeader } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Input, Switch } from "@/components/ui/Form";
import { Notice, Skeleton } from "@/components/ui/Feedback";
import { MatchRing } from "@/components/ui/MatchRing";
import { NewBadge } from "@/components/ui/NewBadge";
import { ResumeEditor, isWebAddress, tidy } from "@/components/profile/ResumeEditor";
import { markFeatureSeen } from "@/hooks/useFeatureSeen";
import { cn } from "@/lib/cn";
import { api, ApiError, type ResumeReview, type ResumeSection, type ResumeSuggestion, type ResumeSuggestions } from "@/services/api";
import { useAppState } from "@/store/AppState";

const FEATURE = "resume-studio";
const SKIPPED = "matrix.resume.skipped";
const message = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

function loadSkipped(): string[] {
  try {
    return JSON.parse(localStorage.getItem(SKIPPED) ?? "[]");
  } catch {
    return [];
  }
}

/**
 * The resume's ATS score and slop rate, what to add, and an editor: the
 * candidate changes their lines and sees both numbers move, then downloads
 * the result or makes it their resume. AI suggests; it never edits by itself.
 */
export function ResumeStudio({ resumeKey }: { resumeKey: string }) {
  const { settings, updateSettings, uploadResume, notify } = useAppState();
  const [uploaded, setUploaded] = useState<ResumeReview>();
  const [saved, setSaved] = useState<ResumeSection[]>();
  const [draft, setDraft] = useState<ResumeSection[]>();
  const [edited, setEdited] = useState<ResumeReview>();
  const [docLoaded, setDocLoaded] = useState(false);
  const [error, setError] = useState<string>();
  const [editError, setEditError] = useState<string>();
  const [open, setOpen] = useState(false);
  const [showPassed, setShowPassed] = useState(false);
  const [busy, setBusy] = useState<"save" | "use" | "ai" | "reread">();
  const [confirming, setConfirming] = useState(false);
  const [ai, setAi] = useState<ResumeSuggestions>();
  const [skipped, setSkipped] = useState(loadSkipped);
  const [linksVersion, setLinksVersion] = useState(0);
  const consent = settings.keepResumeText;

  // The uploaded file, as it is.
  useEffect(() => {
    let live = true;
    setError(undefined);
    api
      .reviewResume()
      .then((r) => live && setUploaded(r))
      .catch((e) => live && setError(message(e, "Could not check the resume.")));
    return () => {
      live = false;
    };
  }, [resumeKey, linksVersion]);

  // The text to edit (only with consent).
  useEffect(() => {
    let live = true;
    setDocLoaded(false);
    setDraft(undefined);
    setSaved(undefined);
    setEdited(undefined);
    setAi(undefined);
    setConfirming(false);
    if (!consent) return;
    api
      .getResumeDocument()
      .then((d) => {
        if (!live) return;
        setSaved(d.sections ?? undefined);
        setDraft(d.sections ?? undefined);
        setDocLoaded(true);
      })
      .catch((e) => live && setError(message(e, "Could not load your resume's text.")));
    return () => {
      live = false;
    };
  }, [resumeKey, consent]);

  // The edited version, shortly after typing stops.
  const tidied = useMemo(() => (draft ? JSON.stringify(tidy(draft)) : undefined), [draft]);
  const turn = useRef(0);
  useEffect(() => {
    if (!tidied) return;
    const mine = ++turn.current;
    const t = setTimeout(
      () =>
        api
          .reviewResume(JSON.parse(tidied))
          .then((r) => {
            if (mine !== turn.current) return;
            setEdited(r);
            setEditError(undefined);
          })
          .catch((e) => mine === turn.current && setEditError(message(e, "Could not check your changes."))),
      edited ? 900 : 0,
    );
    return () => clearTimeout(t);
    // `edited` only decides the first check's delay.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tidied, linksVersion]);

  const changed = !!draft && JSON.stringify(draft) !== JSON.stringify(saved);
  const review = edited ?? uploaded;
  const failed = review?.ats.checks.filter((c) => !c.ok) ?? [];
  const passed = review?.ats.checks.filter((c) => c.ok) ?? [];
  const suggestions = review?.suggestions.filter((s) => !skipped.includes(s.id)) ?? [];

  const skip = (id: string) => {
    const next = [...skipped, id].slice(-100);
    setSkipped(next);
    try {
      localStorage.setItem(SKIPPED, JSON.stringify(next));
    } catch {
      // Private window: it comes back next time.
    }
  };

  const jumpTo = (id: string) => {
    setOpen(true);
    setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "center" }), 60);
  };

  const save = useCallback(async () => {
    if (!draft) return false;
    setBusy("save");
    try {
      const d = await api.saveResumeDocument(tidy(draft, true));
      setSaved(d.sections ?? undefined);
      setDraft(d.sections ?? undefined);
      return true;
    } catch (e) {
      notify({ tone: "warning", title: "Not saved", description: message(e, "Something went wrong.") });
      return false;
    } finally {
      setBusy(undefined);
    }
  }, [draft, notify]);

  const download = async () => {
    if (changed && !(await save())) return;
    window.location.assign(api.resumeDocumentFileUrl());
  };

  const use = async () => {
    if (changed && !(await save())) return;
    setBusy("use");
    try {
      const res = await fetch(api.resumeDocumentFileUrl(), { credentials: "include" });
      if (!res.ok) throw new Error();
      const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? "Resume.docx";
      const blob = await res.blob();
      const ok = await uploadResume(new File([blob], name, { type: blob.type }));
      if (ok) notify({ tone: "success", title: "This is your resume now", description: "MATRIX will send it with new applications." });
    } catch {
      notify({ tone: "warning", title: "Couldn't make the file", description: "Try again in a moment." });
    } finally {
      setBusy(undefined);
      setConfirming(false);
    }
  };

  const reread = async () => {
    setBusy("reread");
    try {
      const d = await api.rereadResumeDocument();
      setSaved(d.sections ?? undefined);
      setDraft(d.sections ?? undefined);
      setAi(undefined);
      notify({ title: "Read from your file again" });
    } catch (e) {
      notify({ tone: "warning", title: message(e, "Couldn't read the file.") });
    } finally {
      setBusy(undefined);
    }
  };

  const askAi = async () => {
    if (!draft) return;
    setBusy("ai");
    try {
      setAi(await api.suggestResume(tidy(draft)));
    } catch (e) {
      notify({ tone: "warning", title: "No suggestions this time", description: message(e, "Try again in a minute.") });
    } finally {
      setBusy(undefined);
    }
  };

  const lineText = (id: string) => draft?.flatMap((s) => s.entries).flatMap((e) => e.bullets).find((b) => b.id === id)?.text;
  const rewrites = ai?.rewrites.filter((r) => lineText(r.lineId) === r.before) ?? [];
  const apply = (ids: { lineId: string; after: string }[]) =>
    setDraft((d) =>
      d?.map((s) => ({
        ...s,
        entries: s.entries.map((e) => ({ ...e, bullets: e.bullets.map((b) => ({ ...b, text: ids.find((r) => r.lineId === b.id)?.after ?? b.text })) })),
      })),
    );

  return (
    <Card id="resume-check" className="scroll-mt-24" onPointerDown={() => markFeatureSeen(FEATURE)}>
      <CardHeader
        title={
          <span className="inline-flex items-center gap-2">
            Improve your resume <NewBadge feature={FEATURE} />
          </span>
        }
        description="See how it scores, fix what's weak, and download a clean Word file."
      />
      <div className="space-y-6 p-5 pt-4">
        {error && <Notice tone="ink">{error}</Notice>}
        {!review && !error && <Skeleton className="h-24 w-full" />}

        {review && (
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex items-center gap-4 rounded-xl border border-ink-200/80 p-4">
              <MatchRing score={review.ats.score} size={64} label="ATS score" />
              <div className="min-w-0">
                <p className="text-[14px] font-semibold text-ink-950">ATS score</p>
                <p className="mt-0.5 text-[12.5px] leading-snug text-ink-500">
                  {edited && uploaded && edited.ats.score !== uploaded.ats.score
                    ? `This version. Your uploaded file scores ${uploaded.ats.score}.`
                    : "How well applicant-tracking systems can read it, by MATRIX's own checks."}
                </p>
              </div>
            </div>
            <SlopTile slop={review.slop} before={edited && uploaded ? uploaded.slop.rate : undefined} onShow={consent && draft ? (id) => jumpTo(`line-${id}`) : undefined} />
          </div>
        )}

        {review && (
          <div>
            <SectionTitle>What to fix</SectionTitle>
            {failed.length === 0 ? (
              <p className="flex items-center gap-1.5 text-[13px] text-signal-700">
                <CheckCircle2 className="size-4" /> Every check passed. Systems should read it well.
              </p>
            ) : (
              <ul className="space-y-2">
                {failed.map((c) => (
                  <li key={c.id} className="flex gap-2 text-[13px]">
                    <CircleAlert className="mt-0.5 size-3.5 shrink-0 text-amber-600" />
                    <span>
                      <span className="font-medium text-ink-900">{c.title}.</span> <span className="text-ink-500">{c.fix}</span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {passed.length > 0 && (
              <button onClick={() => setShowPassed((s) => !s)} aria-expanded={showPassed} className="mt-2 text-[12px] font-medium text-ink-500 hover:text-ink-900">
                {showPassed ? "Hide passed checks" : `${passed.length} checks passed`}
              </button>
            )}
            {showPassed && (
              <ul className="mt-1 grid gap-1 sm:grid-cols-2">
                {passed.map((c) => (
                  <li key={c.id} className="flex items-center gap-1.5 text-[12.5px] text-ink-600">
                    <CheckCircle2 className="size-3.5 shrink-0 text-signal-600" /> {c.title}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {suggestions.length > 0 && (
          <div>
            <SectionTitle>What to add</SectionTitle>
            <ul className="divide-y divide-ink-100 rounded-xl border border-ink-200/80">
              {suggestions.map((s) => (
                <SuggestionRow
                  key={s.id}
                  s={s}
                  onSkip={() => skip(s.id)}
                  onSaved={() => setLinksVersion((v) => v + 1)}
                  onJump={s.entryId && consent && draft ? () => jumpTo(`entry-${s.entryId}`) : undefined}
                />
              ))}
            </ul>
          </div>
        )}

        <div id="resume-text" className="scroll-mt-24 rounded-xl border border-ink-200/80 p-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="text-[14px] font-semibold text-ink-950">Edit it here</p>
              <p className="mt-0.5 text-[12.5px] text-ink-500">
                MATRIX keeps your resume's text (not your contact details) so you can edit it and tailor it to jobs. Turning this off deletes the text and
                every tailored resume.
              </p>
            </div>
            <Switch label="Keep my resume text" checked={consent} onChange={(v) => updateSettings({ keepResumeText: v })} />
          </div>

          {consent && !docLoaded && !error && <Skeleton className="mt-4 h-10 w-full" />}
          {consent && docLoaded && !draft && (
            <div className="mt-4">
              <Notice tone="ink">MATRIX couldn't find sections in this file. Upload a PDF or DOCX with plain headings like "Experience".</Notice>
            </div>
          )}

          {consent && draft && (
            <div className="mt-4 space-y-4">
              <div className="rounded-lg bg-ink-50 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[13px] text-ink-700">
                    <span className="font-medium text-ink-950">AI suggestions.</span> Plainer wording for weak lines, and ideas for what to add. You choose
                    what goes in.
                  </p>
                  {settings.aiDrafts ? (
                    <Button size="sm" variant="secondary" disabled={!!busy} onClick={askAi} leftIcon={<Sparkles className="size-3.5" />}>
                      {busy === "ai" ? "Reading your resume…" : ai ? "Suggest again" : "Suggest changes"}
                    </Button>
                  ) : (
                    <Link to="/settings" className="text-[12.5px] font-medium text-ink-900 underline">
                      Turn on AI help
                    </Link>
                  )}
                </div>
                {ai && (
                  <div className="mt-3 space-y-3">
                    {rewrites.length === 0 && ai.ideas.length === 0 && <p className="text-[12.5px] text-ink-500">Nothing to suggest for these lines.</p>}
                    {rewrites.length > 0 && (
                      <ul className="space-y-2">
                        {rewrites.map((r) => (
                          <li key={r.lineId} className="rounded-lg border border-ink-200 bg-white p-2.5">
                            <p className="text-[12px] text-ink-400 line-through">{r.before}</p>
                            <div className="mt-1 flex items-start justify-between gap-3">
                              <p className="text-[13px] text-ink-900">{r.after}</p>
                              <Button size="sm" variant="secondary" onClick={() => apply([r])}>
                                Use
                              </Button>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                    {rewrites.length > 1 && (
                      <button onClick={() => apply(rewrites)} className="text-[12.5px] font-medium text-ink-900 underline">
                        Use all {rewrites.length}
                      </button>
                    )}
                    {ai.ideas.length > 0 && (
                      <div>
                        <p className="text-[12.5px] font-medium text-ink-900">If it's true, add it yourself:</p>
                        <ul className="mt-1 space-y-1.5">
                          {ai.ideas.map((i) => (
                            <li key={i.text} className="flex gap-2 text-[13px] text-ink-700">
                              <Lightbulb className="mt-0.5 size-3.5 shrink-0 text-amber-600" />
                              <span>
                                {i.about && <span className="font-medium text-ink-900">{i.about}: </span>}
                                {i.text}{" "}
                                {i.entryId && (
                                  <button onClick={() => jumpTo(`entry-${i.entryId}`)} className="font-medium text-ink-900 underline">
                                    Go to it
                                  </button>
                                )}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}
              </div>

              <button onClick={() => setOpen((o) => !o)} aria-expanded={open} className="text-[13px] font-medium text-ink-900 underline">
                {open ? "Hide the editor" : "Open the editor"}
              </button>
              {open && <ResumeEditor sections={draft} onChange={setDraft} flagged={edited?.slop.flagged ?? []} />}

              {editError && <Notice tone="ink">{editError}</Notice>}
              <div className="flex flex-wrap items-center gap-2 border-t border-ink-100 pt-4">
                {changed && (
                  <Button size="sm" disabled={!!busy} onClick={async () => (await save()) && notify({ tone: "success", title: "Saved", description: "Tailored resumes will use these lines." })}>
                    {busy === "save" ? "Saving…" : "Save changes"}
                  </Button>
                )}
                <Button size="sm" variant="secondary" disabled={!!busy} onClick={download} leftIcon={<Download className="size-3.5" />}>
                  Download Word file
                </Button>
                {confirming ? (
                  <span className="inline-flex flex-wrap items-center gap-2 text-[12.5px] text-ink-700">
                    Replace your uploaded file with this version?
                    <Button size="sm" disabled={!!busy} onClick={use}>
                      {busy === "use" ? "Replacing…" : "Replace it"}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>
                      Keep the old one
                    </Button>
                  </span>
                ) : (
                  <Button size="sm" variant="secondary" disabled={!!busy} onClick={() => setConfirming(true)} leftIcon={<FileCheck2 className="size-3.5" />}>
                    Use as my resume
                  </Button>
                )}
                <button
                  onClick={reread}
                  disabled={!!busy}
                  className="ml-auto inline-flex items-center gap-1 text-[12px] font-medium text-ink-500 hover:text-ink-900 disabled:opacity-50"
                  title="Drops your changes and reads the uploaded file again"
                >
                  <RotateCcw className="size-3" /> Start over from my file
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}

function SectionTitle({ children }: { children: string }) {
  return <h3 className="mb-2 text-[13.5px] font-semibold text-ink-950">{children}</h3>;
}

function SlopTile({ slop, before, onShow }: { slop: ResumeReview["slop"]; before?: number; onShow?: (id: string) => void }) {
  const [show, setShow] = useState(false);
  const tone = slop.rate <= 10 ? "good" : slop.rate <= 30 ? "some" : "high";
  return (
    <div className="rounded-xl border border-ink-200/80 p-4">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-[14px] font-semibold text-ink-950">AI slop rate</p>
        <p className={cn("text-xl font-semibold tabular-nums", tone === "good" ? "text-signal-700" : tone === "some" ? "text-amber-700" : "text-red-600")}>{slop.rate}%</p>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-ink-100">
        <div
          className={cn("h-full rounded-full transition-[width] duration-500", tone === "good" ? "bg-signal-500" : tone === "some" ? "bg-amber-500" : "bg-red-500")}
          style={{ width: `${slop.rate}%` }}
        />
      </div>
      <p className="mt-2 text-[12.5px] leading-snug text-ink-500">
        {slop.lines === 0
          ? "No written lines to check yet."
          : slop.flagged.length === 0
            ? "No line sounds like generic AI text."
            : `${slop.flagged.length} of ${slop.lines} lines sound like generic AI text.`}
        {before !== undefined && before !== slop.rate && ` Your uploaded file: ${before}%.`}{" "}
        {slop.flagged.length > 0 && (
          <button onClick={() => setShow((s) => !s)} aria-expanded={show} className="font-medium text-ink-900 underline">
            {show ? "Hide" : "Which?"}
          </button>
        )}
      </p>
      {show && (
        <>
          <ul className="mt-2 space-y-2">
            {slop.flagged.map((f) => (
              <li key={f.id} className="text-[12.5px]">
                <p className="text-ink-800">{f.text}</p>
                <p className="text-[12px] text-amber-800">
                  {f.reasons.join(" · ")}{" "}
                  {onShow && (
                    <button onClick={() => onShow(f.id)} className="font-medium text-ink-900 underline">
                      Edit
                    </button>
                  )}
                </p>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-[12px] text-ink-500">Judged by wording only. It can't tell who wrote a line.</p>
        </>
      )}
    </div>
  );
}

function SuggestionRow({ s, onSkip, onSaved, onJump }: { s: ResumeSuggestion; onSkip: () => void; onSaved: () => void; onJump?: () => void }) {
  const { notify } = useAppState();
  const [url, setUrl] = useState("");
  const [saving, setSaving] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!s.answerKey) return;
    if (!isWebAddress(url)) {
      notify({ tone: "warning", title: "That isn't a web address", description: "For example: github.com/yourname" });
      return;
    }
    setSaving(true);
    try {
      await api.setAnswer(s.answerKey, url.trim());
      onSaved();
      notify({ tone: "success", title: "Link saved", description: "It goes in your contact line, and in forms that ask for it." });
    } catch (err) {
      notify({ tone: "warning", title: message(err, "Could not save the link.") });
    } finally {
      setSaving(false);
    }
  };
  return (
    <li className="flex items-start gap-3 px-3.5 py-3">
      <div className="min-w-0 flex-1">
        <p className="text-[13px] font-medium text-ink-900">{s.title}</p>
        <p className="text-[12.5px] text-ink-500">{s.detail}</p>
        {s.answerKey && (
          <form onSubmit={submit} className="mt-2 flex max-w-md gap-2">
            <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="Paste the link" aria-label={s.title} className="h-8 text-[12.5px]" />
            <Button type="submit" size="sm" variant="secondary" disabled={saving || !url.trim()}>
              {saving ? "Saving…" : "Add"}
            </Button>
          </form>
        )}
        {onJump && (
          <button onClick={onJump} className="mt-1 inline-flex items-center gap-1 text-[12.5px] font-medium text-ink-900 underline">
            Go to it <ArrowRight className="size-3" />
          </button>
        )}
      </div>
      <button onClick={onSkip} aria-label={`Skip: ${s.title}`} title="Not for me" className="rounded-md p-1 text-ink-400 hover:bg-ink-100 hover:text-ink-900">
        <X className="size-3.5" />
      </button>
    </li>
  );
}
