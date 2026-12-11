import { Link } from "react-router";
import { ArrowRight, ArrowUpRight, Briefcase, Building2, CheckCircle2, FileText, Send, Sparkles, UserRound } from "lucide-react";
import type { Activity } from "@/types";
import { useCatalog } from "@/hooks/useCatalog";
import { useAsync } from "@/hooks/useAsync";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { api } from "@/services/api";
import { useAppState } from "@/store/AppState";
import { profileCompletion } from "@/lib/matching";
import { formatRelative } from "@/lib/date";
import { PIPELINE } from "@/data/applications";
import { JobCard, JobCardSkeleton } from "@/components/jobs/JobCard";
import { DiscoveryChart } from "@/components/dashboard/DiscoveryChart";
import { NextStepCard } from "@/components/dashboard/NextStepCard";
import { InsightsCard } from "@/components/insights/InsightsCard";
import { Card, CardHeader } from "@/components/ui/Card";
import { MatchRing } from "@/components/ui/MatchRing";
import { ButtonLink } from "@/components/ui/Button";
import { DemoBadge } from "@/components/ui/Badge";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/Feedback";
import { cn } from "@/lib/cn";
import { DisplayTitle, Kicker } from "@/components/ui/Paper";

const ACTIVITY_ICON: Record<Activity["kind"], typeof Briefcase> = {
  job_discovered: Briefcase,
  application: Send,
  profile_updated: UserRound,
  company_checked: Building2,
};

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

export default function Dashboard() {
  useDocumentTitle("Overview");
  const { candidate, applications, savedJobIds } = useAppState();
  const { catalog, loading, error, reload } = useCatalog();
  const activities = useAsync(api.listActivities, [applications, candidate]);
  const completion = profileCompletion(candidate);
  const firstName = candidate.fullName.split(" ")[0] || "there";

  const open = catalog?.jobs.filter((j) => j.status === "open") ?? [];
  const recommended = catalog
    ? open.filter((j) => (catalog.matches.get(j.id)?.score ?? 0) >= 70).sort((a, b) => catalog.matches.get(b.id)!.score - catalog.matches.get(a.id)!.score)
    : [];
  const fresh = open.filter((j) => Date.now() - new Date(j.postedAt).getTime() <= 7 * 864e5);
  const prepared = applications.filter((a) => a.status === "Prepared" || a.status === "Awaiting Approval");
  const submitted = applications.filter((a) => a.appliedAt);

  const stats = [
    { label: "Recommended jobs", value: recommended.length, hint: "70%+ match with your profile", to: "/jobs?sort=match", icon: Sparkles },
    { label: "New opportunities", value: fresh.length, hint: "posted in the last 7 days", to: "/jobs", icon: Briefcase },
    { label: "Applications prepared", value: prepared.length, hint: `${applications.filter((a) => a.status === "Awaiting Approval").length} awaiting your approval`, to: "/applications", icon: FileText },
    { label: "Applications submitted", value: submitted.length, hint: "marked as submitted by you", to: "/applications", icon: Send },
  ];

  const pipelineCounts = [...PIPELINE, "Rejected" as const].map((s) => ({ status: s, count: applications.filter((a) => a.status === s).length }));
  const maxCount = Math.max(1, ...pipelineCounts.map((p) => p.count));

  return (
    <div className="space-y-6">
      {/* header */}
      <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <Kicker>{new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" })}</Kicker>
          <DisplayTitle className="mt-3">
            {greeting()}, <span className="text-signal-600 italic">{firstName}.</span>
          </DisplayTitle>
          <p className="mt-2.5 text-[15px] text-ink-500">
            {catalog ? (
              <>
                <span className="font-medium text-ink-900">{fresh.length} new openings</span> across{" "}
                {new Set(fresh.map((j) => j.companyId)).size} Gujarat companies this week.
              </>
            ) : (
              "Loading your workspace…"
            )}
          </p>
        </div>

        <Card className="flex items-center gap-4 p-4 lg:w-[380px]">
          <MatchRing score={completion.percent} size={56} />
          <div className="min-w-0 flex-1">
            <p className="text-[14px] font-semibold text-ink-950">Profile {completion.percent}% complete</p>
            <p className="truncate text-[12.5px] text-ink-500">
              {completion.missing.length ? `Add: ${completion.missing.slice(0, 2).join(", ")}` : "Great — your profile is complete"}
            </p>
          </div>
          <ButtonLink to="/profile" variant="secondary" size="sm">
            {completion.missing.length ? "Complete" : "Edit"}
          </ButtonLink>
        </Card>
      </div>

      <NextStepCard />
      <InsightsCard />

      {/* stats */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {stats.map(({ label, value, hint, to, icon: Icon }) => (
          <Link
            key={label}
            to={to}
            className="group rounded-xl border border-ink-200/80 bg-white p-4 shadow-card transition hover:border-ink-300 hover:shadow-lift sm:p-5"
          >
            <div className="flex items-center justify-between">
              <span className="text-[12.5px] font-medium text-ink-500">{label}</span>
              <span className="grid size-7 place-items-center rounded-md bg-ink-50 text-ink-500 ring-1 ring-ink-200 transition group-hover:bg-ink-950 group-hover:text-signal-400 group-hover:ring-ink-950">
                <Icon className="size-3.5" />
              </span>
            </div>
            {catalog ? (
              <p className="mt-3 text-[32px] leading-none font-semibold tracking-tight text-ink-950 tabular-nums">{value}</p>
            ) : (
              <Skeleton className="mt-3 h-8 w-12" />
            )}
            <p className="mt-2 text-[12px] text-ink-500">{hint}</p>
          </Link>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1fr_380px]">
        {/* recommended */}
        <section>
          <div className="mb-3 flex items-end justify-between">
            <div>
              <h2 className="flex items-center gap-2 text-[17px] font-semibold tracking-tight text-ink-950">
                Recommended for you {catalog && !catalog.hasLive && <DemoBadge />}
              </h2>
              <p className="text-[13px] text-ink-500">Ranked by match against your skills, experience and preferences</p>
            </div>
            <ButtonLink to="/jobs?sort=match" variant="ghost" size="sm" rightIcon={<ArrowRight className="size-3.5" />}>
              See all
            </ButtonLink>
          </div>
          {error ? (
            <ErrorState error={error} onRetry={reload} />
          ) : loading || !catalog ? (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              {Array.from({ length: 4 }).map((_, i) => <JobCardSkeleton key={i} />)}
            </div>
          ) : recommended.length === 0 ? (
            <EmptyState
              icon={<Sparkles className="size-5" />}
              title="No strong matches yet"
              description="Add more skills and preferred roles to your profile to improve recommendations."
              action={<ButtonLink to="/profile">Update profile</ButtonLink>}
            />
          ) : (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              {recommended.slice(0, 6).map((j) => (
                <JobCard key={j.id} job={j} company={catalog.companyMap.get(j.companyId)!} match={catalog.matches.get(j.id)} />
              ))}
            </div>
          )}
        </section>

        {/* right rail */}
        <div className="space-y-6">
          <Card>
            <CardHeader
              title="Discovery activity"
              description={catalog?.hasLive ? "Openings first seen per day on official sources" : "Openings first seen per day · demo data"}
            />
            <div className="px-5 pt-4 pb-5">{catalog ? <DiscoveryChart jobs={catalog.jobs} /> : <Skeleton className="h-52 w-full" />}</div>
          </Card>

          <Card>
            <CardHeader
              title="Application pipeline"
              description={`${applications.length} tracked · ${savedJobIds.length} saved`}
              action={
                <Link to="/applications" className="inline-flex items-center gap-0.5 text-[12.5px] font-medium text-ink-600 hover:text-ink-950">
                  Open <ArrowUpRight className="size-3.5" />
                </Link>
              }
            />
            <ul className="space-y-2 px-5 pt-4 pb-5">
              {pipelineCounts.map(({ status, count }) => (
                <li key={status}>
                  <Link to={`/applications?status=${encodeURIComponent(status)}`} className="group grid grid-cols-[112px_1fr_24px] items-center gap-3 text-[12.5px]">
                    <span className="text-ink-600 group-hover:text-ink-950">{status}</span>
                    <span className="h-2 overflow-hidden rounded-full bg-ink-100">
                      <span
                        className={cn("block h-full rounded-full transition-[width] duration-700", status === "Rejected" ? "bg-ink-300" : "bg-ink-800")}
                        style={{ width: `${(count / maxCount) * 100}%` }}
                      />
                    </span>
                    <span className="text-right font-semibold text-ink-900 tabular-nums">{count}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </Card>

          <Card>
            <CardHeader title="Recent activity" />
            <ul className="px-2 pt-2 pb-3">
              {activities.loading
                ? Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="mx-3 my-3 h-9" />)
                : activities.data?.slice(0, 6).map((a) => {
                    const Icon = ACTIVITY_ICON[a.kind];
                    const to = a.jobId ? `/jobs/${a.jobId}` : a.companyId ? `/companies/${a.companyId}` : "/profile";
                    return (
                      <li key={a.id}>
                        <Link to={to} className="flex items-start gap-3 rounded-lg px-3 py-2.5 transition hover:bg-ink-50">
                          <span
                            className={cn(
                              "mt-0.5 grid size-7 shrink-0 place-items-center rounded-md",
                              a.kind === "job_discovered" ? "bg-signal-50 text-signal-700" : "bg-ink-50 text-ink-500 ring-1 ring-ink-200",
                            )}
                          >
                            {a.kind === "application" && a.title.includes("Offer") ? <CheckCircle2 className="size-3.5" /> : <Icon className="size-3.5" />}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block text-[13px] font-medium text-ink-900">{a.title}</span>
                            <span className="block truncate text-[12.5px] text-ink-500">{a.description}</span>
                          </span>
                          <span className="shrink-0 pt-0.5 text-[11px] text-ink-400">{formatRelative(a.at)}</span>
                        </Link>
                      </li>
                    );
                  })}
            </ul>
          </Card>
        </div>
      </div>
    </div>
  );
}
