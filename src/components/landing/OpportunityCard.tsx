import type { ReactNode } from "react";
import { Link } from "react-router";
import { ArrowUpRight, Briefcase, Clock, ExternalLink, IndianRupee, MapPin } from "lucide-react";
import type { Company, Job, MatchBreakdown } from "@/types";
import { cn } from "@/lib/cn";
import { formatExperience, formatSalary, hostname } from "@/lib/format";
import { formatRelative } from "@/lib/date";
import { CompanyLogo } from "@/components/ui/CompanyLogo";

/** Landing-page job card in the poster / sticker style (thick ink, offset shadow, tilt). */

const PALETTE = [
  { band: "#32d583", shadow: "#32d583" },
  { band: "#f2cf3c", shadow: "#0a0d12" },
  { band: "#ff7a5c", shadow: "#0a0d12" },
  { band: "#84caff", shadow: "#0a0d12" },
];
const TILT = ["-1.2deg", "0.8deg", "-0.6deg", "1.1deg", "-0.9deg", "0.6deg"];

export function OpportunityCard({
  job,
  company,
  match,
  index = 0,
}: {
  job: Job;
  company: Company;
  match?: MatchBreakdown;
  index?: number;
}) {
  const tone = PALETTE[index % PALETTE.length];
  const isNew = Date.now() - new Date(job.postedAt).getTime() < 2 * 864e5;
  const closed = job.status === "closed";

  return (
    <article
      style={{ ["--tilt" as string]: TILT[index % TILT.length], ["--shade" as string]: tone.shadow }}
      className={cn(
        "group relative flex flex-col rounded-2xl border-2 border-ink-950 bg-white shadow-[5px_5px_0_var(--shade)] transition duration-300 ease-[cubic-bezier(0.3,1.5,0.5,1)] hover:-translate-y-1.5 hover:rotate-0 hover:shadow-[8px_10px_0_var(--shade)] md:rotate-[var(--tilt)]",
        closed && "opacity-75",
      )}
    >
      {/* colour band with dotted texture */}
      <div
        className="relative h-14 overflow-hidden rounded-t-[14px] border-b-2 border-ink-950"
        style={{ background: tone.band }}
      >
        <div className="absolute inset-0 bg-dots opacity-30" />
        <span className="absolute top-2.5 left-4 font-mono text-[10.5px] font-semibold tracking-[0.14em] text-ink-950/80 uppercase">
          {job.workMode} · {formatRelative(job.postedAt)}
        </span>
      </div>

      {isNew && !closed && (
        <span className="absolute -top-3 right-5 z-10 rotate-6 rounded-full border-2 border-ink-950 bg-sun-300 px-2.5 py-0.5 font-display text-[12px] font-extrabold text-ink-950 shadow-[2px_2px_0_rgb(10_13_18)] transition group-hover:rotate-12">
          NEW!
        </span>
      )}

      <div className="flex flex-1 flex-col px-5 pb-5">
        {/* logo overlaps the band like a sticker */}
        <div className="-mt-6 flex items-end justify-between">
          <div className="rounded-xl border-2 border-ink-950 bg-white p-1 shadow-[2px_2px_0_rgb(10_13_18)]">
            <CompanyLogo company={company} />
          </div>
          {match && <ScoreStamp score={match.score} />}
        </div>

        <Link
          to={`/companies/${company.id}`}
          className="relative z-10 mt-3 w-fit truncate text-[13px] font-medium text-ink-500 hover:text-ink-950"
        >
          {company.name}
        </Link>
        <h3 className="mt-0.5 font-display text-[19px] leading-snug font-bold tracking-tight text-ink-950">
          <Link to={`/jobs/${job.id}`} className="after:absolute after:inset-0 after:rounded-2xl focus:outline-none">
            {job.title}
          </Link>
        </h3>

        <div className="mt-4 flex flex-wrap gap-1.5">
          <Chip icon={<MapPin className="size-3" />}>{job.location}</Chip>
          <Chip icon={<Briefcase className="size-3" />}>{formatExperience(job.experience)}</Chip>
          <Chip icon={<IndianRupee className="size-3" />}>{formatSalary(job.salary)}</Chip>
          {closed && <Chip icon={<Clock className="size-3" />}>Closed</Chip>}
        </div>

        <div className="flex-1" />
        <div className="relative z-10 mt-5 flex items-center justify-between gap-3 border-t-2 border-dashed border-ink-200 pt-4">
          <a
            href={job.sourceUrl}
            target="_blank"
            rel="noopener noreferrer"
            title="Official career page this listing is monitored from"
            className="inline-flex min-w-0 items-center gap-1 font-mono text-[11px] text-ink-500 hover:text-ink-950"
          >
            {job.verification === "demo" ? (
              <span className="shrink-0 rounded border border-ink-300 px-1 text-[9.5px] font-semibold">DEMO</span>
            ) : (
              <span className="size-1.5 shrink-0 rounded-full bg-signal-500 animate-pulse-dot" />
            )}
            <span className="truncate">{hostname(job.sourceUrl)}</span>
            <ExternalLink className="size-3 shrink-0" />
          </a>
          <span className="grid size-9 shrink-0 place-items-center rounded-full border-2 border-ink-950 bg-ink-950 text-signal-300 transition duration-300 group-hover:rotate-45 group-hover:bg-signal-400 group-hover:text-ink-950">
            <ArrowUpRight className="size-4" />
          </span>
        </div>
      </div>
    </article>
  );
}

function ScoreStamp({ score }: { score: number }) {
  const bg = score >= 75 ? "bg-signal-400" : score >= 50 ? "bg-sun-300" : "bg-coral-300";
  return (
    <div
      className={cn(
        "relative z-10 grid size-14 -rotate-6 place-items-center rounded-full border-2 border-ink-950 shadow-[2px_2px_0_rgb(10_13_18)] transition duration-300 group-hover:rotate-6",
        bg,
      )}
      title="Match score against your profile"
    >
      <div className="text-center leading-none">
        <span className="font-display text-[17px] font-extrabold text-ink-950">{score}</span>
        <span className="block font-mono text-[7.5px] font-bold tracking-widest text-ink-950/70">MATCH</span>
      </div>
    </div>
  );
}

function Chip({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-ink-950/15 bg-ink-50 px-2.5 py-1 text-[12px] text-ink-700">
      <span className="text-ink-400">{icon}</span>
      {children}
    </span>
  );
}

export function OpportunityCardSkeleton() {
  return (
    <div className="overflow-hidden rounded-2xl border-2 border-ink-200 bg-white">
      <div className="skeleton h-14" />
      <div className="space-y-3 p-5">
        <div className="skeleton size-12 rounded-xl" />
        <div className="skeleton h-3 w-24 rounded" />
        <div className="skeleton h-5 w-2/3 rounded" />
        <div className="flex gap-2">
          <div className="skeleton h-6 w-20 rounded-full" />
          <div className="skeleton h-6 w-16 rounded-full" />
        </div>
      </div>
    </div>
  );
}
