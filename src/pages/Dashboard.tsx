import { Link } from "react-router";
import { ArrowRight, ArrowUpRight, Briefcase, CheckCircle2, Circle, FileCheck2, FileText, Search, Send, Sparkles, UserRound } from "lucide-react";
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
import { NextStepCard } from "@/components/dashboard/NextStepCard";
import { InsightsCard } from "@/components/insights/InsightsCard";
import { Card, CardHeader } from "@/components/ui/Card";
import { ButtonLink } from "@/components/ui/Button";
import { DemoBadge } from "@/components/ui/Badge";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/Feedback";
import { cn } from "@/lib/cn";
import { DisplayTitle } from "@/components/ui/Paper";

const ACTIVITY_ICON: Record<Exclude<Activity["kind"], "job_discovered">, typeof Briefcase> = {
  application: Send,
  profile_updated: UserRound,
  company_checked: Briefcase,
};

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

/** The one thing most worth doing now. */
interface Today {
  title: string;
  body: string;
  cta: string;
  to: string;
  icon: typeof Briefcase;
}

export default function Dashboard() {
  useDocumentTitle("Overview");
  const { candidate, applications, settings } = useAppState();
  const { catalog, loading, error, reload } = useCatalog();
  const activities = useAsync(api.listActivities, [applications, candidate]);
  const completion = profileCompletion(candidate);
  const firstName = candidate.fullName.split(" ")[0] || "there";
  const good = settings.minMatchForAlerts;

  const appliedTo = new Set(applications.map((a) => a.jobId));
  const open = catalog?.jobs.filter((j) => j.status === "open") ?? [];
  const score = (id: string) => catalog?.matches.get(id)?.score ?? 0;
  const ranked = open.filter((j) => !appliedTo.has(j.id)).sort((a, b) => score(b.id) - score(a.id));
  const goodMatches = ranked.filter((j) => score(j.id) >= good);
  const best = ranked.filter((j) => score(j.id) >= 40).slice(0, 4);
  const fresh = open.filter((j) => Date.now() - new Date(j.postedAt).getTime() <= 7 * 864e5);
  const awaiting = applications.filter((a) => a.status === "Awaiting Approval");
  const applied = applications.filter((a) => a.appliedAt);

  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const today: Today = awaiting.length
    ? {
        title: `${plural(awaiting.length, "application")} waiting for your approval`,
        body: "MATRIX has prepared them. Check the answers, then approve or edit. Nothing is sent before you do.",
        cta: "Review now",
        to: "/applications?status=Awaiting%20Approval",
        icon: FileCheck2,
      }
    : !candidate.resume
      ? {
          title: "Add your resume",
          body: "It takes a minute. MATRIX reads your skills from it and finds the jobs that fit you.",
          cta: "Upload resume",
          to: "/profile",
          icon: FileText,
        }
      : candidate.skills.length < 5
        ? {
            title: "Add a few more skills",
            body: "Five or more skills make your match scores far more accurate.",
            cta: "Add skills",
            to: "/profile",
            icon: Sparkles,
          }
        : goodMatches.length
          ? {
              title: `${plural(goodMatches.length, "job")} fit you well`,
              body: `They score ${good}% or more for your profile. Start with the best one.`,
              cta: "See them",
              to: "/jobs?view=good",
              icon: Briefcase,
            }
          : {
              title: "Look through this week's openings",
              body: "Save the ones you like. MATRIX learns from what you save and ranks similar jobs higher.",
              cta: "Browse jobs",
              to: "/jobs",
              icon: Search,
            };

  const stats = [
    { label: `Good matches (${good}%+)`, value: goodMatches.length, to: "/jobs?view=good" },
    { label: "New this week", value: fresh.length, to: "/jobs?sort=latest" },
    { label: "Waiting for approval", value: awaiting.length, to: "/applications?status=Awaiting%20Approval" },
    { label: "Applied", value: applied.length, to: "/applications" },
  ];

  const pipelineCounts = [...PIPELINE, "Rejected" as const].map((s) => ({ status: s, count: applications.filter((a) => a.status === s).length }));
  const maxCount = Math.max(1, ...pipelineCounts.map((p) => p.count));
  const mine = (activities.data ?? []).filter((a) => a.kind !== "job_discovered").slice(0, 5);

  const setup = [
    { label: "Upload your resume", done: !!candidate.resume },
    { label: "Add 5 or more skills", done: candidate.skills.length >= 5 },
    { label: "Choose the cities you'd work in", done: candidate.preferredLocations.length > 0 },
    { label: "Add the roles you want", done: candidate.preferredRoles.length > 0 },
  ];

  return (
    <div className="space-y-6">
      <header>
        <DisplayTitle className="text-[2rem] sm:text-[2.4rem]">
          {greeting()}, <span className="text-signal-600 italic">{firstName}.</span>
        </DisplayTitle>
        <p className="mt-1.5 text-[15px] text-ink-500">
          {catalog ? (
            <>
              <span className="font-medium text-ink-900">{plural(fresh.length, "new opening")}</span> this week
              {goodMatches.length > 0 && <>, {goodMatches.length} of them good matches for you</>}.
            </>
          ) : (
            "Loading your jobs…"
          )}
        </p>
      </header>

      {/* the one thing to do now */}
      <section aria-labelledby="today" className="flex flex-col gap-4 rounded-2xl border border-ink-200 bg-white p-5 shadow-card sm:flex-row sm:items-center sm:p-6">
        <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-ink-950 text-white max-sm:hidden">
          <today.icon className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="today" className="text-[18px] font-semibold tracking-tight text-ink-950">
            {today.title}
          </h2>
          <p className="mt-0.5 text-[14px] text-ink-500">{today.body}</p>
        </div>
        <ButtonLink to={today.to} rightIcon={<ArrowRight className="size-4" />} className="shrink-0">
          {today.cta}
        </ButtonLink>
      </section>

      <NextStepCard />

      {applications.length > 0 && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {stats.map(({ label, value, to }) => (
            <Link
              key={label}
              to={to}
              className="rounded-xl border border-ink-200/80 bg-white p-3.5 shadow-card transition hover:border-ink-300 hover:shadow-lift sm:p-4"
            >
              {catalog ? (
                <p className="text-[26px] leading-none font-semibold tracking-tight text-ink-950 tabular-nums sm:text-[28px]">{value}</p>
              ) : (
                <Skeleton className="h-7 w-10" />
              )}
              <p className="mt-2 text-[13px] text-ink-500">{label}</p>
            </Link>
          ))}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1fr_360px]">
        <section aria-labelledby="best">
          <div className="mb-3 flex items-end justify-between gap-3">
            <h2 id="best" className="flex items-center gap-2 text-[18px] font-semibold tracking-tight text-ink-950">
              Best matches for you {catalog && !catalog.hasLive && <DemoBadge />}
            </h2>
            <ButtonLink to="/jobs" variant="ghost" size="sm" rightIcon={<ArrowRight className="size-3.5" />}>
              All jobs
            </ButtonLink>
          </div>
          {error ? (
            <ErrorState error={error} onRetry={reload} />
          ) : loading || !catalog ? (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              {Array.from({ length: 4 }).map((_, i) => <JobCardSkeleton key={i} />)}
            </div>
          ) : best.length === 0 ? (
            <EmptyState
              icon={<Sparkles className="size-5" />}
              title="No close matches yet"
              description="Add your skills and the roles you want, and MATRIX will rank every opening for you."
              action={<ButtonLink to="/profile">Complete your profile</ButtonLink>}
            />
          ) : (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              {best.map((j) => (
                <JobCard key={j.id} job={j} company={catalog.companyMap.get(j.companyId)!} match={catalog.matches.get(j.id)} />
              ))}
            </div>
          )}
        </section>

        <div className="space-y-6">
          {applications.length > 0 ? (
            <Card>
              <CardHeader
                title="Your applications"
                action={
                  <Link to="/applications" className="inline-flex items-center gap-0.5 text-[13px] font-medium text-ink-600 hover:text-ink-950">
                    Open <ArrowUpRight className="size-3.5" />
                  </Link>
                }
              />
              <ul className="space-y-2 px-5 pt-4 pb-5">
                {pipelineCounts
                  .filter(({ count }) => count > 0)
                  .map(({ status, count }) => (
                    <li key={status}>
                      <Link to={`/applications?status=${encodeURIComponent(status)}`} className="group grid grid-cols-[120px_1fr_24px] items-center gap-3 text-[13px]">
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
          ) : (
            completion.percent < 100 && (
              <Card>
                <CardHeader title="Get set up" description={`Profile ${completion.percent}% complete`} />
                <ul className="space-y-1 px-3 pt-2 pb-3">
                  {setup.map(({ label, done }) => (
                    <li key={label}>
                      <Link to="/profile" className="flex items-center gap-3 rounded-lg px-2 py-2.5 text-[14px] transition hover:bg-ink-50">
                        {done ? <CheckCircle2 className="size-[18px] text-signal-600" /> : <Circle className="size-[18px] text-ink-300" />}
                        <span className={cn(done ? "text-ink-500 line-through" : "text-ink-900")}>{label}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </Card>
            )
          )}

          <InsightsCard />

          {mine.length > 0 && (
            <Card>
              <CardHeader title="Recent activity" />
              <ul className="px-2 pt-2 pb-3">
                {mine.map((a) => {
                  const Icon = ACTIVITY_ICON[a.kind as keyof typeof ACTIVITY_ICON] ?? Briefcase;
                  const to = a.jobId ? `/jobs/${a.jobId}` : a.companyId ? `/companies/${a.companyId}` : "/profile";
                  return (
                    <li key={a.id}>
                      <Link to={to} className="flex items-start gap-3 rounded-lg px-3 py-2.5 transition hover:bg-ink-50">
                        <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-md bg-ink-50 text-ink-500 ring-1 ring-ink-200">
                          {a.kind === "application" && a.title.includes("Offer") ? <CheckCircle2 className="size-3.5" /> : <Icon className="size-3.5" />}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-[13px] font-medium text-ink-900">{a.title}</span>
                          <span className="block truncate text-[13px] text-ink-500">{a.description}</span>
                        </span>
                        <span className="shrink-0 pt-0.5 text-[12px] text-ink-500">{formatRelative(a.at)}</span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
