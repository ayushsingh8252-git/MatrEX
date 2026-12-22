import { Link } from "react-router";
import { ArrowUpRight, BadgeCheck, CircleDashed, MapPin } from "lucide-react";
import type { Company } from "@/types";
import { hostname, pluralize } from "@/lib/format";
import { CompanyLogo } from "@/components/ui/CompanyLogo";
import { Badge } from "@/components/ui/Badge";

export function CompanyCard({ company, openRoles, live = false }: { company: Company; openRoles: number; live?: boolean }) {
  const verified = company.careerPageStatus === "verified";
  return (
    <article className="group relative flex flex-col rounded-xl border border-ink-200/80 bg-white p-5 shadow-card transition duration-200 hover:-translate-y-0.5 hover:border-ink-300 hover:shadow-lift">
      <div className="flex items-start justify-between gap-3">
        <CompanyLogo company={company} size="lg" />
        <ArrowUpRight className="size-4 text-ink-300 transition group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-ink-900" />
      </div>
      <h3 className="mt-4 text-[16px] font-semibold tracking-tight text-ink-950">
        <Link to={`/companies/${company.id}`} className="after:absolute after:inset-0 focus:outline-none">
          {company.name}
        </Link>
      </h3>
      <p className="mt-0.5 text-[12.5px] text-ink-500">{hostname(company.website)}</p>
      <p className="mt-3 line-clamp-3 text-[13.5px] leading-relaxed text-ink-600">{company.description}</p>

      <div className="mt-4 flex flex-wrap gap-1.5">
        <Badge tone="outline">{company.industry}</Badge>
        <Badge tone="outline">
          <MapPin className="size-3" />
          {[company.city, company.state].filter(Boolean).join(", ") || company.presence}
        </Badge>
      </div>

      <div className="mt-auto flex items-center justify-between gap-2 border-t border-ink-100 pt-3.5 text-[12.5px] [&:not(:first-child)]:mt-4">
        {verified ? (
          <span className="inline-flex items-center gap-1 text-signal-700">
            <BadgeCheck className="size-3.5" /> Career page verified
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 text-amber-700">
            <CircleDashed className="size-3.5" /> Career page not verified
          </span>
        )}
        <span className="font-medium text-ink-700 tabular-nums">{pluralize(openRoles, live ? "open role" : "demo role")}</span>
      </div>
    </article>
  );
}

export function CompanyCardSkeleton() {
  return (
    <div className="rounded-xl border border-ink-200/80 bg-white p-5 shadow-card">
      <div className="skeleton size-14 rounded-xl" />
      <div className="mt-4 skeleton h-4 w-1/2 rounded" />
      <div className="mt-2 skeleton h-3 w-1/3 rounded" />
      <div className="mt-4 space-y-2">
        <div className="skeleton h-3 w-full rounded" />
        <div className="skeleton h-3 w-5/6 rounded" />
      </div>
    </div>
  );
}
