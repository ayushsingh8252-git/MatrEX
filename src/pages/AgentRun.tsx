import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router";
import {
  Bot,
  Brain,
  CircleCheck,
  CircleHelp,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileText,
  LoaderCircle,
  Mail,
  MousePointerClick,
  ShieldCheck,
  Sparkles,
  TriangleAlert,
} from "lucide-react";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { useAgentRun } from "@/hooks/useAgentRun";
import { useCatalog } from "@/hooks/useCatalog";
import { useAppState } from "@/store/AppState";
import { PageHeader } from "@/components/layout/AppLayout";
import { Card } from "@/components/ui/Card";
import { Button, ButtonAnchor, ButtonLink } from "@/components/ui/Button";
import { Field, Input, Textarea } from "@/components/ui/Form";
import { ErrorState, Skeleton } from "@/components/ui/Feedback";
import { CompanyLogo } from "@/components/ui/CompanyLogo";
import { formatDateTime } from "@/lib/date";
import { cn } from "@/lib/cn";
import {
  api,
  ApiError,
  AGENT_ACTIVE,
  type AgentRun as Run,
  type AgentRunStatus,
  type AgentStep,
  type AgentStepKind,
  type AskData,
  type EmailDraft,
  type PageDraft,
  type StepShot,
} from "@/services/api";

const KIND: Record<AgentStepKind, { label: string; icon: typeof Bot; tone: string }> = {
  think: { label: "Thinking", icon: Brain, tone: "bg-violet-50 text-violet-700 ring-violet-200" },
  act: { label: "Doing", icon: MousePointerClick, tone: "bg-ink-50 text-ink-700 ring-ink-200" },
  observe: { label: "Noticed", icon: Eye, tone: "bg-sky-50 text-sky-700 ring-sky-200" },
  ask: { label: "Question for you", icon: CircleHelp, tone: "bg-amber-50 text-amber-800 ring-amber-200" },
  draft: { label: "Draft", icon: FileText, tone: "bg-signal-50 text-signal-800 ring-signal-200" },
  approval: { label: "Your approval", icon: ShieldCheck, tone: "bg-amber-50 text-amber-800 ring-amber-200" },
  done: { label: "Done", icon: CircleCheck, tone: "bg-signal-50 text-signal-800 ring-signal-200" },
  error: { label: "Stopped", icon: TriangleAlert, tone: "bg-red-50 text-red-700 ring-red-200" },
};

const STATUS: Record<AgentRunStatus, string> = {
  running: "Working",
  needs_input: "Needs your answer",
  awaiting_approval: "Waiting for your approval",
  browser: "MATRIX's browser is working",
  awaiting_submit: "Check the filled form",
  handoff: "Ready for you to send",
  done: "Application sent",
  cancelled: "Cancelled",
  failed: "Stopped",
};

const isEmail = (d: Run["draft"] | AgentStep["data"]): d is EmailDraft => !!d && "subject" in d;
const isPage = (d: Run["draft"]): d is PageDraft => !!d && "fields" in d;
const isShot = (d: AgentStep["data"]): d is StepShot => !!d && "shot" in d && d.shot === true;

export default function AgentRunPage() {
  const { runId } = useParams();
  useDocumentTitle("Application agent");
  const { run, error, live, apply } = useAgentRun(runId);
  const { catalog } = useCatalog();
  const { refreshAccount, notify } = useAppState();
  const [busy, setBusy] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);

  // follow the newest step, and keep the tracker in step with the agent
  const stepCount = run?.steps.length ?? 0;
  useEffect(() => bottom.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }), [stepCount]);
  useEffect(() => {
    if (run?.status) void refreshAccount();
  }, [run?.status, refreshAccount]);

  if (error) return <ErrorState error={new Error(error)} />;
  if (!run) return <Skeleton className="h-96 w-full" />;

  const job = catalog?.jobMap.get(run.jobId);
  const company = job ? catalog?.companyMap.get(job.companyId) : undefined;

  const act = async (fn: () => Promise<Run>) => {
    setBusy(true);
    try {
      apply(await fn());
    } catch (e) {
      notify({ tone: "warning", title: e instanceof ApiError ? e.message : "Something went wrong" });
      throw e;
    } finally {
      setBusy(false);
    }
  };

  const working = run.status === "running" || run.status === "browser";
  const lastAsk = [...run.steps].reverse().find((s) => s.kind === "ask");
  const lastDraft = [...run.steps].reverse().find((s) => s.kind === "draft");
  // While Claude writes, the draft lives in the step (re-sent as it grows);
  // once final, the run's draft holds it, with any edits made on approval.
  const stepEmail = lastDraft && isEmail(lastDraft.data) ? lastDraft.data : undefined;
  const email = stepEmail?.streaming ? stepEmail : isEmail(run.draft) ? run.draft : stepEmail;

  return (
    <>
      <PageHeader
        eyebrow={
          <span className="inline-flex items-center gap-1.5">
            <Bot className="size-3.5" /> Application agent
          </span>
        }
        title={job ? job.title : "Application agent"}
        description={company ? `${company.name} · ${run.channel === "email" ? "applying by email" : "applying on the company's page"}` : undefined}
        actions={
          <ButtonLink to="/applications" variant="secondary">
            My applications
          </ButtonLink>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
        <Card className="p-5 sm:p-6">
          <div className="mb-5 flex items-center justify-between gap-3">
            <h2 className="text-[15px] font-semibold text-ink-950">Live activity</h2>
            <span
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-medium",
                working ? "bg-signal-50 text-signal-800" : "bg-ink-100 text-ink-700",
              )}
            >
              {working ? (
                <LoaderCircle className="size-3.5 animate-spin" />
              ) : (
                <span className={cn("size-2 rounded-full", live ? "bg-signal-500" : "bg-ink-400")} />
              )}
              {STATUS[run.status]}
            </span>
          </div>

          <ol className="relative space-y-5 border-l border-ink-200 pl-6" aria-live="polite">
            {run.steps.map((s) => (
              <StepItem key={s.seq} step={s} shotUrl={isShot(s.data) ? api.agentShotUrl(run.id, s.seq) : undefined}>
                {s === lastAsk && run.status === "needs_input" && (
                  <AskForm
                    ask={s.data as AskData}
                    busy={busy}
                    onAnswer={(value) => act(() => api.answerAgent(run.id, (s.data as AskData).key, value))}
                  />
                )}
                {s === lastDraft && email && (
                  <EmailDraftView
                    key={`${run.status}-${email.streaming ? "w" : "f"}`}
                    draft={email}
                    editable={run.status === "awaiting_approval"}
                    busy={busy}
                    onApprove={(d) => act(() => api.approveAgent(run.id, d))}
                  />
                )}
                {s === lastDraft && isPage(run.draft) && (
                  <PageDraftView
                    draft={run.draft}
                    canApprove={run.status === "awaiting_approval"}
                    cloud={run.cloudBrowser}
                    busy={busy}
                    onApprove={() => act(() => api.approveAgent(run.id))}
                    onCloud={() => act(() => api.browserFillAgent(run.id))}
                  />
                )}
              </StepItem>
            ))}
            {working && (
              <li className="relative text-[13px] text-ink-500">
                <span className="absolute top-0.5 -left-[33px] grid size-4 place-items-center rounded-full bg-white">
                  <LoaderCircle className="size-4 animate-spin text-signal-600" />
                </span>
                {run.status === "browser" ? "MATRIX's browser is working on the company's page…" : "Working…"}
              </li>
            )}
          </ol>

          {run.status === "awaiting_submit" && (
            <SubmitGate
              busy={busy}
              onSubmit={() => act(() => api.browserSubmitAgent(run.id))}
              onSelf={() => act(() => api.browserSelfAgent(run.id))}
            />
          )}

          {run.status === "handoff" && (
            <Handoff run={run} busy={busy} onConfirm={() => act(() => api.confirmAgent(run.id))} />
          )}
          {run.status === "done" && (
            <div className="mt-6 rounded-lg border border-signal-200 bg-signal-50 p-4 text-[13.5px] text-signal-900">
              Your application is recorded as Submitted. Track replies in{" "}
              <Link to="/applications" className="font-semibold underline">
                My applications
              </Link>
              .
            </div>
          )}
          <div ref={bottom} />
        </Card>

        <aside className="space-y-4">
          {job && company && (
            <Card className="p-4">
              <div className="flex items-start gap-3">
                <CompanyLogo company={company} />
                <div className="min-w-0">
                  <Link to={`/jobs/${job.id}`} className="block text-[14px] leading-snug font-semibold text-ink-950 hover:underline">
                    {job.title}
                  </Link>
                  <p className="text-[12.5px] text-ink-500">{company.name}</p>
                </div>
              </div>
              <dl className="mt-4 space-y-2 text-[12.5px]">
                <div className="flex justify-between gap-3">
                  <dt className="text-ink-500">Applying</dt>
                  <dd className="text-right font-medium text-ink-900">
                    {run.channel === "email" ? (isEmail(run.draft) ? `by email to ${run.draft.to}` : "by email") : "on the company's page"}
                  </dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-ink-500">Started</dt>
                  <dd className="font-medium text-ink-900">{formatDateTime(run.createdAt)}</dd>
                </div>
              </dl>
            </Card>
          )}
          <Card className="p-4 text-[12.5px] leading-relaxed text-ink-600">
            <p className="flex items-center gap-1.5 font-semibold text-ink-900">
              <ShieldCheck className="size-4 text-signal-600" /> How the agent works
            </p>
            <ul className="mt-2 list-disc space-y-1 pl-4">
              <li>It only uses facts from your profile, resume and saved answers. If something is missing, it asks.</li>
              <li>Nothing is sent without your approval. You send the email from your own mailbox.</li>
              <li>You can stop it at any time.</li>
            </ul>
          </Card>
          {AGENT_ACTIVE.includes(run.status) && (
            <Button variant="danger" className="w-full" disabled={busy} onClick={() => act(() => api.cancelAgent(run.id)).catch(() => {})}>
              Stop the agent
            </Button>
          )}
        </aside>
      </div>
    </>
  );
}

function StepItem({ step, shotUrl, children }: { step: AgentStep; shotUrl?: string; children?: ReactNode }) {
  const k = KIND[step.kind];
  const Icon = k.icon;
  return (
    <li className="relative animate-fade-up">
      <span className={cn("absolute top-0 -left-[37px] grid size-6 place-items-center rounded-full ring-1", k.tone)}>
        <Icon className="size-3.5" />
      </span>
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-[11px] font-semibold tracking-wide text-ink-400 uppercase">{k.label}</p>
        <time className="shrink-0 text-[11px] text-ink-400 tabular-nums">
          {new Date(step.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
        </time>
      </div>
      <p className="mt-0.5 text-[14px] font-medium text-ink-950">{step.title}</p>
      {step.detail && (
        <p className={cn("mt-0.5 text-[13px] leading-relaxed whitespace-pre-line", step.kind === "think" ? "text-violet-900/80 italic" : "text-ink-600")}>
          {step.detail}
        </p>
      )}
      {step.data && "shotPurged" in step.data && (
        <p className="mt-1 text-[12px] text-ink-400 italic">Screenshot deleted 30 days after this run ended.</p>
      )}
      {shotUrl && (
        <a href={shotUrl} target="_blank" rel="noreferrer" className="mt-2 block overflow-hidden rounded-lg border border-ink-200 bg-ink-50" title="Open the full screenshot">
          <img src={shotUrl} alt={`Screenshot: ${step.title}`} loading="lazy" className="max-h-72 w-full object-cover object-top" />
        </a>
      )}
      {children}
    </li>
  );
}

function AskForm({ ask, busy, onAnswer }: { ask: AskData; busy: boolean; onAnswer: (value: string) => Promise<void> }) {
  const [value, setValue] = useState("");
  const [err, setErr] = useState<string>();
  const submit = async (v: string) => {
    setErr(undefined);
    try {
      await onAnswer(v);
    } catch (e) {
      if (e instanceof ApiError) setErr(e.fields.value ?? e.message);
    }
  };
  if (ask.input === "resume") {
    return (
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <ButtonLink to="/profile" size="sm" variant="secondary">
          Upload resume on profile
        </ButtonLink>
        <Button size="sm" disabled={busy} onClick={() => submit("")}>
          I've uploaded it, continue
        </Button>
        {err && <p className="w-full text-xs text-red-600">{err}</p>}
      </div>
    );
  }
  return (
    <form
      className="mt-3 flex gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (value.trim()) void submit(value);
      }}
    >
      <div className="flex-1">
        <Input autoFocus aria-label={ask.label} value={value} maxLength={1000} onChange={(e) => setValue(e.target.value)} placeholder={ask.label} />
        {err && <p className="mt-1 text-xs text-red-600">{err}</p>}
      </div>
      <Button type="submit" disabled={busy || !value.trim()}>
        Continue
      </Button>
    </form>
  );
}

function EmailDraftView({
  draft,
  editable,
  busy,
  onApprove,
}: {
  draft: EmailDraft;
  editable: boolean;
  busy: boolean;
  onApprove: (d: { subject: string; body: string }) => Promise<void>;
}) {
  const [subject, setSubject] = useState(draft.subject);
  const [body, setBody] = useState(draft.body);
  return (
    <div className="mt-3 overflow-hidden rounded-lg border border-ink-200 bg-white">
      <div className="flex flex-wrap items-center gap-x-2 border-b border-ink-100 bg-ink-50/60 px-3.5 py-2 text-[12.5px] text-ink-600">
        <span>
          To: <span className="font-medium text-ink-900">{draft.to}</span>
        </span>
        <span className="text-ink-400">· resume attached by you</span>
        {draft.ai && (
          <span className="ml-auto inline-flex items-center gap-1 rounded-full bg-signal-50 px-2 py-0.5 text-[11.5px] font-medium text-signal-800">
            <Sparkles className="size-3" /> {draft.streaming ? "Claude is writing…" : "AI-drafted · check before approving"}
          </span>
        )}
      </div>
      {editable && !draft.streaming ? (
        <div className="space-y-3 p-3.5">
          <Field label="Subject" htmlFor="draft-subject">
            <Input id="draft-subject" value={subject} maxLength={200} onChange={(e) => setSubject(e.target.value)} />
          </Field>
          <Field label="Email" htmlFor="draft-body">
            <Textarea id="draft-body" value={body} rows={14} maxLength={5000} onChange={(e) => setBody(e.target.value)} className="font-[inherit] text-[13px]" />
          </Field>
          <Button leftIcon={<ShieldCheck className="size-4" />} disabled={busy || !subject.trim() || !body.trim()} onClick={() => onApprove({ subject, body }).catch(() => {})}>
            Approve this email
          </Button>
        </div>
      ) : (
        <div className="p-3.5">
          <p className="text-[13px] font-semibold text-ink-900">{draft.subject}</p>
          <p className="mt-2 text-[13px] leading-relaxed whitespace-pre-line text-ink-700">
            {draft.body}
            {draft.streaming && <span className="ml-0.5 inline-block h-3.5 w-1.5 animate-pulse bg-signal-500 align-middle" aria-hidden />}
          </p>
        </div>
      )}
    </div>
  );
}

function PageDraftView({
  draft,
  canApprove,
  cloud,
  busy,
  onApprove,
  onCloud,
}: {
  draft: PageDraft;
  canApprove: boolean;
  cloud: boolean;
  busy: boolean;
  onApprove: () => Promise<void>;
  onCloud: () => Promise<void>;
}) {
  return (
    <div className="mt-3 overflow-hidden rounded-lg border border-ink-200 bg-white">
      <dl className="divide-y divide-ink-100 text-[12.5px]">
        {draft.fields.map((f) => (
          <div key={f.label} className="flex items-center justify-between gap-3 px-3.5 py-2">
            <dt className="text-ink-500">{f.label}</dt>
            <dd className="flex min-w-0 items-center gap-2 font-medium text-ink-900">
              <span className="truncate">{f.value}</span>
              <CopyButton text={f.value} label={f.label} />
            </dd>
          </div>
        ))}
      </dl>
      {canApprove && (
        <div className="space-y-2 border-t border-ink-100 p-3.5">
          {cloud ? (
            <>
              <div className="flex flex-wrap gap-2">
                <Button leftIcon={<Bot className="size-4" />} disabled={busy} onClick={() => onCloud().catch(() => {})}>
                  Fill it for me
                </Button>
                <Button variant="secondary" disabled={busy} onClick={() => onApprove().catch(() => {})}>
                  I'll fill it myself
                </Button>
              </div>
              <p className="text-[12px] text-ink-500">
                MATRIX's browser fills the company's form with these answers and shows you a screenshot. It submits only after you approve it.
              </p>
            </>
          ) : (
            <Button leftIcon={<ShieldCheck className="size-4" />} disabled={busy} onClick={() => onApprove().catch(() => {})}>
              Approve and continue
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

function SubmitGate({ busy, onSubmit, onSelf }: { busy: boolean; onSubmit: () => Promise<void>; onSelf: () => Promise<void> }) {
  return (
    <div className="mt-6 rounded-xl border border-amber-200 bg-amber-50/60 p-4">
      <p className="text-[14px] font-semibold text-ink-950">Check the filled form</p>
      <p className="mt-1 text-[13px] text-ink-700">
        Look at the screenshot above. Nothing has been submitted. If every field is right, MATRIX's browser fills the form the same way again and
        presses the company's Submit button, once.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button leftIcon={<ShieldCheck className="size-4" />} disabled={busy} onClick={() => onSubmit().catch(() => {})}>
          Submit it
        </Button>
        <Button variant="secondary" disabled={busy} onClick={() => onSelf().catch(() => {})}>
          I'll do it myself
        </Button>
      </div>
    </div>
  );
}

function Handoff({ run, busy, onConfirm }: { run: Run; busy: boolean; onConfirm: () => Promise<void> }) {
  const d = run.draft;
  return (
    <div className="mt-6 rounded-xl border border-amber-200 bg-amber-50/60 p-4">
      <p className="text-[14px] font-semibold text-ink-950">Your turn</p>
      {isEmail(d) ? (
        <>
          <p className="mt-1 text-[13px] text-ink-700">
            Open the email in your mail app, attach your resume, and press Send. Your mail app can't receive the attachment from
            MATRIX, so download it first.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <ButtonAnchor
              href={`https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(d.to)}&su=${encodeURIComponent(d.subject)}&body=${encodeURIComponent(d.body)}`}
              variant="primary"
              size="sm"
              leftIcon={<Mail className="size-4" />}
            >
              Open in Gmail
            </ButtonAnchor>
            <a
              href={`mailto:${encodeURIComponent(d.to)}?subject=${encodeURIComponent(d.subject)}&body=${encodeURIComponent(d.body)}`}
              className="inline-flex h-8 items-center gap-2 rounded-md border border-ink-200 bg-white px-3 text-[13px] font-medium text-ink-900 hover:bg-ink-50"
            >
              <Mail className="size-4" /> Other mail app
            </a>
            <ButtonAnchor href={api.resumeFileUrl} size="sm" leftIcon={<Download className="size-4" />}>
              Download resume
            </ButtonAnchor>
            <CopyButton text={`${d.subject}\n\n${d.body}`} label="email" withText />
          </div>
        </>
      ) : isPage(d) ? (
        <>
          <p className="mt-1 text-[13px] text-ink-700">
            Open the apply page and click the MATRIX extension to fill the form with the answers above and attach your resume. Each
            field it fills appears here. No extension? Copy the answers instead. Check the page and submit it yourself.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <ButtonAnchor href={d.applyUrl} variant="primary" size="sm" rightIcon={<ExternalLink className="size-3.5" />}>
              Open apply page
            </ButtonAnchor>
            <ButtonAnchor href={api.resumeFileUrl} size="sm" leftIcon={<Download className="size-4" />}>
              Download resume
            </ButtonAnchor>
          </div>
        </>
      ) : null}
      <div className="mt-4 border-t border-amber-200 pt-3">
        <Button disabled={busy} onClick={() => onConfirm().catch(() => {})}>
          {run.channel === "email" ? "I've sent it" : "I've submitted it"}
        </Button>
      </div>
    </div>
  );
}

function CopyButton({ text, label, withText }: { text: string; label: string; withText?: boolean }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      aria-label={`Copy ${label}`}
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 text-ink-400 hover:text-ink-900",
        withText && "h-8 rounded-md border border-ink-200 bg-white px-3 text-[13px] font-medium text-ink-900",
      )}
    >
      <Copy className="size-3.5" />
      {withText && (copied ? "Copied" : "Copy email")}
      {!withText && copied && <span className="text-[11px] text-signal-700">Copied</span>}
    </button>
  );
}
