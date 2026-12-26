import { useMemo, useState } from "react";
import { Info, Search, SearchX } from "lucide-react";
import { INDIAN_CITIES, INDIAN_STATES, type CompanyCity, type IndianState, type Industry } from "@/types";
import { useCatalog } from "@/hooks/useCatalog";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { PageHeader } from "@/components/layout/AppLayout";
import { CompanyCard, CompanyCardSkeleton } from "@/components/companies/CompanyCard";
import { Chip, Input, Select } from "@/components/ui/Form";
import { Button } from "@/components/ui/Button";
import { EmptyState, ErrorState, Notice } from "@/components/ui/Feedback";
import { formatDate } from "@/lib/date";
import { pluralize } from "@/lib/format";
import { GUJARAT_VERIFIED_ON } from "@/data/companies";

type SortKey = "name" | "roles";

/** How many cards to add each time: a few screens on a phone, not eighty. */
const PAGE = 24;

export default function Companies() {
  useDocumentTitle("Companies");
  const { catalog, loading, error, reload } = useCatalog();
  const [q, setQ] = useState("");
  const [industry, setIndustry] = useState<Industry | "all">("all");
  const [stateFilter, setStateFilter] = useState<IndianState | "all">("all");
  const [city, setCity] = useState<CompanyCity | "all">("all");
  const [hiringOnly, setHiringOnly] = useState(true);
  const [verifiedOnly, setVerifiedOnly] = useState(false);
  const [sort, setSort] = useState<SortKey>("roles");
  const [shown, setShown] = useState(PAGE);

  const openRoles = useMemo(() => {
    const counts = new Map<string, number>();
    catalog?.companies.forEach((c) =>
      counts.set(c.id, catalog.jobsByCompany.get(c.id)?.filter((j) => j.status === "open").length ?? 0),
    );
    return counts;
  }, [catalog]);
  const hiringCount = useMemo(() => [...openRoles.values()].filter((n) => n > 0).length, [openRoles]);
  // with no open roles anywhere the toggle would empty the page, so it only applies when someone is hiring
  const onlyHiring = hiringOnly && hiringCount > 0;

  const industries = useMemo(() => {
    if (!catalog) return [];
    const counts = new Map<Industry, number>();
    catalog.companies.forEach((c) => counts.set(c.industry, (counts.get(c.industry) ?? 0) + 1));
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [catalog]);

  const states = useMemo(() => {
    if (!catalog) return [];
    return INDIAN_STATES.filter((name) => catalog.companies.some((c) => (c.state ?? "Gujarat") === name));
  }, [catalog]);

  const cities = useMemo(() => {
    if (!catalog) return [];
    return INDIAN_CITIES.filter((name) =>
      catalog.companies.some((c) => c.city === name && (stateFilter === "all" || (c.state ?? "Gujarat") === stateFilter)),
    );
  }, [catalog, stateFilter]);

  const results = useMemo(() => {
    if (!catalog) return [];
    const term = q.trim().toLowerCase();
    return catalog.companies
      .filter((c) => {
        if (term && ![c.name, c.industry, c.city, c.description, ...c.tags].join(" ").toLowerCase().includes(term)) return false;
        if (industry !== "all" && c.industry !== industry) return false;
        if (verifiedOnly && c.careerPageStatus !== "verified") return false;
        if (onlyHiring && !openRoles.get(c.id)) return false;
        if (stateFilter !== "all" && (c.state ?? "Gujarat") !== stateFilter) return false;
        if (city !== "all" && c.city !== city) return false;
        return true;
      })
      .map((c) => ({ company: c, roles: openRoles.get(c.id) ?? 0 }))
      .sort((a, b) => (sort === "roles" && b.roles !== a.roles ? b.roles - a.roles : a.company.name.localeCompare(b.company.name)));
  }, [catalog, q, industry, verifiedOnly, onlyHiring, openRoles, stateFilter, city, sort]);

  // a new search or filter starts again from the top of the list
  const filterKey = [q, industry, verifiedOnly, onlyHiring, stateFilter, city, sort].join("|");
  const [lastKey, setLastKey] = useState(filterKey);
  if (lastKey !== filterKey) {
    setLastKey(filterKey);
    setShown(PAGE);
  }

  const reset = () => {
    setQ("");
    setIndustry("all");
    setStateFilter("all");
    setCity("all");
    setHiringOnly(false);
    setVerifiedOnly(false);
  };

  return (
    <>
      <PageHeader
        title="Company directory"
        description="Tech companies with offices across six Indian states, each checked against its official website."
      />

      <div className="flex flex-col gap-3 lg:flex-row">
        <div className="flex-1">
          <Input icon={<Search className="size-4" />} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search companies or technologies" aria-label="Search companies" />
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:flex">
          <Select value={industry} onChange={(e) => setIndustry(e.target.value as Industry | "all")} aria-label="Industry" className="lg:w-44">
            <option value="all">All industries</option>
            {industries.map(([name, count]) => (
              <option key={name} value={name}>
                {name} ({count})
              </option>
            ))}
          </Select>
          <Select
            value={stateFilter}
            onChange={(e) => {
              setStateFilter(e.target.value as IndianState | "all");
              setCity("all");
            }}
            aria-label="State"
            className="lg:w-40"
          >
            <option value="all">All states</option>
            {states.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </Select>
          <Select value={city} onChange={(e) => setCity(e.target.value as CompanyCity | "all")} aria-label="City" className="lg:w-40">
            <option value="all">All cities</option>
            {cities.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </Select>
          <Select value={sort} onChange={(e) => setSort(e.target.value as SortKey)} aria-label="Sort companies" className="lg:w-40">
            <option value="roles">Most open roles</option>
            <option value="name">A to Z</option>
          </Select>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {hiringCount > 0 && (
          <Chip active={hiringOnly} onClick={() => setHiringOnly((v) => !v)}>
            Hiring now <span className="opacity-70 tabular-nums">{hiringCount}</span>
          </Chip>
        )}
        <Chip active={verifiedOnly} onClick={() => setVerifiedOnly((v) => !v)}>
          Verified careers page
        </Chip>
        <p className="ml-auto text-[14px] text-ink-600" aria-live="polite">
          {catalog ? (
            <>
              <span className="font-semibold text-ink-950 tabular-nums">{results.length}</span> of{" "}
              {pluralize(catalog.companies.length, "company", "companies")}
            </>
          ) : (
            "Loading companies…"
          )}
        </p>
      </div>

      <div className="mt-5">
        {error ? (
          <ErrorState error={error} onRetry={reload} />
        ) : loading || !catalog ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <CompanyCardSkeleton key={i} />
            ))}
          </div>
        ) : results.length === 0 ? (
          <EmptyState
            icon={<SearchX className="size-5" />}
            title="No companies match"
            description="Try a different search term or clear the filters."
            action={<Button variant="secondary" onClick={reset}>Clear filters</Button>}
          />
        ) : (
          <>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {results.slice(0, shown).map(({ company, roles }) => (
                <CompanyCard key={company.id} company={company} openRoles={roles} live={!!catalog?.hasLive} />
              ))}
            </div>
            {results.length > shown && (
              <div className="mt-6 flex justify-center">
                <Button variant="secondary" onClick={() => setShown((n) => n + PAGE)}>
                  Show {Math.min(PAGE, results.length - shown)} more
                  <span className="text-ink-500"> · {results.length - shown} left</span>
                </Button>
              </div>
            )}
          </>
        )}
      </div>

      <Notice tone="ink" className="mt-8" icon={<Info className="size-4" />}>
        <strong className="font-semibold text-ink-900">How this directory was checked.</strong> Researched on{" "}
        {formatDate(GUJARAT_VERIFIED_ON)} from each company's official website. A careers page is marked verified only when the
        official site links to it and it loaded during research.{" "}
        {catalog?.hasLive
          ? "Role counts are open listings read from each company's official careers source."
          : "Role counts are demo data."}
      </Notice>
    </>
  );
}
