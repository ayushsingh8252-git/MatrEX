import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { AlertTriangle, ArrowRight, Bot, CheckCircle2, ExternalLink, Link2, Loader2, Pencil, RotateCw, ShieldCheck, Trash2 } from "lucide-react";
import { PageHeader } from "@/components/layout/AppLayout";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Badge, SourceBadge, type BadgeTone } from "@/components/ui/Badge";
import { CompanyLogo } from "@/components/ui/CompanyLogo";
import { EmptyState, Notice, Skeleton } from "@/components/ui/Feedback";
import { Field, Input, Textarea } from "@/components/ui/Form";
import { MatchRing } from "@/components/ui/MatchRing";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { refreshMyJobs } from "@/hooks/useCatalog";
import { useAppState } from "@/store/AppState";
import { api, ApiError, type JobLink, type JobLinkDetails, type JobLinkSummary } from "@/services/api";
import { formatRelative } from "@/lib/date";
import { cn } from "@/lib/cn";

/**
 * Apply Anywhere: paste the link of a job on any career page or job board.
 * The API reads it into a job only this candidate sees, and the usual agent
 * prepares, waits for approval, submits and verifies. Everything shown here
 * comes from the API; nothing is assumed.
 */

const METHOD: Record<string, string> = {
  greenhouse_api: "Greenhouse's job board",
  lever_api: "Lever's job board",
  ashby_api: "Ashby's job board",
  workable_api: "Workable's job board",
  smartrecruiters_api: "SmartRecruiters' job board",
  workday_api: "Workday's job board",
  jsonld: "the job data on the page",
  microdata: "the job data on the page",
  page: "the page's headings",
  catalog: "MATRIX's own listings",
  candidate: "what you typed",
};
const CONFIDENCE: Record<string, [string, BadgeTone]> = {
  high: ["Read from the board's own data", "signal"],
  medium: ["Read from the page's job data", "sky"],
  low: ["Guessed from the page: check it", "amber"],
  candidate: ["Details typed by you", "outline"],
};
const MISSING: Record<string, string> = { title: "the job title", company: "the company", description: "a description", location: "the location" };

/** Sites where the candidate signs in themselves; the cloud browser never does. */
const OWN_ACCOUNT = ["Workday", "iCIMS", "AIS Careers"];

function submissionLabel(s: string | null | undefined): [string, BadgeTone] | null {
  switch (s) {
    case "submitted_verified":
      return ["Sent, and the company confirmed it", "signal"];
    case "submitted_unverified":
      return ["Sent, not confirmed by the company", "amber"];
    case "outcome_unknown":
      return ["Not known whether it was sent: check before trying again", "amber"];
    case "submitting":
      return ["Being sent", "sky"];
    case "failed":
    case "bounced":
      return ["Not sent", "red"];
    default:
      return null;
  }
}

function statusBadge(s: JobLinkSummary["status"]): [string, BadgeTone] {
  if (s === "extracting") return ["Reading", "sky"];
  if (s === "ready") return ["Ready", "signal"];
  if (s === "needs_details") return ["Needs details", "amber"];
  return ["Couldn't read", "red"];
}

export default function ApplyAnywhere() {
  useDocumentTitle("Apply Anywhere");
  const [params, setParams] = useSearchParams();
  const selected = params.get("link");
  const [url, setUrl] = useState("");
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [links, setLinks] = useState<JobLinkSummary[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);

  const loadList = useCallback(() => {
    api
      .listJobLinks()
      .then((l) => {
        setLinks(l);
        setListError(null);
      })
      .catch((e) => setListError(e instanceof Error ? e.message : "Couldn't load your links."));
  }, []);
  useEffect(loadList, [loadList]);

  const select = (id: string | null) => {
    const next = new URLSearchParams(params);
    if (id) next.set("link", id);
    else next.delete("link");
    setParams(next, { replace: true });
  };

  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (!url.trim()) return;
    setAdding(true);
    setAddError(null);
    try {
      const link = await api.addJobLink(url.trim());
      setUrl("");
      select(link.id);
      loadList();
    } catch (err) {
      setAddError(err instanceof ApiError ? (err.fields.url ?? err.message) : "Couldn't read that link.");
    } finally {
      setAdding(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="Apply Anywhere"
        description="Paste the link of a job on any company's career page or job board. MATRIX reads it, checks it against your profile and prepares the application. Nothing is sent until you approve it."
      />

      <Card className="p-5">
        <form onSubmit={add} className="flex flex-col gap-3 sm:flex-row">
          <label htmlFor="job-link" className="sr-only">
            Job link
          </label>
          <Input
            id="job-link"
            icon={<Link2 className="size-4" />}
            placeholder="https://jobs.lever.co/company/… or a company's careers page"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            autoComplete="off"
            inputMode="url"
            className="flex-1"
          />
          <Button type="submit" disabled={adding || !url.trim()} leftIcon={adding ? <Loader2 className="size-4 animate-spin" /> : undefined}>
            {adding ? "Checking the link" : "Read this job"}
          </Button>
        </form>
        {addError && (
          <p role="alert" className="mt-2.5 text-[13px] text-red-600">
            {addError}
          </p>
        )}
        <p className="mt-3 text-[12.5px] leading-relaxed text-ink-500">
          Read straight from Greenhouse, Lever, Ashby, Workable, SmartRecruiters and Workday links. Other career pages are read from the job data they publish; when a page
          doesn't say enough, you fill in the rest. MATRIX only opens public web pages, never private or internal addresses.
        </p>
      </Card>

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="min-w-0">
          {selected ? (
            <LinkDetail key={selected} id={selected} onChanged={loadList} onRemoved={() => (select(null), loadList())} />
          ) : (
            <Card className="p-6">
              <EmptyState
                icon={<Link2 className="size-5 text-ink-500" />}
                title="Paste a job link to start"
                description="You'll see what MATRIX read, how well it matches your profile, and whether you've applied there before. Then prepare the application with the agent."
              />
            </Card>
          )}
        </div>
        <aside aria-label="Your job links">
          <h2 className="mb-2.5 text-[13px] font-semibold text-ink-700">Your links</h2>
          {listError && <p className="text-[13px] text-red-600">{listError}</p>}
          {!links && !listError && <Skeleton className="h-24" />}
          {links?.length === 0 && <p className="text-[13px] text-ink-500">Links you paste appear here.</p>}
          <ul className="space-y-1.5">
            {links?.map((l) => {
              const [label, tone] = statusBadge(l.status);
              return (
                <li key={l.id}>
                  <button
                    onClick={() => select(l.id)}
                    className={cn(
                      "w-full rounded-xl border px-3 py-2.5 text-left transition",
                      selected === l.id ? "border-ink-900 bg-white shadow-card" : "border-ink-200 bg-white/60 hover:border-ink-300 hover:bg-white",
                    )}
                  >
                    <span className="block truncate text-[13px] font-medium text-ink-900">{l.title ?? l.url}</span>
                    <span className="mt-1 flex flex-wrap items-center gap-1.5 text-[11.5px] text-ink-500">
                      <Badge tone={tone}>{label}</Badge>
                      {l.applicationStatus && <Badge tone="outline">{l.applicationStatus}</Badge>}
                      <span className="truncate">{l.company ?? l.ats}</span>
                      <span>· {formatRelative(l.updatedAt)}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </aside>
      </div>
    </div>
  );
}

function LinkDetail({ id, onChanged, onRemoved }: { id: string; onChanged: () => void; onRemoved: () => void }) {
  const navigate = useNavigate();
  const { refreshAccount, notify } = useAppState();
  const [link, setLink] = useState<JobLink | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"apply" | "retry" | "remove" | null>(null);
  const [editing, setEditing] = useState(false);

  const load = useCallback(async () => {
    try {
      const l = await api.getJobLink(id);
      setLink(l);
      setError(null);
      return l;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't load this link.");
      return null;
    }
  }, [id]);

  // Poll only while the API is still reading the page.
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      const l = await load();
      if (!alive) return;
      if (l?.status === "extracting") timer = setTimeout(tick, 1500);
      else {
        onChanged();
        if (l?.job) refreshMyJobs();
      }
    };
    tick();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [load, onChanged]);

  if (error) return <Notice icon={<AlertTriangle className="size-4" />}>{error}</Notice>;
  if (!link) return <Skeleton className="h-64" />;

  const retry = async () => {
    setBusy("retry");
    try {
      setLink(await api.retryJobLink(link.id));
      // the effect's poll has stopped; start reading again
      const poll = async () => {
        const l = await load();
        if (l?.status === "extracting") setTimeout(poll, 1500);
        else {
          onChanged();
          if (l?.job) refreshMyJobs();
        }
      };
      setTimeout(poll, 1500);
    } catch (e) {
      notify({ tone: "warning", title: "Couldn't read it again", description: e instanceof Error ? e.message : undefined });
    } finally {
      setBusy(null);
    }
  };

  const apply = async () => {
    setBusy("apply");
    try {
      const r = await api.applyFromLink(link.id);
      refreshMyJobs();
      await refreshAccount();
      navigate(`/agent/${r.runId}`);
    } catch (e) {
      notify({ tone: "warning", title: "Couldn't prepare the application", description: e instanceof Error ? e.message : undefined });
      load();
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    setBusy("remove");
    try {
      await api.removeJobLink(link.id);
      refreshMyJobs();
      onRemoved();
    } catch (e) {
      notify({ tone: "warning", title: "Couldn't remove it", description: e instanceof Error ? e.message : undefined });
      setBusy(null);
    }
  };

  const removeButton = (
    <Button variant="ghost" size="sm" onClick={remove} disabled={busy !== null} leftIcon={<Trash2 className="size-3.5" />}>
      Forget this link
    </Button>
  );

  const sourceLine = (
    <p className="mt-1 truncate text-[12px] text-ink-500">
      <a href={link.url} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 hover:text-ink-800 hover:underline">
        {link.url} <ExternalLink className="size-3" />
      </a>
    </p>
  );

  if (link.status === "extracting") {
    return (
      <Card className="p-6">
        <div className="flex items-center gap-3" role="status">
          <Loader2 className="size-5 animate-spin text-ink-500" />
          <div className="min-w-0">
            <p className="text-[14px] font-medium text-ink-900">Reading the job on {link.ats}…</p>
            {sourceLine}
          </div>
        </div>
      </Card>
    );
  }

  if (editing || (link.status === "needs_details" && link.canEdit)) {
    return (
      <Card className="p-6">
        {link.status === "needs_details" && (
          <Notice className="mb-4" icon={<AlertTriangle className="size-4" />}>
            The page didn't state {link.missing.map((m) => MISSING[m] ?? m).join(", ") || "everything MATRIX needs"}. Check what MATRIX found and fill in the rest. What you type is
            only used for your application.
          </Notice>
        )}
        {sourceLine}
        <DetailsForm
          link={link}
          onCancel={editing ? () => setEditing(false) : undefined}
          onSaved={(l) => {
            setLink(l);
            setEditing(false);
            onChanged();
            refreshMyJobs();
          }}
        />
        <div className="mt-3">{removeButton}</div>
      </Card>
    );
  }

  if (link.status === "failed") {
    return (
      <Card className="p-6">
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 size-5 shrink-0 text-amber-600" />
          <div className="min-w-0 flex-1">
            <p className="text-[14px] font-medium text-ink-900">MATRIX couldn't read this job</p>
            <p className="mt-1 text-[13.5px] text-ink-600">{link.error}</p>
            {sourceLine}
            <div className="mt-4 flex flex-wrap gap-2">
              {link.canRetry && (
                <Button size="sm" variant="secondary" onClick={retry} disabled={busy !== null} leftIcon={<RotateCw className="size-3.5" />}>
                  Try again
                </Button>
              )}
              {link.canEdit && (
                <Button size="sm" variant="secondary" onClick={() => setEditing(true)} leftIcon={<Pencil className="size-3.5" />}>
                  Type the details yourself
                </Button>
              )}
              {removeButton}
            </div>
          </div>
        </div>
      </Card>
    );
  }

  // ready
  const job = link.job;
  const company = link.company;
  if (!job || !company) return <Notice>This link's job is no longer available.</Notice>;
  const [confidence, confidenceTone] = CONFIDENCE[link.confidence ?? ""] ?? ["", "neutral"];
  const sent = submissionLabel(link.application?.submission);
  const ownAccount = OWN_ACCOUNT.includes(link.ats);
  const missing = link.missing.filter((m) => m !== "company" && m !== "title");

  return (
    <Card className="p-6">
      <div className="flex items-start gap-4">
        <CompanyLogo company={company} size="lg" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <SourceBadge verification={job.verification} />
            <Badge tone="outline">{link.ats}</Badge>
            {job.status === "closed" && <Badge tone="red">Closed</Badge>}
          </div>
          <h2 className="mt-2 text-xl font-semibold text-ink-950 text-pretty">{job.title}</h2>
          <p className="text-[14px] text-ink-600">
            {company.name} · {job.location} · {job.workMode} · {job.type}
          </p>
          {sourceLine}
        </div>
        {link.match && <MatchRing score={link.match.score} size={56} />}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2 text-[12.5px] text-ink-500">
        {confidence && <Badge tone={confidenceTone}>{confidence}</Badge>}
        {link.method && <span>Read from {METHOD[link.method] ?? link.method}.</span>}
        {link.canEdit && (
          <Button variant="link" size="sm" onClick={() => setEditing(true)} leftIcon={<Pencil className="size-3" />}>
            Correct the details
          </Button>
        )}
      </div>

      <div className="mt-4 space-y-2.5">
        {link.guess.companyFrom === "link" && link.canEdit && (
          <Notice icon={<AlertTriangle className="size-4" />}>
            The job board doesn't state the employer's name, so “{company.name}” was taken from the link's address. Correct it if it's wrong: it goes into your
            application.
          </Notice>
        )}
        {link.fromCatalog && (
          <Notice tone="signal" icon={<CheckCircle2 className="size-4" />}>
            MATRIX already lists this job from the company's official careers source, so your application uses that listing.
          </Notice>
        )}
        {missing.length > 0 && (
          <Notice tone="ink">The page doesn't state {missing.map((m) => MISSING[m] ?? m).join(" or ")}.</Notice>
        )}
        {link.duplicates.length > 0 && (
          <Notice icon={<AlertTriangle className="size-4" />}>
            You may have applied for this role before:{" "}
            {link.duplicates.map((d, i) => (
              <span key={d.applicationId}>
                {i > 0 && ", "}
                <Link className="font-medium underline" to={`/applications?focus=${d.applicationId}`}>
                  {d.title} at {d.company}
                </Link>{" "}
                ({submissionLabel(d.submission)?.[0] ?? d.status})
              </span>
            ))}
            . Check before you apply again.
          </Notice>
        )}
        {ownAccount && !link.application && (
          <Notice tone="ink" icon={<ShieldCheck className="size-4" />}>
            {link.ats} asks you to sign in with your own account. MATRIX never signs in or handles passwords: it prepares your answers, and the MATRIX extension fills each
            page while you're signed in.
          </Notice>
        )}
      </div>

      {link.match && (link.match.matchedSkills.length > 0 || link.match.missingSkills.length > 0) && (
        <div className="mt-5">
          <h3 className="text-[12.5px] font-semibold tracking-wide text-ink-500 uppercase">Against your profile</h3>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {link.match.matchedSkills.map((s) => (
              <Badge key={s} tone="signal">
                {s}
              </Badge>
            ))}
            {link.match.missingSkills.map((s) => (
              <Badge key={s} tone="outline" title="Asked for by the job, not on your profile">
                {s}
              </Badge>
            ))}
          </div>
        </div>
      )}

      {job.summary && (
        <div className="mt-5">
          <h3 className="text-[12.5px] font-semibold tracking-wide text-ink-500 uppercase">About the role</h3>
          <p className="mt-1.5 text-[13.5px] leading-relaxed text-ink-700">{job.summary}</p>
          {job.responsibilities.length > 0 && (
            <ul className="mt-2 list-disc space-y-1 pl-5 text-[13px] text-ink-600">
              {job.responsibilities.slice(0, 6).map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="mt-6 border-t border-ink-100 pt-5">
        {link.application ? (
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-[13.5px] text-ink-700">
              Your application: <strong>{link.application.status}</strong>
            </span>
            {sent && <Badge tone={sent[1]}>{sent[0]}</Badge>}
            {link.application.runId ? (
              <ButtonLink to={`/agent/${link.application.runId}`} size="sm" rightIcon={<ArrowRight className="size-3.5" />}>
                Open the application
              </ButtonLink>
            ) : (
              <ButtonLink to={`/applications?focus=${link.application.id}`} size="sm" variant="secondary">
                See it in My Applications
              </ButtonLink>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="max-w-lg text-[12.5px] leading-relaxed text-ink-500">
              The agent asks for anything missing, prepares your answers and waits for your approval. It presses Submit only after you approve the filled form, and shows
              “Sent” as confirmed only when the company's page confirms it.
            </p>
            <div className="flex shrink-0 gap-2">
              {removeButton}
              <Button onClick={apply} disabled={busy !== null || job.status === "closed"} leftIcon={busy === "apply" ? <Loader2 className="size-4 animate-spin" /> : <Bot className="size-4" />}>
                Prepare my application
              </Button>
            </div>
          </div>
        )}
      </div>
    </Card>
  );
}

function DetailsForm({ link, onSaved, onCancel }: { link: JobLink; onSaved: (l: JobLink) => void; onCancel?: () => void }) {
  const [form, setForm] = useState<JobLinkDetails>({
    title: link.job?.title ?? link.guess.title ?? "",
    company: link.company?.name ?? link.guess.company ?? "",
    location: link.job && link.job.location !== "Location not stated" ? link.job.location : (link.guess.location ?? ""),
    description: "",
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const set = (k: keyof JobLinkDetails) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErrors({});
    setMessage(null);
    try {
      onSaved(await api.jobLinkDetails(link.id, form));
    } catch (err) {
      if (err instanceof ApiError) {
        setErrors(err.fields);
        if (!Object.keys(err.fields).length) setMessage(err.message);
      } else setMessage("Couldn't save the details.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={save} className="mt-4 grid gap-4 sm:grid-cols-2">
      <Field label="Job title" htmlFor="d-title" error={errors.title}>
        <Input id="d-title" value={form.title} onChange={set("title")} required maxLength={150} />
      </Field>
      <Field label="Company" htmlFor="d-company" error={errors.company}>
        <Input id="d-company" value={form.company} onChange={set("company")} required maxLength={120} />
      </Field>
      <Field label="Location (optional)" htmlFor="d-location" error={errors.location}>
        <Input id="d-location" value={form.location} onChange={set("location")} maxLength={100} />
      </Field>
      <Field
        className="sm:col-span-2"
        label="Description (optional)"
        htmlFor="d-description"
        hint="Leave empty to keep what MATRIX read from the page. It's used to check your skills against the job and to write answers."
        error={errors.description}
      >
        <Textarea id="d-description" rows={5} value={form.description} onChange={set("description")} maxLength={20000} />
      </Field>
      {message && <p className="text-[13px] text-red-600 sm:col-span-2">{message}</p>}
      <div className="flex gap-2 sm:col-span-2">
        <Button type="submit" disabled={saving}>
          {saving ? "Saving" : "Save details"}
        </Button>
        {onCancel && (
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}
