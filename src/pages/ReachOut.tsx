import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { BadgeCheck, Briefcase, Building2, ChevronDown, Info, MapPin, Search, Send, TrendingUp, UserRound, Users } from "lucide-react";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { useAsync } from "@/hooks/useAsync";
import { useCatalog } from "@/hooks/useCatalog";
import { markFeatureSeen } from "@/hooks/useFeatureSeen";
import { api, type CompanyContact, type ContactsToday } from "@/services/api";
import { useAppState } from "@/store/AppState";
import { PageHeader } from "@/components/layout/AppLayout";
import { Card, CardHeader } from "@/components/ui/Card";
import { CompanyLogo } from "@/components/ui/CompanyLogo";
import { ButtonLink } from "@/components/ui/Button";
import { EmptyState, Notice, Skeleton } from "@/components/ui/Feedback";
import { ContactList } from "@/components/contacts/ContactList";
import { formatRelative } from "@/lib/date";
import { payRange, roleKindLabel } from "@/lib/insights";
import { cn } from "@/lib/cn";

type Company = ContactsToday["companies"][number];
type Show = "todo" | "all" | "done";
type Who = "any" | "hr" | "founder";

const GROUPS: { title: string; roles: CompanyContact["role"][] }[] = [
  { title: "HR & careers", roles: ["hr"] },
  { title: "Founders & leadership", roles: ["founder", "leadership"] },
  { title: "Company", roles: ["general"] },
];

/**
 * Reach Out: companies whose open jobs match you, with the HR, careers and
 * founder contacts they publish on their own websites. Beside it, hiring
 * activity and industry trends from MATRIX's own crawl.
 */
export default function ReachOut() {
  useDocumentTitle("Reach Out");
  const { candidate } = useAppState();
  const { catalog } = useCatalog();
  const [data, setData] = useState<ContactsToday>();
  const [error, setError] = useState(false);
  const [all, setAll] = useState(false);
  const [show, setShow] = useState<Show>("todo");
  const [who, setWho] = useState<Who>("any");
  const [city, setCity] = useState("");
  const [q, setQ] = useState("");

  useEffect(() => {
    markFeatureSeen("contacts");
    api
      .contactsToday(all)
      .then((d) => {
        setData(d);
        setError(false);
      })
      .catch(() => setError(true));
  }, [all, candidate.skills.join("|"), candidate.currentRole]);

  const companies = data?.companies ?? [];
  const contacted = (c: Company) => c.contacts.some((x) => x.contacted);
  const cities = useMemo(() => [...new Set(companies.map((c) => c.city).filter(Boolean) as string[])].sort(), [companies]);
  const shown = companies.filter((c) => {
    if (show === "todo" && contacted(c)) return false;
    if (show === "done" && !contacted(c)) return false;
    if (who === "hr" && !c.contacts.some((x) => x.role === "hr")) return false;
    if (who === "founder" && !c.contacts.some((x) => x.role === "founder" || x.role === "leadership")) return false;
    if (city && c.city !== city) return false;
    if (q && !`${c.company} ${c.jobs.map((j) => j.title).join(" ")}`.toLowerCase().includes(q.toLowerCase())) return false;
    return true;
  });
  const update = (companyId: string, c: CompanyContact) =>
    setData((d) => d && { ...d, companies: d.companies.map((x) => (x.companyId === companyId ? { ...x, contacts: x.contacts.map((y) => (y.id === c.id ? c : y)) } : x)) });

  const withHr = companies.filter((c) => c.contacts.some((x) => x.role === "hr")).length;
  const doneCount = companies.filter(contacted).length;
  const weekAgo = Date.now() - 7 * 864e5;
  const fresh = companies.reduce((n, c) => n + c.contacts.filter((x) => new Date(x.lastVerifiedAt).getTime() > weekAgo).length, 0);

  return (
    <>
      <PageHeader
        title={
          <>
            Reach <span className="text-signal-600 italic">out.</span>
          </>
        }
        description="The people companies list on their own websites to contact about jobs, at companies whose open roles match you."
      />

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1fr_360px]">
        <div className="min-w-0 space-y-4">
          {/* summary and filters only once there is something to count or narrow */}
          {(!data || companies.length > 0) && (
          <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat icon={Building2} label="Companies to reach" value={data ? data.totalCompanies : undefined} hint="open roles match you" />
            <Stat icon={UserRound} label="With an HR contact" value={data ? withHr : undefined} hint={data && !all && data.totalCompanies > companies.length ? `of today's ${companies.length}` : "HR or careers"} />
            <Stat icon={Send} label="Contacted today" value={data ? `${data.outreachToday}/${data.dailyLimit}` : undefined} hint={`${doneCount} companies so far`} />
            <Stat icon={BadgeCheck} label="Checked this week" value={data ? fresh : undefined} hint="contacts re-read on their site" />
          </div>

          {/* filters */}
          <div className="flex flex-col gap-2 rounded-xl border border-ink-200/80 bg-white p-3 shadow-card sm:flex-row sm:flex-wrap sm:items-center">
            <Segmented
              value={show}
              onChange={setShow}
              options={[
                ["todo", "To contact"],
                ["done", "Contacted"],
                ["all", "All"],
              ]}
            />
            <Segmented
              value={who}
              onChange={setWho}
              options={[
                ["any", "Any contact"],
                ["hr", "HR & careers"],
                ["founder", "Founders"],
              ]}
            />
            {cities.length > 1 && (
              <select value={city} onChange={(e) => setCity(e.target.value)} className="h-10 rounded-lg border border-ink-200 bg-white px-2 text-[13px] text-ink-700 sm:h-8" aria-label="City">
                <option value="">All cities</option>
                {cities.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            )}
            <label className="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-lg border border-ink-200 px-2.5 sm:h-8">
              <Search className="size-3.5 text-ink-400" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Company or role" aria-label="Search companies or roles" className="min-w-0 flex-1 bg-transparent text-[13px] outline-none" />
            </label>
          </div>
          </>
          )}

          {error && <Notice icon={<Info className="size-4" />}>Couldn't load contacts. Refresh to try again.</Notice>}
          {!data && !error && [0, 1, 2].map((i) => <Skeleton key={i} className="h-40 w-full rounded-xl" />)}
          {data && companies.length === 0 && (
            <EmptyState
              icon={<Users className="size-5" />}
              title="No companies to reach yet"
              description="This fills in as MATRIX finds open roles that match you at companies that publish a contact. More skills and preferred roles on your profile mean more matches."
              action={<ButtonLink to="/profile" variant="secondary">Update my profile</ButtonLink>}
            />
          )}
          {data && companies.length > 0 && shown.length === 0 && <p className="px-1 text-[13px] text-ink-500">Nothing matches these filters.</p>}

          {shown.map((c) => (
            <CompanyCard key={c.companyId} c={c} logo={catalog?.companyMap.get(c.companyId)} onChange={(x) => update(c.companyId, x)} />
          ))}

          {data && !all && data.totalCompanies > companies.length && (
            <button onClick={() => setAll(true)} className="w-full rounded-xl border border-dashed border-ink-300 py-3 text-[13px] font-medium text-ink-600 hover:border-ink-500 hover:text-ink-900">
              Show all {data.totalCompanies} companies
            </button>
          )}
          {data && companies.length > 0 && (
            <p className="px-1 text-[12px] leading-relaxed text-ink-400">
              Only contacts each company publishes on its own website, re-checked weekly; anything not seen for {data.freshDays} days is hidden, and a reported
              bounce hides it at once. Write to people one at a time about a real opening: you can mark up to {data.dailyLimit} a day.
            </p>
          )}
        </div>

        <aside className="space-y-5">
          <HiringActivityCard />
          <TrendsCard />
          <Card className="p-5">
            <p className="text-[14px] font-semibold text-ink-950">Reaching out well</p>
            <ul className="mt-2 space-y-1.5 text-[13px] leading-relaxed text-ink-600">
              <li>Name the role you saw and one reason you fit it, in three or four lines.</li>
              <li>Write to the HR or careers contact first; a founder only at small companies.</li>
              <li>Attach your resume; send one follow-up after a week, not more.</li>
              <li>Call office numbers in working hours, and only about a listed opening.</li>
            </ul>
          </Card>
        </aside>
      </div>
    </>
  );
}

function Stat({ icon: Icon, label, value, hint }: { icon: typeof Users; label: string; value?: number | string; hint: string }) {
  return (
    <div className="rounded-xl border border-ink-200/80 bg-white p-4 shadow-card">
      <div className="flex items-center justify-between">
        <span className="text-[12px] font-medium text-ink-500">{label}</span>
        <Icon className="size-3.5 text-ink-400" />
      </div>
      {value === undefined ? <Skeleton className="mt-2 h-7 w-10" /> : <p className="mt-2 text-[26px] leading-none font-semibold text-ink-950 tabular-nums">{value}</p>}
      <p className="mt-1.5 text-[12px] text-ink-500">{hint}</p>
    </div>
  );
}

function Segmented<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: [T, string][] }) {
  return (
    <div className="inline-flex rounded-lg bg-ink-100 p-0.5">
      {options.map(([v, l]) => (
        <button
          key={v}
          onClick={() => onChange(v)}
          className={cn("min-h-9 rounded-md px-2.5 py-1 text-[13px] font-medium transition sm:min-h-0", value === v ? "bg-white text-ink-950 shadow-sm" : "text-ink-500 hover:text-ink-900")}
        >
          {l}
        </button>
      ))}
    </div>
  );
}

function CompanyCard({ c, logo, onChange }: { c: Company; logo?: Parameters<typeof CompanyLogo>[0]["company"]; onChange: (x: CompanyContact) => void }) {
  const [open, setOpen] = useState(true);
  const done = c.contacts.some((x) => x.contacted);
  const newest = Math.max(...c.contacts.map((x) => new Date(x.firstSeenAt).getTime()));
  const isNew = Date.now() - newest < 7 * 864e5;
  return (
    <Card className="overflow-hidden">
      <div className="flex items-start gap-3 p-4">
        {logo ? <CompanyLogo company={logo} /> : <span className="grid size-10 place-items-center rounded-lg bg-ink-100 text-ink-500"><Building2 className="size-4" /></span>}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <Link to={`/companies/${c.companyId}`} className="text-[15px] font-semibold text-ink-950 hover:underline">
              {c.company}
            </Link>
            {done && <span className="rounded-full bg-signal-50 px-2 py-0.5 text-[12px] font-medium text-signal-700 ring-1 ring-signal-200">Contacted</span>}
            {!done && isNew && <span className="rounded-full bg-sky-50 px-2 py-0.5 text-[12px] font-medium text-sky-700 ring-1 ring-sky-200">New contact</span>}
          </div>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[12px] text-ink-500">
            {c.city && (
              <span className="inline-flex items-center gap-1">
                <MapPin className="size-3" /> {c.city}
              </span>
            )}
            {c.industry && <span>{c.industry}</span>}
            <span className="inline-flex items-center gap-1">
              <Briefcase className="size-3" /> {c.openJobs} open, {c.matchingJobs} match you
            </span>
          </p>
        </div>
        <div className="text-right">
          <p className="text-[20px] leading-none font-semibold text-ink-950 tabular-nums">{c.bestScore}%</p>
          <p className="text-[12px] text-ink-400">best match</p>
        </div>
      </div>

      <div className="border-t border-ink-100 bg-ink-50/50 px-4 py-2.5">
        <p className="text-[12px] font-semibold tracking-wide text-ink-500 uppercase">Why reach out</p>
        <ul className="mt-1 space-y-0.5 text-[13px]">
          {c.jobs.map((j) => (
            <li key={j.id} className="flex items-center justify-between gap-3">
              <Link to={`/jobs/${j.id}`} className="truncate text-ink-800 hover:underline">
                {j.title}
              </Link>
              <span className="shrink-0 text-ink-500 tabular-nums">{j.score}% match</span>
            </li>
          ))}
        </ul>
      </div>

      <div className="px-4 pt-2 pb-3">
        <button onClick={() => setOpen((o) => !o)} className="flex w-full items-center justify-between text-[12px] font-semibold text-ink-600">
          {c.contacts.length} published contact{c.contacts.length === 1 ? "" : "s"}
          <ChevronDown className={cn("size-3.5 transition", open && "rotate-180")} />
        </button>
        {open &&
          GROUPS.map((g) => {
            const list = c.contacts.filter((x) => g.roles.includes(x.role));
            if (list.length === 0) return null;
            return (
              <div key={g.title} className="mt-2">
                <p className="text-[12px] font-medium text-ink-400">{g.title}</p>
                <ContactList contacts={list} company={c.company} jobTitle={c.jobs[0]?.title} onChange={onChange} />
              </div>
            );
          })}
      </div>
    </Card>
  );
}

function HiringActivityCard() {
  const { data } = useAsync(api.hiringActivity, []);
  if (!data) return <Skeleton className="h-64 w-full rounded-xl" />;
  return (
    <Card>
      <CardHeader
        title="Hiring activity"
        description={data.lastCrawl ? `From company career pages, updated ${formatRelative(data.lastCrawl)}` : "From company career pages"}
      />
      <div className="space-y-4 px-5 pb-5">
        <div className="grid grid-cols-2 gap-2 text-center">
          <Mini label="Open roles" value={data.openJobs} />
          <Mini label="Companies hiring" value={data.hiringCompanies} />
          <Mini label="New this week" value={data.newThisWeek} />
          <Mini label="Closed this week" value={data.closedThisWeek} />
        </div>
        {data.busiest.length > 0 && (
          <div>
            <p className="mb-1 text-[12px] font-semibold tracking-wide text-ink-500 uppercase">Most new roles this week</p>
            <ul className="space-y-1.5 text-[13px]">
              {data.busiest.map((b) => (
                <li key={b.companyId}>
                  <Link to={`/companies/${b.companyId}`} className="font-medium text-ink-900 hover:underline">
                    {b.company}
                  </Link>{" "}
                  <span className="text-ink-500">posted {b.newRoles} new role{b.newRoles === 1 ? "" : "s"}</span>
                  <span className="block truncate text-[12px] text-ink-400">{b.titles.join(" · ")}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {data.newest.length > 0 && (
          <div>
            <p className="mb-1 text-[12px] font-semibold tracking-wide text-ink-500 uppercase">Just posted</p>
            <ul className="space-y-1 text-[13px]">
              {data.newest.map((j) => (
                <li key={j.id} className="flex items-baseline justify-between gap-2">
                  <Link to={`/jobs/${j.id}`} className="truncate text-ink-800 hover:underline">
                    {j.title} <span className="text-ink-400">· {j.company}</span>
                  </Link>
                  <span className="shrink-0 text-[12px] text-ink-400">{formatRelative(j.foundAt)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {data.sample && <p className="text-[12px] text-amber-700">These are sample listings: real ones appear after the first crawl.</p>}
      </div>
    </Card>
  );
}

function Mini({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-lg bg-ink-50 px-2 py-2">
      <p className="text-[18px] leading-none font-semibold text-ink-950 tabular-nums">{value}</p>
      <p className="mt-1 text-[12px] text-ink-500">{label}</p>
    </div>
  );
}

function TrendsCard() {
  const { data } = useAsync(api.insights, []);
  if (!data) return null;
  if (data.trends.length === 0 && !data.salary?.salary) return null;
  const max = Math.max(1, ...data.trends.map((t) => t.jobs));
  return (
    <Card>
      <CardHeader title="Industry trends" description={`Roles with at least ${data.minSample} listings`} action={<TrendingUp className="size-4 text-ink-400" />} />
      <div className="space-y-4 px-5 pb-5">
        {data.trends.length > 0 && (
          <ul className="space-y-2">
            {data.trends.map((t) => (
              <li key={t.roleKind} className="text-[13px]">
                <div className="flex items-baseline justify-between">
                  <span className="font-medium text-ink-900 capitalize">{roleKindLabel(t.roleKind)}</span>
                  <span className="text-ink-500 tabular-nums">
                    {t.jobs} roles{t.new30d > 0 ? `, ${t.new30d} new` : ""}
                  </span>
                </div>
                <span className="mt-1 block h-1.5 rounded-full bg-ink-100">
                  <span className="block h-1.5 rounded-full bg-signal-500" style={{ width: `${(t.jobs / max) * 100}%` }} />
                </span>
                {t.salary && <span className="mt-0.5 block text-[12px] text-ink-400">Typical pay {payRange(t.salary)} (from {t.salary.listings} listings)</span>}
                {t.topSkills.length > 0 && <span className="block text-[12px] text-ink-400">Most asked: {t.topSkills.slice(0, 4).map((s) => s.skill).join(", ")}</span>}
              </li>
            ))}
          </ul>
        )}
        {data.salary?.salary && (
          <p className="rounded-lg bg-ink-50 px-3 py-2 text-[13px] text-ink-700">
            For your kind of role ({roleKindLabel(data.salary.roleKind)}{data.salary.city ? `, ${data.salary.city}` : ""}): typically{" "}
            <b>{payRange(data.salary.salary)}</b>, from {data.salary.salary.listings} listings.
          </p>
        )}
      </div>
    </Card>
  );
}
