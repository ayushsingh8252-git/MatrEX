import { useParams, Link } from "react-router";
import { ArrowLeft, BadgeCheck, Building2, Calendar, CircleDashed, ExternalLink, FileSearch, Globe, Inbox, Info, MapPin, Radar } from "lucide-react";
import { useCatalog } from "@/hooks/useCatalog";
import { useAsync } from "@/hooks/useAsync";
import { api } from "@/services/api";
import type { SourceStatus } from "@/types";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { JobCard } from "@/components/jobs/JobCard";
import { Card, CardHeader } from "@/components/ui/Card";
import { CompanyLogo } from "@/components/ui/CompanyLogo";
import { Badge } from "@/components/ui/Badge";
import { ButtonAnchor, ButtonLink } from "@/components/ui/Button";
import { EmptyState, ErrorState, Notice, Skeleton } from "@/components/ui/Feedback";
import { formatDate, formatDateTime, formatRelative } from "@/lib/date";
import { hostname } from "@/lib/format";
import { CompanyContacts } from "@/components/contacts/CompanyContacts";

const SOURCE_LABEL: Record<SourceStatus["kind"], string> = {
  lever: "Lever job board",
  workable: "Workable job board",
  workday: "Workday careers site",
  keka: "Keka careers page",
  jsonld: "Job data on the careers page",
  links: "Job pages on the careers site",
  manual: "Not read automatically",
};

export default function CompanyDetail() {
  const { id = "" } = useParams();
  const { catalog, loading, error, reload } = useCatalog();
  // discovery status; unavailable on the static preview, where it's simply hidden
  const sources = useAsync(() => api.listSources().catch(() => [] as SourceStatus[]), []);
  const source = sources.data?.find((s) => s.companyId === id);
  const company = catalog?.companyMap.get(id);
  useDocumentTitle(company?.name ?? "Company");

  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (loading || !catalog)
    return (
      <div className="space-y-4">
        <Skeleton className="h-48 w-full rounded-xl" />
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
    );
  if (!company)
    return (
      <EmptyState
        icon={<FileSearch className="size-5" />}
        title="Company not found"
        description="This company isn't in the directory."
        action={<ButtonLink to="/companies">Back to directory</ButtonLink>}
      />
    );

  const jobs = (catalog.jobsByCompany.get(company.id) ?? []).sort((a, b) => b.postedAt.localeCompare(a.postedAt));
  const open = jobs.filter((j) => j.status === "open");
  const verified = company.careerPageStatus === "verified";
  const discoveryLog = [...jobs].sort((a, b) => b.firstDiscoveredAt.localeCompare(a.firstDiscoveredAt)).slice(0, 5);

  return (
    <div className="animate-fade-up">
      <Link to="/companies" className="mb-5 inline-flex items-center gap-1.5 text-[13px] text-ink-500 hover:text-ink-900">
        <ArrowLeft className="size-4" /> All companies
      </Link>

      <Card className="overflow-hidden">
        <div className="relative h-28 overflow-hidden border-b border-ink-100 bg-ink-950">
          <div className="absolute inset-0 bg-grid-dark" />
          <div className="absolute inset-0 opacity-50" style={{ background: `radial-gradient(600px circle at 15% 120%, ${company.tint}, transparent 60%)` }} />
        </div>
        <div className="px-6 pb-6">
          <div className="flex items-end justify-between gap-4">
            <CompanyLogo company={company} size="xl" className="-mt-10 ring-4 ring-white" />
            <div className="hidden flex-wrap justify-end gap-2 pt-4 sm:flex">
              <ButtonAnchor href={company.website} leftIcon={<Globe className="size-4" />}>
                Official website
              </ButtonAnchor>
              {verified && (
                <ButtonAnchor href={company.careerPageUrl} variant="primary" rightIcon={<ExternalLink className="size-3.5" />}>
                  Career page
                </ButtonAnchor>
              )}
            </div>
          </div>
          <div className="mt-4 flex flex-col gap-4">
            <div>
              <h1 className="font-serif text-[2rem] leading-[1.05] font-normal tracking-[-0.02em] text-ink-950 sm:text-[2.6rem]">{company.name}</h1>
              <div className="mt-2 flex flex-wrap gap-1.5">
                <Badge tone="outline">{company.industry}</Badge>
                <Badge tone="outline">
                  <MapPin className="size-3" /> {company.city} · {company.presence}
                </Badge>
                {verified ? (
                  <Badge tone="signal"><BadgeCheck className="size-3" /> Career page verified</Badge>
                ) : (
                  <Badge tone="amber"><CircleDashed className="size-3" /> Career page not verified</Badge>
                )}
              </div>
            </div>
            <div className="flex flex-wrap gap-2 sm:hidden">
              <ButtonAnchor href={company.website} leftIcon={<Globe className="size-4" />}>
                Official website
              </ButtonAnchor>
              {verified && (
                <ButtonAnchor href={company.careerPageUrl} variant="primary" rightIcon={<ExternalLink className="size-3.5" />}>
                  Career page
                </ButtonAnchor>
              )}
            </div>
          </div>
        </div>
      </Card>

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-[1fr_340px]">
        <div className="space-y-6">
          <Card>
            <CardHeader title={`About ${company.name}`} />
            <p className="px-5 pt-2 pb-5 text-[15px] leading-relaxed text-ink-600">{company.description}</p>
            {company.tags.length > 0 && (
              <div className="flex flex-wrap gap-1.5 border-t border-ink-100 px-5 py-4">
                {company.tags.map((t) => (
                  <span key={t} className="rounded-md bg-ink-50 px-2 py-0.5 text-[13px] text-ink-600 ring-1 ring-ink-200 ring-inset">
                    {t}
                  </span>
                ))}
              </div>
            )}
          </Card>

          <section>
            <div className="mb-3 flex items-end justify-between">
              <div>
                <h2 className="text-[18px] font-semibold tracking-tight text-ink-950">Available openings</h2>
                <p className="text-[13px] text-ink-500">
                  {catalog.hasLive
                    ? `${open.length} open ${open.length === 1 ? "listing" : "listings"} read from the official source`
                    : `${open.length} open demo ${open.length === 1 ? "listing" : "listings"} · each shows the source it is monitored from`}
                  {source?.lastSuccessAt && ` · checked ${formatRelative(source.lastSuccessAt)}`}
                </p>
              </div>
              {open.length > 0 && (
                <ButtonLink to={`/jobs?company=${company.id}`} variant="secondary" size="sm">
                  Open in Discover
                </ButtonLink>
              )}
            </div>
            {jobs.length === 0 ? (
              <EmptyState
                icon={<Inbox className="size-5" />}
                title="No openings listed"
                description={
                  !verified
                    ? "This company's career page couldn't be verified, so MATRIX doesn't list openings for it. We never fabricate vacancies."
                    : source && !source.automated
                      ? `MATRIX can't read openings from this career page automatically (${source.note?.toLowerCase() ?? "no machine-readable listings"}). Check the official career page.`
                      : source?.lastSuccessAt
                        ? "No openings are published on the official source right now."
                        : "No openings have been discovered for this company yet."
                }
              />
            ) : (
              <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
                {jobs.map((j) => (
                  <JobCard key={j.id} job={j} company={company} match={catalog.matches.get(j.id)} />
                ))}
              </div>
            )}
          </section>
        </div>

        <aside className="space-y-4">
          <CompanyContacts companyId={company.id} company={company.name} />
          <Card>
            <CardHeader title="Company facts" />
            <dl className="space-y-3 px-5 pt-3 pb-5 text-[13px]">
              <Fact icon={<Building2 className="size-3.5" />} label="Industry">{company.industry}</Fact>
              <Fact icon={<MapPin className="size-3.5" />} label="Headquarters">{company.headquarters}</Fact>
              <Fact icon={<MapPin className="size-3.5" />} label={`${company.city} presence`}>
                {company.presence}
                {company.gujaratAddress && <span className="mt-0.5 block text-[12px] text-ink-500">{company.gujaratAddress}</span>}
              </Fact>
              {company.founded && <Fact icon={<Calendar className="size-3.5" />} label="Founded">{company.founded}</Fact>}
              <Fact icon={<Globe className="size-3.5" />} label="Website">
                <a href={company.website} target="_blank" rel="noopener noreferrer" className="font-medium text-ink-900 hover:underline">
                  {hostname(company.website)}
                </a>
              </Fact>
              {source && (
                <Fact icon={<Radar className="size-3.5" />} label="How openings are found">
                  {SOURCE_LABEL[source.kind]}
                  {source.lastSuccessAt && (
                    <span className="mt-0.5 block text-[12px] text-ink-500">Last checked {formatRelative(source.lastSuccessAt)}</span>
                  )}
                </Fact>
              )}
              <Fact icon={<ExternalLink className="size-3.5" />} label="Career page">
                {verified ? (
                  <a href={company.careerPageUrl} target="_blank" rel="noopener noreferrer" className="font-medium break-all text-ink-900 hover:underline">
                    {hostname(company.careerPageUrl)}
                    {new URL(company.careerPageUrl).pathname.replace(/\/$/, "")}
                  </a>
                ) : (
                  <span className="text-amber-700">Career page not verified</span>
                )}
              </Fact>
            </dl>
          </Card>

          <Card>
            <CardHeader
              title="Latest discovered"
              description={catalog.hasLive ? "First seen on the official source" : "Discovery log (demo)"}
              action={<Radar className="size-4 text-ink-400" />}
            />
            {discoveryLog.length ? (
              <ol className="relative mx-5 mt-4 mb-5 space-y-4 border-l border-ink-200 pl-4">
                {discoveryLog.map((j) => (
                  <li key={j.id} className="relative">
                    <span className="absolute top-1.5 -left-[21px] size-2.5 rounded-full border-2 border-white bg-signal-500" />
                    <Link to={`/jobs/${j.id}`} className="text-[13px] font-medium text-ink-900 hover:underline">
                      {j.title}
                    </Link>
                    <p className="text-[12px] text-ink-500">First seen {formatDateTime(j.firstDiscoveredAt)}</p>
                  </li>
                ))}
                <li className="relative">
                  <span className="absolute top-1.5 -left-[21px] size-2.5 rounded-full border-2 border-white bg-ink-300" />
                  <p className="text-[12px] text-ink-500">Career page last checked {formatRelative(jobs[0].lastCheckedAt)}</p>
                </li>
              </ol>
            ) : (
              <p className="px-5 pt-3 pb-5 text-[13px] text-ink-500">Nothing discovered yet.</p>
            )}
          </Card>

          <Card>
            <CardHeader title="Verification sources" description={`Researched ${formatDate(company.verifiedOn)}`} />
            <ul className="space-y-2 px-5 pt-3 pb-5">
              {company.sources.map((s) => (
                <li key={s.url}>
                  <a href={s.url} target="_blank" rel="noopener noreferrer" className="group flex items-start gap-2 text-[13px]">
                    <ExternalLink className="mt-0.5 size-3.5 shrink-0 text-ink-400 group-hover:text-ink-900" />
                    <span>
                      <span className="font-medium text-ink-800 group-hover:underline">{s.label}</span>
                      <span className="block text-[12px] break-all text-ink-500">{s.url}</span>
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          </Card>

          <Notice tone="ink" icon={<Info className="size-4" />}>
            Company information is researched from official sources. Openings shown are demo records until live discovery launches.
          </Notice>
        </aside>
      </div>
    </div>
  );
}

function Fact({ icon, label, children }: { icon: React.ReactNode; label: string; children: React.ReactNode }) {
  return (
    // dt and dd sit directly in the group, as a description list needs; the icon hangs in the left padding
    <div className="relative min-w-0 pl-[26px]">
      <dt className="text-[12px] text-ink-500">
        <span className="absolute top-0.5 left-0 text-ink-400">{icon}</span>
        {label}
      </dt>
      <dd className="text-ink-800">{children}</dd>
    </div>
  );
}
