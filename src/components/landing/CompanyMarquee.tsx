import type { Company } from "@/types";
import { CompanyLogo } from "@/components/ui/CompanyLogo";

export function CompanyMarquee({ companies }: { companies: Company[] }) {
  if (!companies.length) return <div className="h-[104px]" />;
  const row = [...companies, ...companies];
  // About 5s per company, so the row drifts slowly however many there are.
  const duration = `${Math.max(60, companies.length * 5)}s`;
  return (
    <section className="relative border-y border-ink-200/70 bg-white/60 py-7" aria-label="Companies in the directory">
      <p className="text-center font-mono text-[11px] tracking-[0.16em] text-ink-400 uppercase">
        Indexing official career pages of Gujarat technology employers
      </p>
      <div className="mt-5 overflow-hidden mask-fade-x">
        <div className="flex w-max animate-marquee gap-3 hover:[animation-play-state:paused]" style={{ animationDuration: duration }}>
          {row.map((c, i) => (
            <div
              key={`${c.id}-${i}`}
              className="flex items-center gap-2.5 rounded-lg border border-ink-200/80 bg-white py-1.5 pr-3.5 pl-1.5 shadow-card"
              aria-hidden={i >= companies.length}
            >
              <CompanyLogo company={c} size="sm" />
              <span className="text-[13px] font-medium whitespace-nowrap text-ink-700">{c.name}</span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
