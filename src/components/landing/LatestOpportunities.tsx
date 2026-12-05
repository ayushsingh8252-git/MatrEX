import { ArrowRight, Info } from "lucide-react";
import type { Catalog } from "@/hooks/useCatalog";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { ButtonLink } from "@/components/ui/Button";
import { JobCard, JobCardSkeleton } from "@/components/jobs/JobCard";
import { Notice } from "@/components/ui/Feedback";

export function LatestOpportunities({ catalog }: { catalog?: Catalog }) {
  const latest = catalog
    ? [...catalog.jobs].filter((j) => j.status === "open").sort((a, b) => b.postedAt.localeCompare(a.postedAt)).slice(0, 6)
    : [];
  return (
    <section className="py-20 sm:py-24">
      <div className="mx-auto max-w-7xl px-5 sm:px-8">
        <SectionHeading
          eyebrow="Latest opportunities"
          title="Fresh roles, newest first."
          description="Recently added openings across the directory, scored against the demo candidate profile."
          action={
            <ButtonLink to="/jobs" variant="secondary" rightIcon={<ArrowRight className="size-4" />}>
              Explore all jobs
            </ButtonLink>
          }
        />
        <Notice className="mt-8" icon={<Info className="size-4" />}>
          <strong className="font-semibold">Preview data.</strong> Listings in this Phase 1 preview are simulated and
          labelled <span className="font-mono text-[11px] font-semibold">DEMO DATA</span>. Company names, websites and
          career-page links are real and verified; the openings themselves are not live vacancies.
        </Notice>
        <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {catalog
            ? latest.map((j) => (
                <JobCard
                  key={j.id}
                  job={j}
                  company={catalog.companyMap.get(j.companyId)!}
                  match={catalog.matches.get(j.id)}
                  variant="compact"
                />
              ))
            : Array.from({ length: 6 }).map((_, i) => <JobCardSkeleton key={i} />)}
        </div>
      </div>
    </section>
  );
}
