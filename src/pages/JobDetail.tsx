import { Link, useNavigate, useParams } from "react-router";
import {
  ArrowLeft,
  Bookmark,
  Bot,
  BookmarkCheck,
  Briefcase,
  Building2,
  Check,
  Clock,
  ExternalLink,
  FileSearch,
  IndianRupee,
  Info,
  MapPin,
  Minus,
  Sparkles,
} from "lucide-react";
import { useCatalog } from "@/hooks/useCatalog";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { useAppState } from "@/store/AppState";
import { usePrepareApplication } from "@/components/jobs/usePrepareApplication";
import { useStartAgent } from "@/components/jobs/useStartAgent";
import { JobCard } from "@/components/jobs/JobCard";
import { Card, CardHeader } from "@/components/ui/Card";
import { CompanyLogo } from "@/components/ui/CompanyLogo";
import { Badge, SourceBadge } from "@/components/ui/Badge";
import { MatchRing } from "@/components/ui/MatchRing";
import { Button, ButtonAnchor, ButtonLink } from "@/components/ui/Button";
import { EmptyState, ErrorState, Notice, Skeleton } from "@/components/ui/Feedback";
import { StatusBadge } from "@/components/applications/StatusBadge";
import { formatExperience, formatSalary, hostname } from "@/lib/format";
import { formatDateTime, formatRelative } from "@/lib/date";
import { cn } from "@/lib/cn";
import { useImpressions } from "@/hooks/useImpressions";
import { NewBadge } from "@/components/ui/NewBadge";
import { SalaryInsightLine } from "@/components/insights/SalaryInsightLine";

export default function JobDetail() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const { catalog, loading, error, reload } = useCatalog();
  const { savedJobIds, toggleSaved, applicationForJob } = useAppState();
  const prepare = usePrepareApplication();
  const agent = useStartAgent();

  const job = catalog?.jobMap.get(id);
  useDocumentTitle(job?.title ?? "Job");
  useImpressions(job ? [job.id] : [], "detail", "opened");

  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (loading || !catalog) return <DetailSkeleton />;
  if (!job)
    return (
      <EmptyState
        icon={<FileSearch className="size-5" />}
        title="This job could not be found"
        description="It may have been removed from the demo dataset."
        action={<ButtonLink to="/jobs">Back to Discover Jobs</ButtonLink>}
      />
    );

  const company = catalog.companyMap.get(job.companyId)!;
  // an employer MATRIX knows only from a link this candidate pasted (Apply Anywhere)
  const ownEmployer = job.verification === "external" && !company.industry;
  const match = catalog.matches.get(job.id)!;
  const app = applicationForJob(job.id);
  const saved = savedJobIds.includes(job.id);
  const similar = catalog.jobs
    .filter((j) => j.id !== job.id && j.status === "open" && (j.category === job.category || j.companyId === job.companyId))
    .sort((a, b) => (catalog.matches.get(b.id)?.score ?? 0) - (catalog.matches.get(a.id)?.score ?? 0))
    .slice(0, 2);
  // what the phone's sticky bar offers: the next step on this job, if there is one
  const canApply = job.status !== "closed" && (!app || app.status === "Prepared" || app.status === "Awaiting Approval");

  return (
    <>
    <div className={cn("animate-fade-up", canApply && "max-lg:pb-20")}>
      <button onClick={() => navigate(-1)} className="mb-5 inline-flex items-center gap-1.5 text-[13px] text-ink-500 hover:text-ink-900">
        <ArrowLeft className="size-4" /> Back
      </button>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_340px]">
        <div className="space-y-6">
          <Card className="overflow-hidden">
            <div className="relative border-b border-ink-100 bg-ink-50/60 p-6">
              <div className="absolute inset-0 bg-dots opacity-40" />
              <div className="relative flex flex-col gap-5 sm:flex-row sm:items-start">
                <CompanyLogo company={company} size="lg" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link to={`/companies/${company.id}`} className="text-[14px] font-medium text-ink-600 hover:text-ink-950">
                      {company.name}
                    </Link>
                    <SourceBadge verification={job.verification} />
                    {job.status === "closed" && <Badge>Closed</Badge>}
                  </div>
                  <h1 className="mt-1.5 font-serif text-[2rem] leading-[1.05] font-normal tracking-[-0.02em] text-balance text-ink-950 sm:text-[2.5rem]">{job.title}</h1>
                  <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-[14px] text-ink-600">
                    <span className="inline-flex items-center gap-1.5"><MapPin className="size-4 text-ink-400" />{job.location}</span>
                    <span className="inline-flex items-center gap-1.5"><Building2 className="size-4 text-ink-400" />{job.workMode} · {job.type}</span>
                    <span className="inline-flex items-center gap-1.5"><Briefcase className="size-4 text-ink-400" />{formatExperience(job.experience)}</span>
                    <span className="inline-flex items-center gap-1.5"><IndianRupee className="size-4 text-ink-400" />{formatSalary(job.salary)}</span>
                    <span className="inline-flex items-center gap-1.5"><Clock className="size-4 text-ink-400" />Posted {formatRelative(job.postedAt)}</span>
                  </div>
                </div>
              </div>
            </div>

            <div className="space-y-7 p-6">
              {job.status === "closed" ? (
                <Notice icon={<Info className="size-4" />}>
                  This listing is <strong className="font-semibold">no longer published</strong> on {company.name}'s careers
                  source. It is kept here because it is in your tracker or saved jobs.
                </Notice>
              ) : job.verification === "demo" ? (
                <Notice icon={<Info className="size-4" />}>
                  This is a <strong className="font-semibold">simulated listing</strong> for the demo. Check{" "}
                  <a href={job.sourceUrl} target="_blank" rel="noopener noreferrer" className="font-medium underline underline-offset-2">
                    {company.name}'s official career page
                  </a>{" "}
                  for real openings.
                </Notice>
              ) : (
                <Notice icon={<Info className="size-4" />}>
                  Read from{" "}
                  <a href={job.sourceUrl} target="_blank" rel="noopener noreferrer" className="font-medium underline underline-offset-2">
                    {company.name}'s official listing
                  </a>
                  . MATRIX shows a summary; check the full description and apply there.
                </Notice>
              )}

              <section>
                <h2 className="text-[15px] font-semibold text-ink-950">About the role</h2>
                <p className="mt-2 text-[15px] leading-relaxed text-ink-600">{job.summary}</p>
              </section>

              {job.responsibilities.length > 0 && (
                <section>
                  <h2 className="text-[15px] font-semibold text-ink-950">
                    {job.verification === "live" ? "From the listing" : "What you'll do"}
                  </h2>
                  <ul className="mt-3 space-y-2">
                    {job.responsibilities.map((r) => (
                      <li key={r} className="flex gap-2.5 text-[15px] text-ink-600">
                        <span className="mt-2 size-1.5 shrink-0 rounded-full bg-ink-300" />
                        {r}
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {job.skills.length > 0 && (
              <section>
                <h2 className="text-[15px] font-semibold text-ink-950">
                  {job.verification === "live" ? "Skills mentioned" : "Required skills"}
                </h2>
                <div className="mt-3 flex flex-wrap gap-2">
                  {job.skills.map((s) => {
                    const hit = match.matchedSkills.includes(s);
                    return (
                      <span
                        key={s}
                        className={cn(
                          "inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[13px]",
                          hit ? "bg-signal-50 text-signal-800 ring-1 ring-signal-200 ring-inset" : "bg-ink-50 text-ink-600 ring-1 ring-ink-200 ring-inset",
                        )}
                      >
                        {hit ? <Check className="size-3.5" /> : <Minus className="size-3.5 text-ink-400" />}
                        {s}
                      </span>
                    );
                  })}
                </div>
              </section>
              )}
            </div>
          </Card>

          {similar.length > 0 && (
            <section>
              <h2 className="mb-3 text-[15px] font-semibold text-ink-950">Similar roles</h2>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {similar.map((j) => (
                  <JobCard key={j.id} job={j} company={catalog.companyMap.get(j.companyId)!} match={catalog.matches.get(j.id)} variant="compact" />
                ))}
              </div>
            </section>
          )}
        </div>

        {/* sidebar */}
        <aside className="space-y-4 lg:sticky lg:top-24 lg:self-start">
          <Card className="p-5">
            <div className="flex items-center gap-4">
              <MatchRing score={match.score} size={64} />
              <div>
                <p className="flex items-center gap-2 text-[15px] font-semibold text-ink-950">
                  Profile match <NewBadge feature="smarter-matches" />
                </p>
                <p className="text-[13px] text-ink-500">Based on your skills, experience and preferences</p>
              </div>
            </div>
            <dl className="mt-4 space-y-2 border-t border-ink-100 pt-4 text-[13px]">
              <Row
                label="Skills matched"
                value={job.skills.length ? `${match.matchedSkills.length} of ${job.skills.length}` : "None listed"}
                ok={job.skills.length > 0 && match.matchedSkills.length / job.skills.length >= 0.6}
              />
              <Row
                label="Experience"
                value={
                  { within: "Within range", under: "Below range", over: "Above range", unknown: "Not stated" }[match.experienceFit]
                }
                ok={match.experienceFit === "within"}
              />
              <Row label="Location" value={match.locationFit ? "Matches preferences" : "Outside preferences"} ok={match.locationFit} />
              {match.salaryFit && match.salaryFit !== "unknown" && (
                <Row label="Pay" value={match.salaryFit === "ok" ? "Meets your expectation" : "Below your expectation"} ok={match.salaryFit === "ok"} />
              )}
            </dl>
            <SalaryInsightLine jobId={job.id} />
            {match.learned && match.learned.length > 0 && (
              <p className="mt-3 text-[12px] text-ink-500">
                Learned from your activity: {match.learned.join("; ")}.{" "}
                <Link to="/settings#memory" className="underline hover:text-ink-900">
                  Change
                </Link>
              </p>
            )}
            {match.missingSkills.length > 0 && (
              <p className="mt-3 text-[13px] text-ink-500">
                Gaps: <span className="text-ink-700">{match.missingSkills.join(", ")}</span>
              </p>
            )}

            <div className="mt-5 space-y-2">
              {app ? (
                <>
                  <div className="flex items-center justify-between rounded-lg border border-ink-200 bg-ink-50 px-3 py-2 text-[13px]">
                    <span className="text-ink-600">In your tracker</span>
                    <StatusBadge status={app.status} />
                  </div>
                  {(app.status === "Prepared" || app.status === "Awaiting Approval") && job.status !== "closed" && (
                    <Button className="w-full" size="lg" variant="signal" disabled={agent.starting} onClick={() => agent.start(job.id)} leftIcon={<Bot className="size-4" />}>
                      {agent.starting ? "Starting…" : "Continue applying"}
                    </Button>
                  )}
                  <ButtonLink to={`/applications?focus=${app.id}`} className="w-full" variant="secondary">
                    Open application
                  </ButtonLink>
                </>
              ) : (
                <>
                  <Button className="w-full" size="lg" variant="signal" disabled={job.status === "closed" || agent.starting} onClick={() => agent.start(job.id)} leftIcon={<Bot className="size-4" />}>
                    {agent.starting ? "Starting…" : "Apply with MATRIX"}
                  </Button>
                  <Button className="w-full" variant="ghost" size="sm" disabled={job.status === "closed"} onClick={() => prepare(job)} leftIcon={<Sparkles className="size-3.5" />}>
                    Only add to my tracker
                  </Button>
                </>
              )}
              <div className="grid grid-cols-2 gap-2">
                <Button variant="secondary" onClick={() => toggleSaved(job.id)} leftIcon={saved ? <BookmarkCheck className="size-4 text-signal-600" /> : <Bookmark className="size-4" />}>
                  {saved ? "Saved" : "Save"}
                </Button>
                <ButtonAnchor href={job.sourceUrl} rightIcon={<ExternalLink className="size-3.5" />}>
                  Career page
                </ButtonAnchor>
              </div>
            </div>
            <p className="mt-3 text-[12px] leading-relaxed text-ink-500">
              MATRIX fills in the application while you watch. Nothing is sent until you approve it.
            </p>
          </Card>

          <Card>
            <CardHeader title="Source & freshness" />
            <dl className="space-y-2.5 px-5 pt-3 pb-5 text-[13px]">
              <Meta label="Source">
                <a href={job.sourceUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-ink-900 hover:underline">
                  {hostname(job.sourceUrl)} <ExternalLink className="size-3" />
                </a>
              </Meta>
              <Meta label="Posted">{formatDateTime(job.postedAt)}</Meta>
              <Meta label="First discovered">{formatDateTime(job.firstDiscoveredAt)}</Meta>
              <Meta label="Last checked">{formatRelative(job.lastCheckedAt)}</Meta>
              <Meta label="Status">{job.status === "open" ? "Open" : "Closed"}</Meta>
              <Meta label="Verification">
                {job.verification === "live" ? (
                  <span className="font-medium text-signal-700">Live — read from the official source</span>
                ) : (
                  <span className="font-medium text-amber-700">Demo — not verified live</span>
                )}
              </Meta>
            </dl>
          </Card>

          <Card className="p-5">
            <div className="flex items-center gap-3">
              <CompanyLogo company={company} size="sm" />
              <div className="min-w-0">
                <p className="truncate text-[14px] font-semibold text-ink-950">{company.name}</p>
                <p className="text-[12px] text-ink-500">
                  {ownEmployer ? "Named on the job link you added" : `${company.industry} · ${company.city} ${company.presence.toLowerCase()}`}
                </p>
              </div>
            </div>
            {company.description && <p className="mt-3 line-clamp-3 text-[13px] leading-relaxed text-ink-600">{company.description}</p>}
            {!ownEmployer && (
              <ButtonLink to={`/companies/${company.id}`} variant="secondary" size="sm" className="mt-4 w-full">
                View company profile
              </ButtonLink>
            )}
          </Card>
        </aside>
      </div>
    </div>

      {/* outside the animated wrapper, so it is fixed to the screen and not to the page */}
      {canApply && (
        <div className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-30 border-t border-ink-200 bg-white/95 px-4 py-3 backdrop-blur-xl lg:hidden">
          <div className="mx-auto flex max-w-lg items-center gap-3">
            <MatchRing score={match.score} size={40} />
            <p className="min-w-0 flex-1 text-[12px] leading-snug text-ink-500">Nothing is sent until you approve it.</p>
            <Button variant="signal" disabled={agent.starting} onClick={() => agent.start(job.id)} leftIcon={<Bot className="size-4" />}>
              {agent.starting ? "Starting…" : app ? "Continue" : "Apply"}
            </Button>
          </div>
        </div>
      )}
    </>
  );
}

function Row({ label, value, ok }: { label: string; value: string; ok: boolean }) {
  return (
    <div className="flex items-center justify-between">
      <dt className="text-ink-500">{label}</dt>
      <dd className={cn("inline-flex items-center gap-1 font-medium", ok ? "text-signal-700" : "text-amber-700")}>
        {ok ? <Check className="size-3.5" /> : <Minus className="size-3.5" />}
        {value}
      </dd>
    </div>
  );
}

function Meta({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <dt className="text-ink-500">{label}</dt>
      <dd className="text-right text-ink-800">{children}</dd>
    </div>
  );
}

function DetailSkeleton() {
  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_340px]">
      <div className="space-y-4 rounded-xl border border-ink-200 bg-white p-6">
        <Skeleton className="size-14 rounded-xl" />
        <Skeleton className="h-7 w-2/3" />
        <Skeleton className="h-4 w-1/2" />
        <Skeleton className="mt-6 h-24 w-full" />
      </div>
      <div className="space-y-4">
        <Skeleton className="h-64 w-full rounded-xl" />
        <Skeleton className="h-48 w-full rounded-xl" />
      </div>
    </div>
  );
}
