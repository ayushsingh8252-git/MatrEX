import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router";
import {
  ArrowLeft,
  Bot,
  Brain,
  Check,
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
  RotateCcw,
  ShieldCheck,
  Sparkles,
  TriangleAlert,
} from "lucide-react";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { useAgentRun } from "@/hooks/useAgentRun";
import { useCatalog } from "@/hooks/useCatalog";
import { useAppState } from "@/store/AppState";
import { useStartAgent } from "@/components/jobs/useStartAgent";
import { Card } from "@/components/ui/Card";
import { Button, ButtonAnchor, ButtonLink } from "@/components/ui/Button";
import { Input, Select, Textarea } from "@/components/ui/Form";
import { ErrorState, Skeleton } from "@/components/ui/Feedback";
import { CompanyLogo } from "@/components/ui/CompanyLogo";
import { cn } from "@/lib/cn";
import { TailorSection } from "@/components/applications/TailorSection";
import { CoverLetterSection } from "@/components/applications/CoverLetterSection";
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
  type FormAsk,
  type PageDraft,
  type StepShot,
} from "@/services/api";

/** The application's state (run_state.rs, pipeline_state), in plain words. Confirmed only with the employer's own evidence. */
const PIPELINE: Record<string, string> = {
  MATCHED: "Matched",
  FILLING: "Filling the form",
  APPROVAL_REQUIRED: "Waiting for your approval",
  APPROVED: "Approved",
  CAPTCHA_REQUIRED: "Robot check needed",
  SUBMITTING: "Submitting",
  SUBMITTED_UNCONFIRMED: "Sent, not confirmed",
  SUBMISSION_UNKNOWN: "Not known whether it was sent",
  SUBMITTED_CONFIRMED: "Confirmed by the employer's page",
  LOGIN_REQUIRED: "Sign-in needed",
  ANSWER_REQUIRED: "Answers needed",
  VALIDATION_FAILED: "Form not ready",
  UPLOAD_FAILED: "Resume upload failed",
  SUBMISSION_FAILED: "Not sent",
  FORM_NOT_FOUND: "No form found",
  CANDIDATE_ASSISTED: "Over to you",
  CANCELLED: "Stopped",
  FAILED: "Failed",
};

const KIND: Record<AgentStepKind, { icon: typeof Bot; tone: string }> = {
  think: { icon: Brain, tone: "bg-violet-50 text-violet-700" },
  act: { icon: MousePointerClick, tone: "bg-ink-100 text-ink-700" },
  observe: { icon: Eye, tone: "bg-sky-50 text-sky-700" },
  ask: { icon: CircleHelp, tone: "bg-amber-50 text-amber-800" },
  draft: { icon: FileText, tone: "bg-signal-50 text-signal-800" },
  approval: { icon: ShieldCheck, tone: "bg-amber-50 text-amber-800" },
  done: { icon: CircleCheck, tone: "bg-signal-50 text-signal-800" },
  error: { icon: TriangleAlert, tone: "bg-red-50 text-red-700" },
};

/** Where the run is, in four stages the candidate can follow at a glance. */
const PHASES = ["Prepare", "Your review", "Applying", "Done"] as const;
const PHASE: Record<AgentRunStatus, number> = {
  running: 0,
  needs_input: 0,
  awaiting_approval: 1,
  browser: 2,
  awaiting_submit: 2,
  handoff: 2,
  done: 3,
  cancelled: -1,
  failed: -1,
};
const YOUR_TURN: AgentRunStatus[] = ["needs_input", "awaiting_approval", "awaiting_submit", "handoff"];

const isEmail = (d: Run["draft"] | AgentStep["data"]): d is EmailDraft => !!d && "subject" in d;
const isPage = (d: Run["draft"]): d is PageDraft => !!d && "fields" in d;
const isShot = (d: AgentStep["data"]): d is StepShot => !!d && "shot" in d && d.shot === true;
const gmailUrl = (d: EmailDraft) =>
  `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(d.to)}&su=${encodeURIComponent(d.subject)}&body=${encodeURIComponent(d.body)}`;

export default function AgentRunPage() {
  const { runId } = useParams();
  const { run, error, apply } = useAgentRun(runId);
  const yourTurn = !!run && YOUR_TURN.includes(run.status);
  useDocumentTitle(yourTurn ? "Your turn · Application agent" : "Application agent");
  const { catalog } = useCatalog();
  const { refreshAccount, notify } = useAppState();
  const agent = useStartAgent();
  const [busy, setBusy] = useState(false);

  // keep the tracker in step with the agent
  useEffect(() => {
    if (run?.status) void refreshAccount();
  }, [run?.status, refreshAccount]);

  if (error) return <ErrorState error={new Error(error)} />;
  if (!run) return <Skeleton className="mx-auto h-96 w-full max-w-3xl" />;

  const job = catalog?.jobMap.get(run.jobId);
  const company = job ? catalog?.companyMap.get(job.companyId) : undefined;

  const act = async (fn: () => Promise<Run>) => {
    setBusy(true);
    try {
      const next = await fn();
      apply(next);
      return next;
    } catch (e) {
      notify({ tone: "warning", title: e instanceof ApiError ? e.message : "Something went wrong" });
      throw e;
    } finally {
      setBusy(false);
    }
  };

  const steps = run.steps;
  const lastAsk = [...steps].reverse().find((s) => s.kind === "ask");
  const lastDraft = [...steps].reverse().find((s) => s.kind === "draft");
  const lastShot = [...steps].reverse().find((s) => isShot(s.data));
  const lastApproval = [...steps].reverse().find((s) => s.kind === "approval");
  const latest = steps.at(-1);
  // While the AI writes, the draft lives in the step (re-sent as it grows);
  // once final, the run's draft holds it, with any edits made on approval.
  const stepEmail = lastDraft && isEmail(lastDraft.data) ? lastDraft.data : undefined;
  const email = stepEmail?.streaming ? stepEmail : isEmail(run.draft) ? run.draft : stepEmail;
  const shotUrl = lastShot ? api.agentShotUrl(run.id, lastShot.seq) : undefined;
  const flagged = (lastApproval?.data as { flagged?: string[] } | undefined)?.flagged ?? [];
  const captcha = !!(run.draft as { browser?: { captcha?: boolean } } | undefined)?.browser?.captcha;
  const liveCheck = run.status === "browser" && !!latest?.data && "live" in latest.data && (latest.data as { live?: boolean }).live === true;

  /** Approves the email and opens it in Gmail in one click. */
  const approveAndOpen = async (d: { subject: string; body: string }) => {
    // Open the tab now, while the click still counts, so it isn't blocked.
    const tab = window.open("about:blank", "_blank");
    try {
      const next = await act(() => api.approveAgent(run.id, d));
      const sent = isEmail(next.draft) ? next.draft : { ...email!, ...d };
      if (tab) tab.location.href = gmailUrl(sent);
    } catch {
      tab?.close();
    }
  };

  let now: ReactNode;
  switch (run.status) {
    case "running":
      now = (
        <Panel tone="live" title={latest?.title ?? "Starting…"} subtitle={latest?.detail} spinner>
          {email?.streaming && <EmailPreview draft={email} />}
        </Panel>
      );
      break;
    case "browser":
      now = liveCheck && latest?.title === "Type the code from the picture" ? (
        <Panel tone="turn" title="Type the code from the picture" subtitle="This is MATRIX's browser on the company's form, live. Type the characters you see in the picture and press Send. I press Submit right after.">
          <LiveView runId={run.id} typing />
        </Panel>
      ) : liveCheck ? (
        <Panel tone="turn" title="Tick “I'm not a robot”" subtitle="This is MATRIX's browser on the company's page, live. Click the box below, and any pictures Google asks for. I press Submit as soon as it's accepted.">
          <LiveView runId={run.id} />
        </Panel>
      ) : (
        <Panel tone="live" title={latest?.title ?? "Opening the company's page…"} subtitle="MATRIX's browser is working on the company's page. Nothing is submitted without you." spinner>
          {shotUrl && <Shot url={shotUrl} alt={lastShot!.title} />}
        </Panel>
      );
      break;
    case "needs_input":
      now = lastAsk && (lastAsk.data as AskData).input === "text" && ((lastAsk.data as AskData).all?.length ?? 0) > 1 ? (
        <Panel tone="turn" title={`${(lastAsk.data as AskData).all!.length} details before I can apply`} subtitle="I'll save them to your profile, so I won't ask again.">
          <MultiAskForm
            fields={(lastAsk.data as AskData).all!}
            busy={busy}
            onSave={(answers) => act(() => api.answerAgentMany(run.id, answers)).then(() => {})}
          />
        </Panel>
      ) : lastAsk && (
        <Panel tone="turn" title={lastAsk.title} subtitle={lastAsk.detail ?? "I'll save it to your profile, so I won't ask again."}>
          <AskForm ask={lastAsk.data as AskData} busy={busy} onAnswer={(value) => act(() => api.answerAgent(run.id, (lastAsk.data as AskData).key, value)).then(() => {})} />
        </Panel>
      );
      break;
    case "awaiting_approval":
      now =
        run.channel === "email" && email ? (
          <Panel tone="turn" title="Check your email" subtitle={`It goes to ${email.to}. Edit anything, then approve. Nothing has been sent.`}>
            <EmailEditor key={email.body.length} draft={email} busy={busy} onOpen={approveAndOpen} onApprove={(d) => act(() => api.approveAgent(run.id, d)).then(() => {})} />
            <TailorSection applicationId={run.applicationId} />
          </Panel>
        ) : isPage(run.draft) ? (
          <Panel
            tone="turn"
            title={run.cloudBrowser ? "Ready to fill the company's form" : "Your answers are ready"}
            subtitle={
              run.cloudBrowser
                ? "MATRIX's browser fills it with these answers and shows you a screenshot. It submits only when you say so."
                : "Approve, then open the company's page and fill it with these answers."
            }
          >
            <Answers draft={run.draft} />
            <TailorSection applicationId={run.applicationId} />
            <CoverLetterSection applicationId={run.applicationId} channel="page" />
            <div className="mt-4 flex flex-wrap gap-2">
              {run.cloudBrowser ? (
                <>
                  <Button size="lg" variant="signal" leftIcon={<Bot className="size-4" />} disabled={busy} onClick={() => act(() => api.browserFillAgent(run.id)).catch(() => {})}>
                    Fill it for me
                  </Button>
                  <Button size="lg" variant="secondary" disabled={busy} onClick={() => act(() => api.approveAgent(run.id)).catch(() => {})}>
                    I'll fill it myself
                  </Button>
                </>
              ) : (
                <Button size="lg" variant="signal" leftIcon={<ShieldCheck className="size-4" />} disabled={busy} onClick={() => act(() => api.approveAgent(run.id)).catch(() => {})}>
                  Approve answers
                </Button>
              )}
            </div>
          </Panel>
        ) : null;
      break;
    case "awaiting_submit":
      now = (
        <Panel
          tone="turn"
          title="Check the filled form"
          subtitle={
            captcha
              ? "Nothing has been submitted. The form has an “I'm not a robot” check: after you tap Submit it, you tick it here in a live view, and MATRIX presses Submit once."
              : "Nothing has been submitted. If it looks right, MATRIX presses the company's Submit button once."
          }
        >
          {flagged.length > 0 && (
            <div className="mb-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-[13px] text-amber-900">
              <p className="flex items-center gap-1.5 font-semibold">
                <Sparkles className="size-3.5" /> The AI noticed
              </p>
              <ul className="mt-1 list-disc pl-5">
                {flagged.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
            </div>
          )}
          {shotUrl && <Shot url={shotUrl} alt="The filled form" tall />}
          <div className="mt-4 flex flex-wrap gap-2">
            <Button size="lg" variant="signal" leftIcon={<ShieldCheck className="size-4" />} disabled={busy} onClick={() => act(() => api.browserSubmitAgent(run.id)).catch(() => {})}>
              Submit it
            </Button>
            <Button size="lg" variant="secondary" disabled={busy} onClick={() => act(() => api.browserSelfAgent(run.id)).catch(() => {})}>
              I'll do it myself
            </Button>
          </div>
        </Panel>
      );
      break;
    case "handoff":
      {
        const over = [...steps].reverse().find((s) => s.title === "Over to you");
        const overData = over?.data as { questions?: string[]; asks?: FormAsk[] } | undefined;
        const questions: FormAsk[] = overData?.asks ?? (overData?.questions ?? []).filter((q) => typeof q === "string").map((label) => ({ label, kind: "" }));
        // A copy in the inbox shows the email left, not that the company confirmed anything.
        const reconcile = (received: boolean) =>
          act(() => (received && run.channel === "email" ? api.confirmAgent(run.id) : api.reconcileAgent(run.id, received))).then(() => {});
        now = run.stopCode === "unconfirmed" ? (
          <Reconcile run={run} busy={busy} onAnswer={reconcile} />
        ) : (
          <div className="space-y-4">
            {run.stopCode === "auth_required" && <SignIn url={isPage(run.draft) ? run.draft.applyUrl : undefined} />}
            {questions.length > 0 && run.cloudBrowser && (
              <AnswerOnce questions={questions} busy={busy} onSave={(answers) => act(() => api.retryAgent(run.id, answers)).then(() => {})} />
            )}
            <Handoff run={run} why={questions.length ? undefined : over?.detail} busy={busy} onConfirm={() => act(() => api.confirmAgent(run.id)).then(() => {})} onSend={() => act(() => api.sendAgent(run.id)).then(() => {})} />
          </div>
        );
      }
      break;
    case "done":
      now = (
        <Panel tone="done" title="Application sent" subtitle={[...steps].reverse().find((s) => s.kind === "done")?.detail ?? "It's recorded as Submitted in My applications."}>
          <Proof run={run} busy={busy} onConfirmed={() => act(() => api.reconcileAgent(run.id, true)).then(() => {})} />
          <div className="flex flex-wrap gap-2">
            <ButtonLink to="/jobs" variant="signal" size="lg">
              Find the next job
            </ButtonLink>
            <ButtonLink to="/applications" variant="secondary" size="lg">
              My applications
            </ButtonLink>
          </div>
        </Panel>
      );
      break;
    default:
      now = (
        <Panel tone="stopped" title={run.status === "cancelled" ? "Stopped. Nothing was sent." : (latest?.title ?? "The agent stopped")} subtitle={run.status === "failed" ? latest?.detail : undefined}>
          {job && job.status !== "closed" && (
            <Button variant="secondary" leftIcon={<RotateCcw className="size-4" />} disabled={agent.starting} onClick={() => agent.start(job.id)}>
              Start again
            </Button>
          )}
        </Panel>
      );
  }

  return (
    <div className="mx-auto max-w-3xl">
      <div className="mb-4 flex items-center justify-between gap-3">
        <Link to="/applications" className="inline-flex items-center gap-1.5 text-[13px] text-ink-500 hover:text-ink-900">
          <ArrowLeft className="size-3.5" /> My applications
        </Link>
        {AGENT_ACTIVE.includes(run.status) && (
          <button
            type="button"
            disabled={busy}
            onClick={() => act(() => api.cancelAgent(run.id)).catch(() => {})}
            className="text-[13px] text-ink-500 hover:text-red-600 disabled:opacity-50"
          >
            Stop
          </button>
        )}
      </div>

      <div className="mb-5 flex items-center gap-3">
        {company && <CompanyLogo company={company} />}
        <div className="min-w-0">
          <h1 className="truncate font-serif text-[1.75rem] leading-tight font-normal tracking-[-0.015em] text-ink-950">
            {job ? <Link to={`/jobs/${job.id}`} className="hover:underline">{job.title}</Link> : "Application agent"}
          </h1>
          <p className="text-[13px] text-ink-500">
            {company?.name}
            {company && " · "}
            {run.channel === "email" ? "by email" : "on the company's page"}
            {run.pipelineState && PIPELINE[run.pipelineState] && (
              <span title={run.pipelineState} className="ml-2 rounded-full bg-ink-100 px-2 py-0.5 text-[11px] text-ink-700">
                {PIPELINE[run.pipelineState]}
              </span>
            )}
          </p>
        </div>
      </div>

      <Progress status={run.status} />

      <div className="mt-5">{now}</div>

      <ActivityLog runId={run.id} steps={steps} working={run.status === "running" || run.status === "browser"} />

      <p className="mt-6 flex items-center justify-center gap-1.5 text-center text-[12px] text-ink-400">
        <ShieldCheck className="size-3.5" /> Uses only your profile and saved answers. Nothing is sent without your approval.
      </p>
    </div>
  );
}

/* --------------------------------------------------------------- pieces */

function Progress({ status }: { status: AgentRunStatus }) {
  const at = PHASE[status];
  const turn = YOUR_TURN.includes(status);
  return (
    <ol className="grid grid-cols-4 gap-1.5" aria-label="Progress">
      {PHASES.map((p, i) => {
        const done = at > i || status === "done";
        const current = at === i && status !== "done";
        return (
          <li key={p} aria-current={current ? "step" : undefined}>
            <div
              className={cn(
                "h-1.5 rounded-full transition-colors duration-500",
                done ? "bg-signal-500" : current ? (turn ? "bg-amber-400" : "animate-pulse bg-signal-300") : "bg-ink-200",
              )}
            />
            <p className={cn("mt-1.5 text-[11.5px]", current ? "font-semibold text-ink-900" : "text-ink-400")}>
              {p}
              {current && turn && <span className="ml-1 text-amber-700">· your turn</span>}
            </p>
          </li>
        );
      })}
    </ol>
  );
}

function Panel({
  tone,
  title,
  subtitle,
  spinner,
  children,
}: {
  tone: "live" | "turn" | "done" | "stopped";
  title: string;
  subtitle?: string;
  spinner?: boolean;
  children?: ReactNode;
}) {
  const ring = { live: "border-ink-200", turn: "border-amber-300 ring-4 ring-amber-100", done: "border-signal-300 ring-4 ring-signal-100", stopped: "border-ink-200" }[tone];
  return (
    <Card className={cn("animate-fade-up p-5 sm:p-6", ring)}>
      <div className="flex items-start gap-3">
        <span
          className={cn(
            "grid size-8 shrink-0 place-items-center rounded-full",
            { live: "bg-signal-50 text-signal-700", turn: "bg-amber-100 text-amber-800", done: "bg-signal-500 text-ink-950", stopped: "bg-ink-100 text-ink-500" }[tone],
          )}
        >
          {spinner ? <LoaderCircle className="size-4 animate-spin" /> : tone === "done" ? <Check className="size-4" /> : tone === "turn" ? <CircleHelp className="size-4" /> : <TriangleAlert className="size-4" />}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-[16px] leading-snug font-semibold text-ink-950">{title}</h2>
          {subtitle && <p className="mt-0.5 text-[13.5px] leading-relaxed whitespace-pre-line text-ink-600">{subtitle}</p>}
        </div>
      </div>
      {children && <div className="mt-4">{children}</div>}
    </Card>
  );
}

/** The browser's live frames; a click on the picture is a click on the page. */
function LiveView({ runId, typing }: { runId: string; typing?: boolean }) {
  const [n, setN] = useState(0);
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [dot, setDot] = useState<{ x: number; y: number; id: number }>();
  const img = useRef<HTMLImageElement>(null);
  const next = (delay: number) => {
    const t = setTimeout(() => setN((v) => v + 1), delay);
    return () => clearTimeout(t);
  };
  return (
    <div className="relative overflow-hidden rounded-lg border-2 border-amber-300 bg-ink-50">
      <img
        ref={img}
        src={`${api.agentLiveUrl(runId)}?n=${n}`}
        alt="Live view of MATRIX's browser"
        onLoad={() => next(500)}
        onError={() => next(1200)}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const x = (e.clientX - r.left) / r.width;
          const y = (e.clientY - r.top) / r.height;
          setDot({ x, y, id: Date.now() });
          void api.agentLiveClick(runId, x, y).catch(() => {});
        }}
        className="block min-h-40 w-full cursor-pointer select-none"
        draggable={false}
      />
      {dot && (
        <span
          key={dot.id}
          className="pointer-events-none absolute size-6 -translate-x-1/2 -translate-y-1/2 animate-ping rounded-full bg-amber-400/70"
          style={{ left: `${dot.x * 100}%`, top: `${dot.y * 100}%` }}
        />
      )}
      <span className="absolute top-2 left-2 inline-flex items-center gap-1.5 rounded-full bg-red-600 px-2 py-0.5 text-[11px] font-semibold text-white">
        <span className="size-1.5 animate-pulse rounded-full bg-white" /> LIVE
      </span>
      {typing && (
        <form
          className="flex gap-2 border-t-2 border-amber-300 bg-white p-2.5"
          onSubmit={(e) => {
            e.preventDefault();
            const text = code.trim();
            if (!text) return;
            setSent(true);
            void api.agentLiveType(runId, text).then(() => setCode("")).catch(() => setSent(false));
          }}
        >
          <Input
            aria-label="The characters in the picture"
            placeholder="Characters in the picture"
            value={code}
            maxLength={40}
            autoComplete="off"
            onChange={(e) => {
              setCode(e.target.value);
              setSent(false);
            }}
            className="flex-1"
          />
          <Button type="submit" disabled={!code.trim()}>
            {sent ? "Sent" : "Send"}
          </Button>
        </form>
      )}
    </div>
  );
}

function Shot({ url, alt, tall }: { url: string; alt: string; tall?: boolean }) {
  return (
    <a href={url} target="_blank" rel="noreferrer" title="Open the full screenshot" className="block overflow-hidden rounded-lg border border-ink-200 bg-ink-50">
      <img src={url} alt={`Screenshot: ${alt}`} className={cn("w-full object-cover object-top", tall ? "max-h-[520px]" : "max-h-80")} />
    </a>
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
      <div className="flex flex-wrap items-center gap-2">
        <ButtonLink to="/profile" variant="signal" size="lg">
          Upload resume
        </ButtonLink>
        <Button size="lg" variant="secondary" disabled={busy} onClick={() => submit("")}>
          I've uploaded it, continue
        </Button>
        {err && <p className="w-full text-xs text-red-600">{err}</p>}
      </div>
    );
  }
  return (
    <form
      className="flex gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (value.trim()) void submit(value);
      }}
    >
      <div className="flex-1">
        <Input autoFocus aria-label={ask.label} value={value} maxLength={1000} onChange={(e) => setValue(e.target.value)} placeholder={ask.label} className="h-12" />
        {err && <p className="mt-1 text-xs text-red-600">{err}</p>}
      </div>
      <Button type="submit" size="lg" variant="signal" disabled={busy || !value.trim()}>
        Continue
      </Button>
    </form>
  );
}

function MultiAskForm({
  fields,
  busy,
  onSave,
}: {
  fields: NonNullable<AskData["all"]>;
  busy: boolean;
  onSave: (answers: Record<string, string>) => Promise<void>;
}) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [errs, setErrs] = useState<Record<string, string>>({});
  const ready = fields.every((f) => values[f.key]?.trim());
  return (
    <form
      className="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setErrs({});
        try {
          await onSave(Object.fromEntries(fields.map((f) => [f.key, values[f.key].trim()])));
        } catch (err) {
          if (err instanceof ApiError) setErrs(err.fields);
        }
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        {fields.map((f, i) => (
          <label key={f.key} className="block">
            <span className="text-[12.5px] font-medium text-ink-700">{f.label}</span>
            <Input
              autoFocus={i === 0}
              className="mt-1"
              value={values[f.key] ?? ""}
              maxLength={1000}
              placeholder={f.hint?.replace(/^For example:\s*/i, "") ?? ""}
              onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
            />
            {errs[f.key] && <span className="mt-1 block text-xs text-red-600">{errs[f.key]}</span>}
          </label>
        ))}
      </div>
      <Button type="submit" size="lg" variant="signal" disabled={busy || !ready}>
        Save and continue
      </Button>
    </form>
  );
}

function EmailPreview({ draft }: { draft: EmailDraft }) {
  return (
    <div className="rounded-lg border border-ink-200 bg-white p-4">
      <p className="mb-2 inline-flex items-center gap-1 rounded-full bg-signal-50 px-2 py-0.5 text-[11.5px] font-medium text-signal-800">
        <Sparkles className="size-3" /> {draft.streaming ? "AI is writing…" : "AI-drafted"}
      </p>
      <p className="text-[13.5px] leading-relaxed whitespace-pre-line text-ink-800">
        {draft.body}
        {draft.streaming && <span className="ml-0.5 inline-block h-3.5 w-1.5 animate-pulse bg-signal-500 align-middle" aria-hidden />}
      </p>
    </div>
  );
}

function EmailEditor({
  draft,
  busy,
  onOpen,
  onApprove,
}: {
  draft: EmailDraft;
  busy: boolean;
  onOpen: (d: { subject: string; body: string }) => Promise<void>;
  onApprove: (d: { subject: string; body: string }) => Promise<void>;
}) {
  const [subject, setSubject] = useState(draft.subject);
  const [body, setBody] = useState(draft.body);
  const ok = !busy && subject.trim() && body.trim();
  return (
    <div>
      <div className="overflow-hidden rounded-lg border border-ink-200 bg-white focus-within:border-ink-400">
        <div className="flex items-center gap-2 border-b border-ink-100 px-3.5 py-2 text-[12.5px] text-ink-500">
          <span className="shrink-0">Subject</span>
          <input value={subject} maxLength={200} onChange={(e) => setSubject(e.target.value)} aria-label="Subject" className="min-w-0 flex-1 bg-transparent font-medium text-ink-900 outline-none" />
          {draft.ai && (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-signal-50 px-2 py-0.5 text-[11px] font-medium text-signal-800">
              <Sparkles className="size-3" /> AI-drafted
            </span>
          )}
        </div>
        <Textarea
          aria-label="Email"
          value={body}
          rows={12}
          maxLength={5000}
          onChange={(e) => setBody(e.target.value)}
          className="rounded-none border-0 font-[inherit] text-[13.5px] leading-relaxed shadow-none focus:ring-0"
        />
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button size="lg" variant="signal" leftIcon={<Mail className="size-4" />} disabled={!ok} onClick={() => onOpen({ subject, body }).catch(() => {})}>
          Approve &amp; open Gmail
        </Button>
        <Button size="lg" variant="secondary" disabled={!ok} onClick={() => onApprove({ subject, body }).catch(() => {})}>
          Approve, I'll use another mail app
        </Button>
      </div>
    </div>
  );
}

function Answers({ draft }: { draft: PageDraft }) {
  return (
    <dl className="divide-y divide-ink-100 overflow-hidden rounded-lg border border-ink-200 bg-white text-[13px]">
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
  );
}

/** Submit was pressed (or the email may have left) and nothing proves it arrived: only the candidate can tell. */
function Reconcile({ run, busy, onAnswer }: { run: Run; busy: boolean; onAnswer: (received: boolean) => Promise<void> }) {
  const email = run.channel === "email";
  return (
    <Panel
      tone="turn"
      title={email ? "Did the email go out?" : "Did your application arrive?"}
      subtitle={
        email
          ? "The connection broke while MATRIX was sending it. You're in Cc, so a copy in your inbox means it went out. MATRIX won't send it again until you answer."
          : "MATRIX pressed the company's Submit button, but the page didn't confirm it. Check your email for a confirmation from the company. MATRIX won't submit it again until you answer."
      }
    >
      <div className="flex flex-wrap gap-2">
        <Button size="lg" variant="signal" disabled={busy} leftIcon={<Check className="size-4" />} onClick={() => onAnswer(true).catch(() => {})}>
          {email ? "Yes, it's in my inbox" : "Yes, I got a confirmation"}
        </Button>
        <Button size="lg" variant="secondary" disabled={busy} onClick={() => onAnswer(false).catch(() => {})}>
          No, it didn't go through
        </Button>
      </div>
    </Panel>
  );
}

/** The company's form is behind its own sign-in, which MATRIX never does. */
function SignIn({ url }: { url?: string }) {
  return (
    <Panel tone="turn" title="Sign in on the company's site" subtitle="This company takes applications only after you sign in there. MATRIX never signs in or handles passwords. Sign in yourself, then click the MATRIX extension on that page to fill the form.">
      {url && (
        <ButtonAnchor href={url} size="lg" variant="signal" rightIcon={<ExternalLink className="size-4" />}>
          Open the page and sign in
        </ButtonAnchor>
      )}
    </Panel>
  );
}

/** How MATRIX knows the application was received, or that nobody confirmed it yet. */
function Proof({ run, busy, onConfirmed }: { run: Run; busy: boolean; onConfirmed: () => Promise<void> }) {
  const s = run.submission;
  if (!s) return null;
  if (s.status === "submitted_verified") {
    const quoted = s.evidence?.text && s.evidence.kind !== "candidate_received_confirmation";
    return (
      <div className="mb-4 rounded-lg border border-signal-200 bg-signal-50 p-3 text-[13px] text-signal-900">
        <p className="flex items-center gap-1.5 font-semibold">
          <CircleCheck className="size-3.5" /> Confirmed by the company
        </p>
        <p className="mt-1">
          {quoted ? `Its page said: “${s.evidence!.text}”` : "You received the company's confirmation."}
          {s.evidence?.reference && ` Reference: ${s.evidence.reference}`}
        </p>
      </div>
    );
  }
  if (s.status === "bounced") {
    return (
      <div className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-[13px] text-red-900">
        <p className="font-semibold">The email bounced</p>
        <p className="mt-1">{s.failureReason ?? "The employer's mail server returned it, so the application did not arrive."}</p>
      </div>
    );
  }
  if (s.status === "failed") return null;
  const mail =
    s.deliveryStatus === "delivered"
      ? "The employer's mail server accepted the email. That isn't the company confirming it; that shows when it answers."
      : s.deliveryStatus === "unknown"
        ? "The connection broke while sending, so it may or may not have gone out. Check the copy in your inbox (you're in Cc)."
        : "MATRIX's mail server took the email. That isn't delivery: a bounce would show here, and the company's answer confirms it.";
  return (
    <div className="mb-4 rounded-lg border border-ink-200 bg-ink-50 p-3 text-[13px] text-ink-700">
      <p className="font-semibold">Not confirmed by the company yet</p>
      <p className="mt-1">
        {s.method === "matrix_email" ? mail : "It's recorded as sent on your word."}{" "}
        <button type="button" disabled={busy} onClick={() => onConfirmed().catch(() => {})} className="font-medium text-ink-900 underline disabled:opacity-50">
          The company confirmed it
        </button>
      </p>
    </div>
  );
}

/** One answer, in the shape the form takes: its own choices, a date, a number… */
function AskInput({ ask, value, onChange }: { ask: FormAsk; value: string; onChange: (v: string) => void }) {
  const options = ask.options ?? [];
  if (ask.kind === "consent" || ask.kind === "fact" || (ask.kind === "choice" && options.length > 0)) {
    return (
      <Select aria-label={ask.label} value={value} onChange={(e) => onChange(e.target.value)} className="mt-1">
        <option value="">Choose…</option>
        {(ask.kind === "choice" ? options : ["Yes", "No"]).map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </Select>
    );
  }
  if (ask.kind === "multi" && options.length > 0) {
    const picked = value ? value.split("; ") : [];
    return (
      <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1.5" role="group" aria-label={ask.label}>
        {options.map((o) => (
          <label key={o} className="inline-flex items-center gap-1.5 text-[13px] text-ink-800">
            <input type="checkbox" checked={picked.includes(o)} onChange={(e) => onChange(options.filter((x) => (x === o ? e.target.checked : picked.includes(x))).join("; "))} />
            {o}
          </label>
        ))}
      </div>
    );
  }
  if (ask.kind === "long" || (!ask.kind && (ask.label.length > 60 || /why|describe|tell us|message|reason/i.test(ask.label)))) {
    return <Textarea aria-label={ask.label} rows={3} value={value} maxLength={1000} onChange={(e) => onChange(e.target.value)} className="mt-1" />;
  }
  const type = ask.kind === "date" || ask.kind === "month" ? ask.kind : "text";
  return <Input aria-label={ask.label} type={type} inputMode={ask.kind === "number" ? "decimal" : undefined} value={value} maxLength={1000} onChange={(e) => onChange(e.target.value)} className="mt-1" />;
}

/** The form's required questions MATRIX had no answer for: answered once, saved, and the form is filled again. */
function AnswerOnce({ questions, busy, onSave }: { questions: FormAsk[]; busy: boolean; onSave: (answers: { question: string; answer: string }[]) => Promise<void> }) {
  const [values, setValues] = useState<Record<string, string>>({});
  const filled = questions.filter((q) => (values[q.label] ?? "").trim());
  const consents = questions.some((q) => q.kind === "consent");
  return (
    <Panel
      tone="turn"
      title="Answer the form's questions"
      subtitle={`The company's form asks these, and I don't have your answers yet. Answer them once: I save them for every form that asks, and fill this one again. Nothing is submitted without you.${consents ? " For a consent, answer Yes only if you agree to it." : ""}`}
    >
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          void onSave(filled.map((q) => ({ question: q.label, answer: values[q.label].trim() }))).catch(() => {});
        }}
      >
        {questions.map((q) => (
          <div key={q.label}>
            <span className="text-[13px] font-medium text-ink-800">{q.kind === "consent" ? `Do you agree? “${q.label}”` : q.kind === "fact" ? `Is this true? “${q.label}”` : q.label}</span>
            <AskInput ask={q} value={values[q.label] ?? ""} onChange={(v) => setValues((cur) => ({ ...cur, [q.label]: v }))} />
          </div>
        ))}
        <Button type="submit" variant="signal" disabled={busy || filled.length !== questions.length}>
          Save and fill the form again
        </Button>
      </form>
    </Panel>
  );
}

function Handoff({ run, why, busy, onConfirm, onSend }: { run: Run; why?: string; busy: boolean; onConfirm: () => Promise<void>; onSend: () => Promise<void> }) {
  const d = run.draft;
  const email = isEmail(d);
  return (
    <div className="space-y-4">
    {email && run.canSend && (
      <Panel tone="turn" title="Send it for me" subtitle={`MATRIX emails exactly what you approved to ${d.to}, with your resume attached. It comes from “your name via MATRIX”, with you in Cc, and replies go to you.`}>
        <Button size="sm" variant="signal" disabled={busy} leftIcon={<Mail className="size-3.5" />} onClick={() => onSend().catch(() => {})}>
          Send it for me
        </Button>
      </Panel>
    )}
    <Panel tone="turn" title={email ? (run.canSend ? "Or send it from your mailbox" : "Send it from your mailbox") : "Finish it on the company's page"} subtitle={why}>
      <ol className="space-y-3 text-[13.5px] text-ink-700">
        {email ? (
          <>
            <Numbered n={1}>
              Download your resume.{" "}
              <ButtonAnchor href={api.resumeFileUrl} size="sm" variant="secondary" leftIcon={<Download className="size-3.5" />}>
                Download resume
              </ButtonAnchor>
            </Numbered>
            <Numbered n={2}>
              Open the email, attach the resume and press Send.{" "}
              <span className="inline-flex flex-wrap gap-2">
                <ButtonAnchor href={gmailUrl(d)} size="sm" variant="secondary" leftIcon={<Mail className="size-3.5" />}>
                  Gmail
                </ButtonAnchor>
                <ButtonAnchor href={`mailto:${encodeURIComponent(d.to)}?subject=${encodeURIComponent(d.subject)}&body=${encodeURIComponent(d.body)}`} size="sm" variant="secondary">
                  Other mail app
                </ButtonAnchor>
                <CopyButton text={`${d.subject}\n\n${d.body}`} label="email" withText />
              </span>
            </Numbered>
          </>
        ) : isPage(d) ? (
          <>
            <Numbered n={1}>
              Open the apply page.{" "}
              <ButtonAnchor href={d.applyUrl} size="sm" variant="secondary" rightIcon={<ExternalLink className="size-3.5" />}>
                Open apply page
              </ButtonAnchor>
            </Numbered>
            <Numbered n={2}>Click the MATRIX extension to fill it, or copy the answers below. Attach your resume and submit.</Numbered>
            <li>
              <details className="rounded-lg border border-ink-200 bg-white">
                <summary className="cursor-pointer px-3.5 py-2 text-[13px] font-medium text-ink-900">Your answers</summary>
                <div className="p-2">
                  <Answers draft={d} />
                </div>
              </details>
            </li>
          </>
        ) : null}
        <Numbered n={isPage(d) || email ? 3 : 1}>
          Come back and tell me.{" "}
          <Button size="sm" variant="signal" disabled={busy} onClick={() => onConfirm().catch(() => {})}>
            {run.channel === "email" ? "I've sent it" : "I've submitted it"}
          </Button>
        </Numbered>
      </ol>
    </Panel>
    </div>
  );
}

function Numbered({ n, children }: { n: number; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="grid size-6 shrink-0 place-items-center rounded-full bg-ink-100 text-[12px] font-semibold text-ink-700">{n}</span>
      <div className="flex flex-wrap items-center gap-2 pt-0.5">{children}</div>
    </li>
  );
}

/* ---------------------------------------------------------- activity log */

type Entry = { key: number; step: AgentStep; title: string; detail?: string; shot?: string; filled?: string[] };

/** One line per step; a run of "Filled …" steps becomes one line. */
function entries(runId: string, steps: AgentStep[]): Entry[] {
  const out: Entry[] = [];
  for (const s of steps) {
    const prev = out.at(-1);
    const filled = s.kind === "act" && s.title.startsWith("Filled ");
    if (filled && prev?.filled) {
      prev.filled.push(s.title.slice(7));
      prev.title = `Filled ${prev.filled.length} fields`;
      prev.detail = prev.filled.join(", ");
      continue;
    }
    out.push({
      key: s.seq,
      step: s,
      title: s.title,
      // the draft itself is in the panel above
      detail: s.kind === "draft" ? undefined : s.detail,
      shot: isShot(s.data) ? api.agentShotUrl(runId, s.seq) : undefined,
      filled: filled ? [s.title.slice(7)] : undefined,
    });
  }
  return out;
}

function ActivityLog({ runId, steps, working }: { runId: string; steps: AgentStep[]; working: boolean }) {
  const [all, setAll] = useState(false);
  const list = entries(runId, steps);
  const LIMIT = 5;
  const shown = all || working ? list : list.slice(-LIMIT);
  return (
    <section className="mt-6" aria-label="What the agent did">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-[12px] font-semibold tracking-wide text-ink-400 uppercase">What the agent did</h3>
        {!working && list.length > LIMIT && (
          <button type="button" onClick={() => setAll((v) => !v)} className="text-[12.5px] text-ink-500 hover:text-ink-900">
            {all ? "Show less" : `Show all ${list.length}`}
          </button>
        )}
      </div>
      <ol className="space-y-1" aria-live="polite">
        {shown.map((e) => {
          const k = KIND[e.step.kind];
          const Icon = k.icon;
          return (
            <li key={e.key} className="flex animate-fade-up gap-3 rounded-lg px-2 py-1.5 hover:bg-ink-50">
              <span className={cn("mt-0.5 grid size-5 shrink-0 place-items-center rounded-full", k.tone)}>
                <Icon className="size-3" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-medium text-ink-900">{e.title}</p>
                {e.detail && <p className={cn("text-[12.5px] leading-relaxed text-ink-500", e.step.kind === "think" && "italic")}>{e.detail}</p>}
                {e.step.data && "shotPurged" in e.step.data && <p className="text-[12px] text-ink-400 italic">Screenshot deleted 30 days after this run ended.</p>}
              </div>
              {e.shot && (
                <a href={e.shot} target="_blank" rel="noreferrer" title="Open the screenshot" className="shrink-0 overflow-hidden rounded border border-ink-200">
                  <img src={e.shot} alt={`Screenshot: ${e.title}`} loading="lazy" className="h-12 w-20 object-cover object-top" />
                </a>
              )}
              <time className="shrink-0 pt-0.5 text-[11px] text-ink-400 tabular-nums">
                {new Date(e.step.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
              </time>
            </li>
          );
        })}
      </ol>
    </section>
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
