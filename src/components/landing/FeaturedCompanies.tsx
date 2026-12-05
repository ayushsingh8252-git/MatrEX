import { Link } from "react-router";
import { ArrowRight, MapPin } from "lucide-react";
import type { Catalog } from "@/hooks/useCatalog";
import { SectionHeading, Accent } from "@/components/ui/SectionHeading";
import { ButtonLink } from "@/components/ui/Button";
import { CompanyLogo } from "@/components/ui/CompanyLogo";
import { Skeleton } from "@/components/ui/Feedback";

export function FeaturedCompanies({ catalog }: { catalog?: Catalog }) {
  const featured = catalog?.companies.filter((c) => c.featured) ?? [];
  return (
    <section id="companies" className="scroll-mt-24 border-t border-ink-200/70 bg-white py-20 sm:py-24">
      <div className="mx-auto max-w-7xl px-5 sm:px-8">
        <SectionHeading
          eyebrow="Featured companies"
          title={
            <>
              Vadodara's technology employers, <Accent>at the source.</Accent>
            </>
          }
          description="A researched directory of companies with a verified Vadodara presence. Each profile links to the official website and career page used for verification."
          action={
            <ButtonLink to="/companies" variant="secondary" rightIcon={<ArrowRight className="size-4" />}>
              View all {catalog?.companies.length ?? 20} companies
            </ButtonLink>
          }
        />

        <div className="mt-12 grid grid-cols-1 gap-px overflow-hidden rounded-xl border border-ink-200 bg-ink-200 sm:grid-cols-2 lg:grid-cols-4">
          {featured.length
            ? featured.map((c) => {
                const roles = catalog?.jobsByCompany.get(c.id)?.length ?? 0;
                return (
                  <Link
                    key={c.id}
                    to={`/companies/${c.id}`}
                    className="group relative flex flex-col bg-white p-6 transition hover:bg-ink-50/60"
                  >
                    <div className="flex items-center justify-between">
                      <CompanyLogo company={c} size="md" />
                      <ArrowRight className="size-4 -translate-x-1 text-ink-300 opacity-0 transition group-hover:translate-x-0 group-hover:opacity-100" />
                    </div>
                    <h3 className="mt-5 text-[15px] font-semibold tracking-tight text-ink-950">{c.name}</h3>
                    <p className="mt-1 text-[13px] text-ink-500">{c.industry}</p>
                    <div className="mt-5 flex items-center justify-between text-[12px] text-ink-500">
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="size-3" /> Vadodara · {c.presence}
                      </span>
                      <span className="font-mono tabular-nums">{roles} demo</span>
                    </div>
                  </Link>
                );
              })
            : Array.from({ length: 8 }).map((_, i) => (
                <div key={i} className="bg-white p-6">
                  <Skeleton className="size-10 rounded-lg" />
                  <Skeleton className="mt-5 h-4 w-2/3" />
                  <Skeleton className="mt-2 h-3 w-1/3" />
                </div>
              ))}
        </div>
      </div>
    </section>
  );
}
