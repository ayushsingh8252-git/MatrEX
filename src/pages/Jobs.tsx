import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { Info, SearchX, SlidersHorizontal, Sparkles, X } from "lucide-react";
import { useCatalog } from "@/hooks/useCatalog";
import { useAppState } from "@/store/AppState";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { PageHeader } from "@/components/layout/AppLayout";
import { JobCard, JobCardSkeleton } from "@/components/jobs/JobCard";
import { JobFiltersPanel } from "@/components/jobs/JobFiltersPanel";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Input, Select } from "@/components/ui/Form";
import { EmptyState, ErrorState, Notice } from "@/components/ui/Feedback";
import { Search } from "lucide-react";
import {
  DEFAULT_FILTERS,
  SORT_OPTIONS,
  applyFilters,
  countActive,
  jobLocationKey,
  sortJobs,
  topSkills,
  type JobFilters,
  type SortKey,
} from "@/lib/jobFilters";
import { pluralize } from "@/lib/format";
import { cn } from "@/lib/cn";
import { useImpressions } from "@/hooks/useImpressions";

/** Cards shown at a time: enough to compare, not a twenty-screen scroll on a phone. */
const PAGE = 20;

export default function Jobs() {
  useDocumentTitle("Discover jobs");
  const { catalog, loading, error, reload } = useCatalog();
  const [params, setParams] = useSearchParams();
  const [filters, setFilters] = useState<JobFilters>(() => ({
    ...DEFAULT_FILTERS,
    q: params.get("q") ?? "",
    companyId: params.get("company") ?? "",
  }));
  const [sort, setSort] = useState<SortKey>(() => {
    const asked = params.get("sort");
    return SORT_OPTIONS.some((o) => o.value === asked) ? (asked as SortKey) : "match";
  });
  // every job, best match first; "Good matches" narrows to the same line the dashboard and alerts use
  const [showAllJobs, setShowAllJobs] = useState(() => params.get("view") !== "good");
  const [showFilters, setShowFilters] = useState(false);
  const [drawer, setDrawer] = useState(false);
  // live listings first; the labelled demo listings only on request
  const [includeDemo, setIncludeDemo] = useState(false);
  // jobs marked "not interested" stay out of the list unless asked for
  const { hiddenJobIds, settings } = useAppState();
  const good = settings.minMatchForAlerts;
  const [showHidden, setShowHidden] = useState(false);
  const [shown, setShown] = useState(PAGE);

  // keep URL in sync with search / company / sort so results are shareable
  useEffect(() => {
    const next = new URLSearchParams();
    if (filters.q) next.set("q", filters.q);
    if (filters.companyId) next.set("company", filters.companyId);
    if (sort !== "match") next.set("sort", sort);
    if (!showAllJobs) next.set("view", "good");
    setParams(next, { replace: true });
  }, [filters.q, filters.companyId, sort, showAllJobs, setParams]);

  // react to topbar searches while already on this page
  const urlQ = params.get("q") ?? "";
  useEffect(() => {
    setFilters((f) => (f.q === urlQ ? f : { ...f, q: urlQ }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlQ]);

  const patch = (p: Partial<JobFilters>) => setFilters((f) => ({ ...f, ...p }));
  const clearAll = () => setFilters({ ...DEFAULT_FILTERS, q: filters.q });

  const derived = useMemo(() => {
    if (!catalog) return null;
    const all = includeDemo ? catalog.allOpenJobs : catalog.jobs;
    const hidden = new Set(hiddenJobIds);
    const pool = showHidden ? all : all.filter((j) => !hidden.has(j.id));
    const hiddenCount = all.length - all.filter((j) => !hidden.has(j.id)).length;
    const matchingJobs = sortJobs(applyFilters(pool, filters, catalog.companyMap), sort, catalog.matches);
    const strongMatches = matchingJobs.filter((j) => (catalog.matches.get(j.id)?.score ?? 0) >= good);
    const bestAvailableScore = matchingJobs.reduce((best, job) => Math.max(best, catalog.matches.get(job.id)?.score ?? 0), 0);
    const results = showAllJobs ? matchingJobs : strongMatches;
    const locations = [...new Set(pool.map(jobLocationKey))].filter((l) => l !== "Remote").sort();
    return { results, matchingJobs, bestAvailableScore, skills: topSkills(pool, 30), locations, hiddenCount };
  }, [catalog, filters, sort, includeDemo, hiddenJobIds, showHidden, showAllJobs, good]);
  const demoCount = catalog ? catalog.allOpenJobs.length - catalog.jobs.length : 0;
  useImpressions((derived?.results ?? []).slice(0, 20).map((j) => j.id), "jobs");

  // a new search, filter or view starts again from the top of the list
  const listKey = JSON.stringify([filters, sort, showAllJobs, includeDemo, showHidden]);
  const [lastKey, setLastKey] = useState(listKey);
  if (lastKey !== listKey) {
    setLastKey(listKey);
    setShown(PAGE);
  }

  const active = countActive(filters);
  const activeChips = useMemo(() => chipsFor(filters, catalog?.companyMap), [filters, catalog]);

  return (
    <>
      <PageHeader
        title="Discover jobs"
        description="Every open role, scored against your profile. Best matches come first."
        actions={
          <ButtonLink to="/apply-anywhere" variant="secondary" size="sm" className="max-sm:hidden">
            Paste a job link
          </ButtonLink>
        }
      />

      {catalog && !catalog.hasLive && (
        <Notice className="mb-5" icon={<Info className="size-4" />}>
          These are <strong className="font-semibold">demo listings</strong>, not live vacancies. Each links to the company's real careers page.
        </Notice>
      )}
      {catalog?.hasLive && includeDemo && (
        <Notice className="mb-5" icon={<Info className="size-4" />}>
          Demo listings are included and labelled <strong className="font-semibold">Demo</strong>. They aren't real vacancies.
        </Notice>
      )}

      <div className="flex flex-col gap-3 sm:flex-row">
        <div className="flex-1">
          <Input
            icon={<Search className="size-4" />}
            value={filters.q}
            onChange={(e) => patch({ q: e.target.value })}
            placeholder="Search by job title, company, skill or keyword"
            aria-label="Search jobs"
          />
        </div>
        <div className="flex gap-2">
          <Select value={sort} onChange={(e) => setSort(e.target.value as SortKey)} aria-label="Sort jobs" className="sm:w-56">
            {SORT_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </Select>
          <Button variant="secondary" className="lg:hidden" onClick={() => setDrawer(true)} leftIcon={<SlidersHorizontal className="size-4" />}>
            Filters{active ? ` · ${active}` : ""}
          </Button>
          <Button variant="secondary" className="max-lg:hidden" onClick={() => setShowFilters((shown) => !shown)} leftIcon={<SlidersHorizontal className="size-4" />} aria-expanded={showFilters}>
            {showFilters ? "Hide filters" : "Filters"}{active ? ` · ${active}` : ""}
          </Button>
        </div>
      </div>

      <div className={cn("mt-6 grid grid-cols-1 gap-8", showFilters && "lg:grid-cols-[264px_1fr]")}>
        {showFilters && <aside className="hidden lg:block">
          <div className="sticky top-24 max-h-[calc(100dvh-7rem)] overflow-y-auto pr-1 pb-4 scrollbar-thin">
            <div className="mb-4 flex items-center justify-between">
              <p className="text-[13px] font-semibold text-ink-900">Filters</p>
              {active > 0 && (
                <button onClick={clearAll} className="text-[13px] font-medium text-ink-500 hover:text-ink-900">
                  Clear all
                </button>
              )}
            </div>
            {catalog && derived && (
              <JobFiltersPanel filters={filters} onChange={patch} companies={catalog.companies} skills={derived.skills} locations={derived.locations} />
            )}
          </div>
        </aside>}

        <section aria-live="polite">
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <div className="mr-2 inline-flex rounded-lg border border-ink-200 bg-white p-1" role="group" aria-label="Job match filter">
              <button
                type="button"
                aria-pressed={showAllJobs}
                onClick={() => setShowAllJobs(true)}
                className={cn("min-h-9 rounded-md px-3 py-1.5 text-[13px] font-medium transition", showAllJobs ? "bg-ink-950 text-white" : "text-ink-600 hover:bg-ink-50")}
              >
                All jobs
              </button>
              <button
                type="button"
                aria-pressed={!showAllJobs}
                onClick={() => setShowAllJobs(false)}
                className={cn("min-h-9 rounded-md px-3 py-1.5 text-[13px] font-medium transition", !showAllJobs ? "bg-ink-950 text-white" : "text-ink-600 hover:bg-ink-50")}
              >
                Good matches <span className="ml-1 opacity-75">{good}%+</span>
              </button>
            </div>
            <p className="mr-1 text-[14px] text-ink-600">
              {derived ? (
                <>
                  <span className="font-semibold text-ink-950 tabular-nums">{derived.results.length}</span>{" "}
                  {derived.results.length === 1 ? "opening" : "openings"}
                </>
              ) : (
                "Loading openings…"
              )}
            </p>
            {activeChips.map((c) => (
              <button
                key={c.key}
                onClick={() => patch(c.clear)}
                className="inline-flex items-center gap-1 rounded-md border border-ink-200 bg-white px-2 py-0.5 text-[12px] text-ink-700 hover:border-ink-300"
              >
                {c.label}
                <X className="size-3 text-ink-400" />
              </button>
            ))}
            {derived && derived.hiddenCount > 0 && (
              <label className="ml-auto inline-flex cursor-pointer items-center gap-2 text-[13px] text-ink-600">
                <input
                  type="checkbox"
                  className="size-3.5 accent-ink-900"
                  checked={showHidden}
                  onChange={(e) => setShowHidden(e.target.checked)}
                />
                Show {derived.hiddenCount} hidden
              </label>
            )}
            {catalog?.hasLive && demoCount > 0 && (
              <label
                className={cn(
                  "inline-flex cursor-pointer items-center gap-2 text-[13px] text-ink-600",
                  !(derived && derived.hiddenCount > 0) && "ml-auto",
                )}
              >
                <input
                  type="checkbox"
                  className="size-3.5 accent-ink-900"
                  checked={includeDemo}
                  onChange={(e) => setIncludeDemo(e.target.checked)}
                />
                Include {demoCount} demo listings
              </label>
            )}
          </div>

          {error ? (
            <ErrorState error={error} onRetry={reload} />
          ) : loading || !catalog || !derived ? (
            <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
              {Array.from({ length: 6 }).map((_, i) => (
                <JobCardSkeleton key={i} />
              ))}
            </div>
          ) : derived.results.length === 0 && !showAllJobs && derived.matchingJobs.length > 0 ? (
            <EmptyState
              icon={<Sparkles className="size-5" />}
              title="No good matches right now"
              description={`Your closest role is ${derived.bestAvailableScore}%. Add relevant skills or experience to your profile, or browse all ${derived.matchingJobs.length} available ${derived.matchingJobs.length === 1 ? "role" : "roles"}.`}
              action={
                <div className="flex flex-wrap justify-center gap-2">
                  <Button variant="secondary" onClick={() => setShowAllJobs(true)}>Show all jobs</Button>
                  <ButtonLink to="/profile" variant="link">Improve my profile</ButtonLink>
                </div>
              }
            />
          ) : derived.results.length === 0 ? (
            <EmptyState
              icon={<SearchX className="size-5" />}
              title="No openings match these filters"
              description="Try removing a filter or broadening your search. New openings are added as company career pages are checked."
              action={
                <Button variant="secondary" onClick={() => { setFilters(DEFAULT_FILTERS); setSort("match"); setShowAllJobs(true); }}>
                  Reset search & filters
                </Button>
              }
            />
          ) : (
            <>
              <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
                {derived.results.slice(0, shown).map((j) => (
                  <JobCard key={j.id} job={j} company={catalog.companyMap.get(j.companyId)!} match={catalog.matches.get(j.id)} headingLevel={2} />
                ))}
              </div>
              {derived.results.length > shown && (
                <div className="mt-6 flex justify-center">
                  <Button variant="secondary" onClick={() => setShown((n) => n + PAGE)}>
                    Show {Math.min(PAGE, derived.results.length - shown)} more
                    <span className="text-ink-500"> · {derived.results.length - shown} left</span>
                  </Button>
                </div>
              )}
            </>
          )}
        </section>
      </div>

      {drawer && catalog && derived && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Filters">
          <div className="absolute inset-0 bg-ink-950/40" onClick={() => setDrawer(false)} />
          <div className="absolute inset-y-0 right-0 flex w-[min(360px,100vw)] flex-col bg-paper shadow-float animate-fade-up">
            <div className="flex items-center justify-between border-b border-ink-200 px-5 py-4">
              <p className="font-semibold text-ink-950">Filters</p>
              <button onClick={() => setDrawer(false)} className="rounded-md p-1 text-ink-500 hover:bg-ink-100" aria-label="Close filters">
                <X className="size-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto px-5 py-5">
              <JobFiltersPanel filters={filters} onChange={patch} companies={catalog.companies} skills={derived.skills} locations={derived.locations} />
            </div>
            <div className="flex gap-2 border-t border-ink-200 px-5 py-4">
              <Button variant="secondary" className="flex-1" onClick={clearAll}>
                Clear
              </Button>
              <Button className="flex-1" onClick={() => setDrawer(false)}>
                Show {pluralize(derived.results.length, "result")}
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function chipsFor(f: JobFilters, companies?: Map<string, { name: string }>) {
  const chips: Array<{ key: string; label: string; clear: Partial<JobFilters> }> = [];
  f.locations.forEach((l) => chips.push({ key: `l-${l}`, label: l, clear: { locations: f.locations.filter((x) => x !== l) } }));
  f.workModes.forEach((m) => chips.push({ key: `m-${m}`, label: m, clear: { workModes: f.workModes.filter((x) => x !== m) } }));
  if (f.experience !== "any") chips.push({ key: "exp", label: `Exp: ${f.experience}`, clear: { experience: "any" } });
  f.types.forEach((t) => chips.push({ key: `t-${t}`, label: t, clear: { types: f.types.filter((x) => x !== t) } }));
  f.categories.forEach((c) => chips.push({ key: `c-${c}`, label: c, clear: { categories: f.categories.filter((x) => x !== c) } }));
  f.skills.forEach((s) => chips.push({ key: `s-${s}`, label: s, clear: { skills: f.skills.filter((x) => x !== s) } }));
  if (f.minSalary) chips.push({ key: "sal", label: `₹${f.minSalary}+ LPA`, clear: { minSalary: 0 } });
  if (f.companyId) chips.push({ key: "co", label: companies?.get(f.companyId)?.name ?? "Company", clear: { companyId: "" } });
  if (f.datePosted !== "any") chips.push({ key: "date", label: `≤ ${f.datePosted}d old`, clear: { datePosted: "any" } });
  if (f.includeClosed) chips.push({ key: "closed", label: "Incl. closed", clear: { includeClosed: false } });
  return chips;
}
