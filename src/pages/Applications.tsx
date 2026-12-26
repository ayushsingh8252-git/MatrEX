import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { Bot, Check, ExternalLink, Inbox, Info, Search, ShieldCheck, Trash2, X } from "lucide-react";
import type { Application, ApplicationStatus } from "@/types";
import { useCatalog, type Catalog } from "@/hooks/useCatalog";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { useAppState } from "@/store/AppState";
import { APPLICATION_STATUSES, PIPELINE } from "@/data/applications";
import { PageHeader } from "@/components/layout/AppLayout";
import { StatusBadge } from "@/components/applications/StatusBadge";
import { ApplicationPackPanel } from "@/components/applications/ApplicationPackPanel";
import { FollowUpSection } from "@/components/applications/FollowUpSection";
import { api, ApiError, AGENT_ACTIVE, type AgentRun, type ApplicationPack } from "@/services/api";
import { useStartAgent } from "@/components/jobs/useStartAgent";
import { CompanyLogo } from "@/components/ui/CompanyLogo";
import { Button, ButtonAnchor, ButtonLink } from "@/components/ui/Button";
import { Input, Select } from "@/components/ui/Form";
import { Card } from "@/components/ui/Card";
import { Badge, DemoBadge } from "@/components/ui/Badge";
import { EmptyState, ErrorState, Notice, Skeleton } from "@/components/ui/Feedback";
import { Modal } from "@/components/ui/Modal";
import { formatDate, formatDateTime, formatRelative } from "@/lib/date";
import { formatSalary } from "@/lib/format";
import { cn } from "@/lib/cn";

type SortKey = "updated" | "applied" | "company";

export default function Applications() {
  useDocumentTitle("My applications");
  const { applications } = useAppState();
  const { catalog, loading, error, reload } = useCatalog();
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<SortKey>("updated");
  const status = (params.get("status") as ApplicationStatus | null) ?? "all";
  const focus = params.get("focus");
  const [selectedId, setSelectedId] = useState<string | null>(focus);
  const [isDesktop, setIsDesktop] = useState(() => window.matchMedia("(min-width: 1024px)").matches);

  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1024px)");
    const on = () => setIsDesktop(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);

  useEffect(() => {
    if (focus) setSelectedId(focus);
  }, [focus]);

  const setStatus = (s: ApplicationStatus | "all") => {
    const next = new URLSearchParams(params);
    if (s === "all") next.delete("status");
    else next.set("status", s);
    next.delete("focus");
    setParams(next, { replace: true });
  };

  const counts = useMemo(() => {
    const m = new Map<string, number>([["all", applications.length]]);
    APPLICATION_STATUSES.forEach((s) => m.set(s, applications.filter((a) => a.status === s).length));
    return m;
  }, [applications]);

  const rows = useMemo(() => {
    if (!catalog) return [];
    const term = q.trim().toLowerCase();
    return applications
      .filter((a) => status === "all" || a.status === status)
      .filter((a) => {
        if (!term) return true;
        const job = catalog.jobMap.get(a.jobId);
        const company = catalog.companyMap.get(a.companyId);
        return `${job?.title} ${company?.name}`.toLowerCase().includes(term);
      })
      .sort((a, b) => {
        if (sort === "applied") return (b.appliedAt ?? "").localeCompare(a.appliedAt ?? "");
        if (sort === "company")
          return (catalog.companyMap.get(a.companyId)?.name ?? "").localeCompare(catalog.companyMap.get(b.companyId)?.name ?? "");
        return b.updatedAt.localeCompare(a.updatedAt);
      });
  }, [applications, catalog, q, status, sort]);

  // desktop: keep the side panel in sync with the visible list (fallback to first row);
  // mobile: show whatever the user tapped in a modal.
  const selected = isDesktop
    ? (rows.find((a) => a.id === selectedId) ?? rows[0])
    : applications.find((a) => a.id === selectedId);

  return (
    <>
      <PageHeader
        title="My applications"
        description="Every role you're pursuing, and what happened when."
        actions={<ButtonLink to="/jobs" variant="secondary">Find more roles</ButtonLink>}
      />

      <p className="mb-5 flex items-start gap-2 text-[13px] text-ink-600">
        <ShieldCheck className="mt-0.5 size-4 shrink-0 text-signal-600" />
        <span>
          MATRIX sends an application only after you approve it. Only <strong className="font-semibold text-ink-900">Received</strong> means the employer confirmed it arrived.
        </span>
      </p>

      {/* status tabs */}
      <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
        <div role="tablist" aria-label="Filter by status" className="flex w-max gap-1 rounded-xl border border-ink-200 bg-white p-1 shadow-card">
          {/* only statuses that hold something, so a phone shows them without scrolling */}
          {(["all", ...APPLICATION_STATUSES] as const).filter((s) => s === "all" || s === status || (counts.get(s) ?? 0) > 0).map((s) => (
            <button
              key={s}
              role="tab"
              aria-selected={status === s}
              onClick={() => setStatus(s)}
              className={cn(
                "inline-flex min-h-9 items-center gap-1.5 rounded-lg px-3 py-1.5 text-[13px] font-medium whitespace-nowrap transition",
                status === s ? "bg-ink-950 text-white" : "text-ink-600 hover:bg-ink-50 hover:text-ink-950",
              )}
            >
              {s === "all" ? "All" : s}
              <span className={cn("rounded px-1 text-[12px] tabular-nums", status === s ? "bg-white/15" : "bg-ink-100 text-ink-500")}>
                {counts.get(s) ?? 0}
              </span>
            </button>
          ))}
        </div>
      </div>

      <div className="mt-4 flex flex-col gap-2 sm:flex-row">
        <div className="flex-1">
          <Input icon={<Search className="size-4" />} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by job title or company" aria-label="Search applications" />
        </div>
        <Select value={sort} onChange={(e) => setSort(e.target.value as SortKey)} aria-label="Sort applications" className="sm:w-52">
          <option value="updated">Recently updated</option>
          <option value="applied">Applied date</option>
          <option value="company">Company A → Z</option>
        </Select>
      </div>

      <div className="mt-5 grid grid-cols-1 gap-6 lg:grid-cols-[1fr_400px]">
        <section>
          {error ? (
            <ErrorState error={error} onRetry={reload} />
          ) : loading || !catalog ? (
            <div className="space-y-2">
              {Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-[76px] w-full rounded-xl" />)}
            </div>
          ) : rows.length === 0 ? (
            <EmptyState
              icon={<Inbox className="size-5" />}
              title={applications.length ? "No applications match" : "No applications yet"}
              description={
                applications.length
                  ? "Try another status or clear your search."
                  : "Use “Prepare” on any job to start an application workspace."
              }
              action={
                applications.length ? (
                  <Button variant="secondary" onClick={() => { setQ(""); setStatus("all"); }}>
                    Clear filters
                  </Button>
                ) : (
                  <ButtonLink to="/jobs">Discover jobs</ButtonLink>
                )
              }
            />
          ) : (
            <Card className="divide-y divide-ink-100 overflow-hidden">
              {rows.map((a) => (
                <Row key={a.id} app={a} catalog={catalog} active={selected?.id === a.id} onSelect={() => setSelectedId(a.id)} />
              ))}
            </Card>
          )}
        </section>

        {isDesktop && (
          <aside className="lg:sticky lg:top-24 lg:self-start">
            {selected && catalog ? (
              <Card className="overflow-hidden">
                <ApplicationDetail app={selected} catalog={catalog} />
              </Card>
            ) : (
              <EmptyState title="Select an application" description="Details and timeline appear here." />
            )}
          </aside>
        )}
      </div>

      {!isDesktop && selected && catalog && (
        <Modal open onClose={() => setSelectedId(null)} title="Application" className="max-w-xl">
          <div className="-mx-5 -my-4">
            <ApplicationDetail app={selected} catalog={catalog} />
          </div>
        </Modal>
      )}
    </>
  );
}

function Row({ app, catalog, active, onSelect }: { app: Application; catalog: Catalog; active: boolean; onSelect: () => void }) {
  const job = catalog.jobMap.get(app.jobId);
  const company = catalog.companyMap.get(app.companyId);
  if (!job || !company) return null;
  return (
    <button
      onClick={onSelect}
      className={cn(
        "flex w-full items-center gap-4 px-4 py-3.5 text-left transition sm:px-5",
        active ? "bg-ink-50" : "hover:bg-ink-50/60",
      )}
      aria-current={active ? "true" : undefined}
    >
      <span className={cn("h-10 w-0.5 shrink-0 rounded-full", active ? "bg-signal-500" : "bg-transparent")} />
      <CompanyLogo company={company} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[14px] font-semibold text-ink-950">{job.title}</p>
        <p className="truncate text-[13px] text-ink-500">
          {company.name} · {app.appliedAt ? `Applied ${formatDate(app.appliedAt)}` : `Created ${formatDate(app.createdAt)}`}
        </p>
      </div>
      <div className="hidden flex-col items-end gap-1 sm:flex">
        <StatusBadge status={app.status} />
        <DeliveryBadge delivery={app.delivery} />
        <span className="text-[12px] text-ink-400">Updated {formatRelative(app.updatedAt)}</span>
      </div>
      <div className="sm:hidden">
        <StatusBadge status={app.status} />
      </div>
    </button>
  );
}

function ApplicationDetail({ app, catalog }: { app: Application; catalog: Catalog }) {
  const { setApplicationStatus, removeApplication, notify } = useAppState();
  const [approveOpen, setApproveOpen] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [pack, setPack] = useState<ApplicationPack>();
  const [packError, setPackError] = useState<string>();
  const [lastRun, setLastRun] = useState<AgentRun>();
  const agent = useStartAgent();
  useEffect(() => {
    let live = true;
    setLastRun(undefined);
    api
      .latestAgentRun(app.id)
      .then((r) => live && setLastRun(r))
      .catch(() => {}); // no run yet
    return () => {
      live = false;
    };
  }, [app.id, app.status]);
  // The package only matters until the candidate has applied.
  const showPack = app.status === "Prepared" || app.status === "Awaiting Approval";
  useEffect(() => {
    if (!showPack) return;
    let live = true;
    setPack(undefined);
    setPackError(undefined);
    api
      .getApplicationPack(app.id)
      .then((p) => live && setPack(p))
      .catch((e) => live && setPackError(e instanceof ApiError ? e.message : "Could not load the application package."));
    return () => {
      live = false;
    };
  }, [app.id, showPack]);
  const job = catalog.jobMap.get(app.jobId);
  const company = catalog.companyMap.get(app.companyId);
  if (!job || !company) return null;

  const stepIndex = app.status === "Rejected" ? -1 : PIPELINE.indexOf(app.status);
  const lastBeforeReject = app.status === "Rejected" ? app.timeline.length - 2 : -1;
  const reachedBeforeReject = lastBeforeReject >= 0 ? PIPELINE.indexOf(app.timeline[lastBeforeReject].status) : -1;

  return (
    <div>
      <div className="border-b border-ink-100 p-5">
        <div className="flex items-start gap-3">
          <CompanyLogo company={company} size="lg" />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={app.status} />
              <DeliveryBadge delivery={app.delivery} />
              {app.isDemo && <DemoBadge />}
            </div>
            <Link to={`/jobs/${job.id}`} className="mt-1.5 block text-[16px] leading-snug font-semibold text-ink-950 hover:underline">
              {job.title}
            </Link>
            <Link to={`/companies/${company.id}`} className="text-[13px] text-ink-500 hover:text-ink-900">
              {company.name}
            </Link>
          </div>
        </div>

        {/* stepper: six bars, and one readable line instead of six squeezed labels */}
        <ol className="mt-5 grid grid-cols-6 gap-1" aria-label="Pipeline progress">
          {PIPELINE.map((s, i) => {
            const reached = app.status === "Rejected" ? i <= reachedBeforeReject : i <= stepIndex;
            return (
              <li key={s} title={s}>
                <span className={cn("block h-1.5 rounded-full", reached ? (app.status === "Rejected" ? "bg-ink-400" : "bg-signal-500") : "bg-ink-100")} />
                <span className="sr-only">{s}{reached ? " (done)" : ""}</span>
              </li>
            );
          })}
        </ol>
        <p className="mt-2 text-[13px] text-ink-600">
          {app.status === "Rejected" ? (
            "Closed: this one isn't going ahead."
          ) : (
            <>
              Step {stepIndex + 1} of {PIPELINE.length}: <span className="font-medium text-ink-900">{app.status}</span>
              {stepIndex + 1 < PIPELINE.length && <span className="text-ink-500"> · next, {PIPELINE[stepIndex + 1]}</span>}
            </>
          )}
        </p>
      </div>

      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 border-b border-ink-100 p-5 text-[13px]">
        <Item label="Created">{formatDate(app.createdAt)}</Item>
        <Item label="Applied">{app.appliedAt ? formatDate(app.appliedAt) : "—"}</Item>
        <Item label="Location">{job.location}</Item>
        <Item label="Salary">{formatSalary(job.salary)}</Item>
      </dl>

      {showPack && <ApplicationPackPanel pack={pack} error={packError} />}

      <FollowUpSection app={app} />

      {/* actions */}
      <div className="space-y-2 border-b border-ink-100 p-5">
        {lastRun && AGENT_ACTIVE.includes(lastRun.status) ? (
          <ButtonLink to={`/agent/${lastRun.id}`} variant="signal" className="w-full">
            <Bot className="size-4" /> Continue with the agent
          </ButtonLink>
        ) : (
          showPack &&
          job.status !== "closed" && (
            <Button variant="signal" className="w-full" leftIcon={<Bot className="size-4" />} disabled={agent.starting} onClick={() => agent.start(job.id)}>
              Apply with MATRIX
            </Button>
          )
        )}
        {lastRun && !AGENT_ACTIVE.includes(lastRun.status) && (
          <Link to={`/agent/${lastRun.id}`} className="block text-center text-[13px] text-ink-500 hover:text-ink-900">
            See what the agent did
          </Link>
        )}
        {app.status === "Prepared" && (
          <Button
            className="w-full"
            variant="secondary"
            disabled={!pack?.ready}
            title={pack && !pack.ready ? `Still needed: ${pack.missing.join(", ")}` : undefined}
            onClick={async () => {
              if (await setApplicationStatus(app.id, "Awaiting Approval"))
                notify({ title: "Moved to Awaiting Approval", description: "Review the package and approve when ready." });
            }}
          >
            Mark package ready for review
          </Button>
        )}
        {app.status === "Awaiting Approval" && (
          <Button className="w-full" leftIcon={<ShieldCheck className="size-4" />} onClick={() => setApproveOpen(true)}>
            Review & approve
          </Button>
        )}
        <div className="flex gap-2">
          <Select
            aria-label="Update status"
            value={app.status}
            onChange={async (e) => {
              const s = e.target.value as ApplicationStatus;
              if (await setApplicationStatus(app.id, s, `Status updated manually to “${s}”.`))
                notify({ tone: "success", title: `Status updated to ${s}` });
            }}
            className="h-9 flex-1 text-[13px]"
          >
            {APPLICATION_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </Select>
          <ButtonAnchor href={job.sourceUrl} size="sm" className="h-9" rightIcon={<ExternalLink className="size-3.5" />}>
            Career page
          </ButtonAnchor>
        </div>
        {confirmRemove ? (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-800">
            Remove from tracker?
            <span className="flex gap-1.5">
              <Button size="sm" variant="secondary" onClick={() => setConfirmRemove(false)}>
                <X className="size-3.5" />
              </Button>
              <Button
                size="sm"
                variant="danger"
                onClick={async () => {
                  if (await removeApplication(app.id)) notify({ title: "Removed from tracker", description: job.title });
                }}
              >
                <Check className="size-3.5" /> Remove
              </Button>
            </span>
          </div>
        ) : (
          <button onClick={() => setConfirmRemove(true)} className="inline-flex items-center gap-1.5 text-[13px] text-ink-500 hover:text-red-600">
            <Trash2 className="size-3.5" /> Remove from tracker
          </button>
        )}
      </div>

      {/* timeline */}
      <div className="p-5">
        <h2 className="text-[14px] font-semibold text-ink-950">Timeline</h2>
        <ol className="relative mt-4 space-y-4 border-l border-ink-200 pl-5">
          {[...app.timeline].reverse().map((e, i) => (
            <li key={`${e.status}-${e.at}`} className="relative">
              <span
                className={cn(
                  "absolute top-1 -left-[25px] size-2.5 rounded-full border-2 border-white",
                  i === 0 ? (e.status === "Rejected" ? "bg-red-500" : "bg-signal-500") : "bg-ink-300",
                )}
              />
              <div className="flex items-center justify-between gap-2">
                <p className="text-[13px] font-medium text-ink-900">{e.status}</p>
                <time className="text-[12px] text-ink-400">{formatDateTime(e.at)}</time>
              </div>
              <p className="mt-0.5 text-[13px] text-ink-500">{e.note}</p>
            </li>
          ))}
        </ol>
      </div>

      <Modal
        open={approveOpen}
        onClose={() => setApproveOpen(false)}
        title="Approve application"
        description={`${job.title} · ${company.name}`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setApproveOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={async () => {
                setApproveOpen(false);
                if (await setApplicationStatus(app.id, "Submitted", "You marked this as applied on the official career page."))
                  notify({ tone: "success", title: "Marked as submitted", description: "Tracked in your pipeline. MATRIX did not send anything." });
              }}
            >
              I applied myself — mark submitted
            </Button>
          </>
        }
      >
        <div className="space-y-4 text-[14px] leading-relaxed text-ink-600">
          <Notice icon={<Info className="size-4" />}>
            Use this if you applied on your own. To have the Application Agent fill the form for you, use Apply with MATRIX — it
            waits for your approval before anything is submitted.
          </Notice>
          <p>To apply now, open the company's official career page, find the role and submit your application there. Then mark it as submitted to keep tracking it here.</p>
          <ButtonAnchor href={job.sourceUrl} className="w-full" rightIcon={<ExternalLink className="size-3.5" />}>
            Open {company.name} career page
          </ButtonAnchor>
        </div>
      </Modal>
    </div>
  );
}

function Item({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-ink-500">{label}</dt>
      <dd className="mt-0.5 font-medium text-ink-900">{children}</dd>
    </div>
  );
}

/** What MATRIX can prove it sent: never "received" without evidence. */
const DELIVERY = {
  submitting: { label: "Sending", tone: "sky", title: "MATRIX is sending it now." },
  submitted_unverified: { label: "Sent, not confirmed", tone: "amber", title: "It left MATRIX, but there is no proof yet that the employer received it." },
  outcome_unknown: { label: "Not known if sent", tone: "amber", title: "MATRIX lost track right after sending, so it can't tell whether it left. It won't send it again: check your inbox or the company's site." },
  submitted_verified: { label: "Received", tone: "signal", title: "The employer's site or the candidate confirmed it was received." },
  failed: { label: "Send failed", tone: "red", title: "It was not sent. Nothing reached the employer from this attempt." },
  bounced: { label: "Bounced", tone: "red", title: "The employer's mail server returned the email: it did not arrive." },
} as const;

function DeliveryBadge({ delivery }: { delivery?: Application["delivery"] }) {
  if (!delivery) return null;
  const d = DELIVERY[delivery];
  return (
    <Badge tone={d.tone} dot title={d.title}>
      {d.label}
    </Badge>
  );
}
