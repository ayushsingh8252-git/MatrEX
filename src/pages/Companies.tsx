import { useMemo, useState } from "react";
import { BadgeCheck, Building2, Info, MapPin, Search, SearchX } from "lucide-react";
import { INDIAN_CITIES, INDIAN_STATES, type CompanyCity, type IndianState, type Industry } from "@/types";
import { useCatalog } from "@/hooks/useCatalog";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { PageHeader } from "@/components/layout/AppLayout";
import { CompanyCard, CompanyCardSkeleton } from "@/components/companies/CompanyCard";
import { Chip, Input, Select } from "@/components/ui/Form";
import { Button } from "@/components/ui/Button";
import { EmptyState, ErrorState, Notice } from "@/components/ui/Feedback";
import { formatDate } from "@/lib/date";
import { GUJARAT_VERIFIED_ON } from "@/data/companies";

type SortKey = "name" | "roles";
type CareerFilter = "all" | "verified" | "not_verified";

export default function Companies() {
  useDocumentTitle("Companies");
  const { catalog, loading, error, reload } = useCatalog();
  const [q, setQ] = useState("");
  const [industry, setIndustry] = useState<Industry | "all">("all");
  const [career, setCareer] = useState<CareerFilter>("all");
  const [hqOnly, setHqOnly] = useState(false);
  const [stateFilter, setStateFilter] = useState<IndianState | "all">("all");
  const [city, setCity] = useState<CompanyCity | "all">("all");
  const [sort, setSort] = useState<SortKey>("name");

  const industries = useMemo(() => {
    if (!catalog) return [];
    const counts = new Map<Industry, number>();
    catalog.companies.forEach((c) => counts.set(c.industry, (counts.get(c.industry) ?? 0) + 1));
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [catalog]);

  const states = useMemo(() => {
    if (!catalog) return [];
    return INDIAN_STATES.map((name) => [
      name,
      catalog.companies.filter((c) => (c.state ?? "Gujarat") === name).length,
    ] as const).filter(([, count]) => count > 0);
  }, [catalog]);

  const cities = useMemo(() => {
    if (!catalog) return [];
    return INDIAN_CITIES.map((name) => [
      name,
      catalog.companies.filter(
        (c) => c.city === name && (stateFilter === "all" || (c.state ?? "Gujarat") === stateFilter),
      ).length,
    ] as const).filter(([, count]) => count > 0);
  }, [catalog, stateFilter]);

  const results = useMemo(() => {
    if (!catalog) return [];
    const term = q.trim().toLowerCase();
    const openRoles = (id: string) => catalog.jobsByCompany.get(id)?.filter((j) => j.status === "open").length ?? 0;
    return catalog.companies
      .filter((c) => {
        if (term && ![c.name, c.industry, c.city, c.description, ...c.tags].join(" ").toLowerCase().includes(term)) return false;
        if (industry !== "all" && c.industry !== industry) return false;
        if (career !== "all" && c.careerPageStatus !== career) return false;
        if (hqOnly && c.presence !== "Headquarters") return false;
        if (stateFilter !== "all" && (c.state ?? "Gujarat") !== stateFilter) return false;
        if (city !== "all" && c.city !== city) return false;
        return true;
      })
      .map((c) => ({ company: c, roles: openRoles(c.id) }))
      .sort((a, b) => (sort === "roles" ? b.roles - a.roles : a.company.name.localeCompare(b.company.name)));
  }, [catalog, q, industry, career, hqOnly, stateFilter, city, sort]);

  const stats = catalog && {
    total: catalog.companies.length,
    verified: catalog.companies.filter((c) => c.careerPageStatus === "verified").length,
    hq: catalog.companies.filter((c) => c.presence === "Headquarters").length,
    industries: industries.length,
  };

  const reset = () => {
    setQ("");
    setIndustry("all");
    setCareer("all");
    setHqOnly(false);
    setStateFilter("all");
    setCity("all");
  };

  return (
    <>
      <PageHeader
        title="Company directory"
        description="Digital-first technology companies with researched offices in Gujarat, Karnataka, Tamil Nadu, Telangana, Kerala and Andhra Pradesh — each linked to its official website."
      />

      <div className="mb-6 grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-ink-200 bg-ink-200 md:grid-cols-4">
        {[
          { label: "Companies", value: stats?.total, icon: Building2 },
          { label: "Verified career pages", value: stats?.verified, icon: BadgeCheck },
          { label: "Headquartered in directory", value: stats?.hq, icon: MapPin },
          { label: "Industries", value: stats?.industries, icon: Info },
        ].map(({ label, value, icon: Icon }) => (
          <div key={label} className="bg-white px-5 py-4">
            <p className="inline-flex items-center gap-1.5 text-[12.5px] text-ink-500">
              <Icon className="size-3.5" /> {label}
            </p>
            <p className="mt-1 text-2xl font-semibold tracking-tight text-ink-950 tabular-nums">{value ?? "—"}</p>
          </div>
        ))}
      </div>

      <div className="flex flex-col gap-3 md:flex-row">
        <div className="flex-1">
          <Input icon={<Search className="size-4" />} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search companies, technologies, industries" aria-label="Search companies" />
        </div>
        <div className="grid grid-cols-2 gap-2 md:flex">
          <Select value={career} onChange={(e) => setCareer(e.target.value as CareerFilter)} aria-label="Career page status" className="md:w-52">
            <option value="all">All career pages</option>
            <option value="verified">Career page verified</option>
            <option value="not_verified">Career page not verified</option>
          </Select>
          <Select value={sort} onChange={(e) => setSort(e.target.value as SortKey)} aria-label="Sort companies" className="md:w-44">
            <option value="name">Sort: A → Z</option>
            <option value="roles">Sort: Most roles</option>
          </Select>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        <Chip active={industry === "all"} onClick={() => setIndustry("all")}>
          All industries
        </Chip>
        {industries.map(([name, count]) => (
          <Chip key={name} active={industry === name} onClick={() => setIndustry(industry === name ? "all" : name)}>
            {name} <span className="opacity-60 tabular-nums">{count}</span>
          </Chip>
        ))}
        <span className="mx-1 hidden h-5 w-px bg-ink-200 sm:block" />
        <Chip active={hqOnly} onClick={() => setHqOnly((v) => !v)}>
          <MapPin className="size-3" /> Headquarters only
        </Chip>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <Chip active={stateFilter === "all"} onClick={() => setStateFilter("all")}>
          All states
        </Chip>
        {states.map(([name, count]) => (
          <Chip key={name} active={stateFilter === name} onClick={() => setStateFilter(stateFilter === name ? "all" : name)}>
            {name} <span className="opacity-60 tabular-nums">{count}</span>
          </Chip>
        ))}
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <Chip active={city === "all"} onClick={() => setCity("all")}>
          <MapPin className="size-3" /> All cities
        </Chip>
        {cities.map(([name, count]) => (
          <Chip key={name} active={city === name} onClick={() => setCity(city === name ? "all" : name)}>
            {name} <span className="opacity-60 tabular-nums">{count}</span>
          </Chip>
        ))}
      </div>

      <div className="mt-6">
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
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {results.map(({ company, roles }) => (
              <CompanyCard key={company.id} company={company} openRoles={roles} live={!!catalog?.hasLive} />
            ))}
          </div>
        )}
      </div>

      <Notice tone="ink" className="mt-8" icon={<Info className="size-4" />}>
        <strong className="font-semibold text-ink-900">How this directory was verified.</strong> Researched on{" "}
        {formatDate(GUJARAT_VERIFIED_ON)} from each company's official website. A career page is marked verified only when it is
        linked from the official site and loaded during research; otherwise it is left blank and labelled “not verified”.
        Presence and city come from official contact pages, office lists or job locations.{" "}
        {catalog?.hasLive
          ? "Role counts are open listings read from each company's official careers source."
          : "Role counts are demo data."}
      </Notice>
    </>
  );
}
