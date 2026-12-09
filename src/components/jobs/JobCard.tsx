import { Link, useNavigate } from "react-router";
import { Bookmark, BookmarkCheck, Bot, Briefcase, Clock, Eye, EyeOff, ExternalLink, IndianRupee, MapPin } from "lucide-react";
import type { Company, Job, MatchBreakdown } from "@/types";
import { cn } from "@/lib/cn";
import { formatExperience, formatSalary, hostname } from "@/lib/format";
import { formatRelative } from "@/lib/date";
import { useAppState } from "@/store/AppState";
import { CompanyLogo } from "@/components/ui/CompanyLogo";
import { Badge, SourceBadge } from "@/components/ui/Badge";
import { MatchRing } from "@/components/ui/MatchRing";
import { Button } from "@/components/ui/Button";
import { useStartAgent } from "./useStartAgent";

interface Props {
  job: Job;
  company: Company;
  match?: MatchBreakdown;
  variant?: "full" | "compact";
  className?: string;
}

export function JobCard({ job, company, match, variant = "full", className }: Props) {
  const { savedJobIds, toggleSaved, hiddenJobIds, toggleHidden, applicationForJob } = useAppState();
  const agent = useStartAgent();
  const navigate = useNavigate();
  const saved = savedJobIds.includes(job.id);
  const hidden = hiddenJobIds.includes(job.id);
  const existing = applicationForJob(job.id);
  const isNew = Date.now() - new Date(job.postedAt).getTime() < 2 * 864e5;
  const closed = job.status === "closed";

  return (
    <article
      className={cn(
        "group relative flex flex-col rounded-xl border border-ink-200/80 bg-white p-5 shadow-card transition duration-200 hover:border-ink-300 hover:shadow-lift",
        closed && "opacity-75",
        className,
      )}
    >
      <div className="flex items-start gap-3.5">
        <CompanyLogo company={company} />
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <Link
              to={`/companies/${company.id}`}
              className="relative z-10 truncate text-[13px] font-medium text-ink-500 hover:text-ink-900"
            >
              {company.name}
            </Link>
            {isNew && !closed && <Badge tone="signal" dot className="shrink-0">New</Badge>}
            {closed && <Badge tone="neutral" className="shrink-0">Closed</Badge>}
          </div>
          <h3 className="mt-0.5 text-[16px] leading-snug font-semibold tracking-tight text-ink-950">
            <Link to={`/jobs/${job.id}`} className="after:absolute after:inset-0 focus:outline-none">
              {job.title}
            </Link>
          </h3>
        </div>
        {match && <MatchRing score={match.score} className="relative z-10" />}
      </div>

      <dl className="mt-4 flex flex-wrap gap-x-4 gap-y-1.5 text-[13px] text-ink-600">
        <Meta icon={<MapPin className="size-3.5" />}>
          {job.location} · {job.workMode}
        </Meta>
        <Meta icon={<Briefcase className="size-3.5" />}>{formatExperience(job.experience)}</Meta>
        <Meta icon={<IndianRupee className="size-3.5" />}>{formatSalary(job.salary)}</Meta>
        <Meta icon={<Clock className="size-3.5" />}>{formatRelative(job.postedAt)}</Meta>
      </dl>

      {variant === "full" && (
        <>
          <p className="mt-3 line-clamp-2 text-[13.5px] leading-relaxed text-ink-500">{job.summary}</p>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {job.skills.slice(0, 5).map((s) => {
              const hit = match?.matchedSkills.includes(s);
              return (
                <span
                  key={s}
                  className={cn(
                    "rounded-md px-2 py-0.5 text-[12px]",
                    hit ? "bg-signal-50 text-signal-800 ring-1 ring-signal-200 ring-inset" : "bg-ink-50 text-ink-600",
                  )}
                >
                  {s}
                </span>
              );
            })}
          </div>
        </>
      )}

      <div className="flex-1" />
      <div className="relative z-10 mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-ink-100 pt-3.5">
        <div className="flex min-w-0 items-center gap-2">
          <SourceBadge verification={job.verification} />
          <a
            href={job.sourceUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-w-0 items-center gap-1 text-[12px] text-ink-500 hover:text-ink-900"
            title="Official career page this listing is monitored from"
          >
            <span className="truncate">{hostname(job.sourceUrl)}</span>
            <ExternalLink className="size-3 shrink-0" />
          </a>
        </div>
        {variant === "compact" ? (
          <Button variant="secondary" size="sm" onClick={() => navigate(`/jobs/${job.id}`)}>
            View job
          </Button>
        ) : (
        <div className="flex items-center gap-1.5">
          <Button
            variant="ghost"
            size="sm"
            aria-label={hidden ? "Show this job again" : "Not interested"}
            title={hidden ? "Show this job again" : "Not interested: hide it and rank similar roles lower"}
            onClick={() => toggleHidden(job.id)}
            className={cn("px-2", hidden && "text-ink-900")}
          >
            {hidden ? <Eye className="size-4" /> : <EyeOff className="size-4" />}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            aria-label={saved ? "Remove from saved" : "Save job"}
            onClick={() => toggleSaved(job.id)}
            className={cn("px-2", saved && "text-signal-700")}
          >
            {saved ? <BookmarkCheck className="size-4" /> : <Bookmark className="size-4" />}
          </Button>
          <Button variant="secondary" size="sm" onClick={() => navigate(`/jobs/${job.id}`)}>
            Details
          </Button>
          {existing && !(["Prepared", "Awaiting Approval"] as string[]).includes(existing.status) ? (
            <Button variant="secondary" size="sm" onClick={() => navigate(`/applications?focus=${existing.id}`)}>
              {existing.status}
            </Button>
          ) : (
            <Button
              variant="signal"
              size="sm"
              disabled={closed || agent.starting}
              onClick={() => agent.start(job.id)}
              leftIcon={<Bot className="size-3.5" />}
            >
              {existing ? "Continue" : "Auto apply"}
            </Button>
          )}
        </div>
        )}
      </div>
    </article>
  );
}

function Meta({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="inline-flex items-center gap-1.5">
      <span className="text-ink-400">{icon}</span>
      <span>{children}</span>
    </div>
  );
}

export function JobCardSkeleton() {
  return (
    <div className="rounded-xl border border-ink-200/80 bg-white p-5 shadow-card">
      <div className="flex gap-3.5">
        <div className="skeleton size-10 rounded-lg" />
        <div className="flex-1 space-y-2">
          <div className="skeleton h-3 w-24 rounded" />
          <div className="skeleton h-4 w-2/3 rounded" />
        </div>
        <div className="skeleton size-11 rounded-full" />
      </div>
      <div className="mt-4 skeleton h-3 w-3/4 rounded" />
      <div className="mt-3 skeleton h-3 w-full rounded" />
      <div className="mt-4 flex gap-2">
        <div className="skeleton h-5 w-14 rounded" />
        <div className="skeleton h-5 w-16 rounded" />
        <div className="skeleton h-5 w-12 rounded" />
      </div>
    </div>
  );
}
