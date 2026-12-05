import { BadgeCheck, CircleCheck, Globe, Radar, Sparkles } from "lucide-react";
import type { Catalog } from "@/hooks/useCatalog";
import { CompanyLogo } from "@/components/ui/CompanyLogo";
import { MatchRing } from "@/components/ui/MatchRing";
import { hostname } from "@/lib/format";
import { formatRelative } from "@/lib/date";
import { cn } from "@/lib/cn";
import { useAppState } from "@/store/AppState";

/**
 * Product visual for the hero: a "discovery console" rendered from the real
 * company directory and demo jobs. It illustrates the future agent pipeline:
 * career pages → detected openings → candidate match → approval.
 */
export function HeroVisual({ catalog }: { catalog?: Catalog }) {
  const firstName = useAppState().candidate.fullName.split(" ")[0] || "you";
  const sources = catalog?.companies.filter((c) => c.careerPageStatus === "verified").slice(0, 6) ?? [];
  const latest = catalog ? [...catalog.jobs].filter((j) => j.status === "open").sort((a, b) => b.postedAt.localeCompare(a.postedAt)).slice(0, 5) : [];
  const top = catalog
    ? [...catalog.jobs].filter((j) => j.status === "open").sort((a, b) => (catalog.matches.get(b.id)?.score ?? 0) - (catalog.matches.get(a.id)?.score ?? 0))[0]
    : undefined;
  const topMatch = top && catalog?.matches.get(top.id);
  const newIn24h = catalog?.jobs.filter((j) => j.status === "open" && Date.now() - new Date(j.postedAt).getTime() < 864e5).length ?? 0;
  const topCompany = top && catalog?.companyMap.get(top.companyId);

  return (
    <div className="relative mx-auto max-w-6xl">
      {/* floating annotations */}
      <div className="absolute -top-5 left-6 z-20 hidden items-center gap-2 rounded-lg border border-ink-200 bg-white px-3 py-2 text-[12px] shadow-lift md:flex">
        <BadgeCheck className="size-4 text-signal-600" />
        <span className="text-ink-700">Source: official career page</span>
      </div>
      {newIn24h > 0 && (
        <div className="absolute -top-5 right-8 z-20 hidden items-center gap-2 rounded-lg border border-ink-200 bg-white px-3 py-2 text-[12px] shadow-lift lg:flex">
          <span className="size-2 rounded-full bg-signal-500 animate-pulse-dot" />
          <span className="font-medium text-ink-900">+{newIn24h} new {newIn24h === 1 ? "role" : "roles"}</span>
          <span className="text-ink-500">in the last 24h</span>
        </div>
      )}

      <div className="relative overflow-hidden rounded-2xl border border-ink-800 bg-ink-950 shadow-float ring-1 ring-black/5">
        <div className="pointer-events-none absolute inset-0 bg-grid-dark opacity-60" />
        {/* chrome */}
        <div className="relative flex items-center justify-between border-b border-white/10 px-4 py-3">
          <div className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-full bg-white/15" />
            <span className="size-2.5 rounded-full bg-white/15" />
            <span className="size-2.5 rounded-full bg-white/15" />
          </div>
          <div className="hidden items-center gap-2 rounded-md bg-white/5 px-3 py-1 font-mono text-[11px] text-ink-300 sm:flex">
            <Globe className="size-3" /> matrix / discovery / vadodara
          </div>
          <span className="rounded border border-dashed border-amber-400/60 px-1.5 py-px font-mono text-[9.5px] font-semibold tracking-wider text-amber-300 uppercase">
            Preview · demo data
          </span>
        </div>

        <div className="relative grid gap-px bg-white/5 md:grid-cols-[1fr_1.35fr_1fr]">
          {/* sources */}
          <Panel title="Career pages" icon={<Radar className="size-3.5" />} meta={`${sources.length} sources`} className="hidden md:block">
            <ul className="space-y-1.5">
              {sources.map((c, i) => (
                <li key={c.id} className="relative flex items-center gap-2.5 overflow-hidden rounded-lg border border-white/5 bg-white/[0.03] px-2.5 py-2">
                  {i === 1 && (
                    <span className="pointer-events-none absolute inset-x-0 top-0 h-full bg-gradient-to-b from-transparent via-signal-400/15 to-transparent animate-scan" />
                  )}
                  <CompanyLogo company={c} size="sm" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[12px] font-medium text-white">{c.name}</p>
                    <p className="truncate font-mono text-[10px] text-ink-400">{hostname(c.careerPageUrl)}</p>
                  </div>
                  <span className={cn("size-1.5 rounded-full", i === 1 ? "bg-amber-400" : "bg-signal-400")} />
                </li>
              ))}
              {!sources.length && <SkeletonRows dark n={6} />}
            </ul>
          </Panel>

          {/* feed */}
          <Panel title="New openings detected" icon={<Sparkles className="size-3.5" />} meta="live feed">
            <ul className="space-y-2">
              {latest.map((j, i) => {
                const c = catalog!.companyMap.get(j.companyId)!;
                const m = catalog!.matches.get(j.id)!;
                return (
                  <li
                    key={j.id}
                    className="flex items-center gap-3 rounded-lg border border-white/5 bg-white/[0.04] p-2.5 animate-fade-up"
                    style={{ animationDelay: `${400 + i * 120}ms` }}
                  >
                    <CompanyLogo company={c} size="sm" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[12.5px] font-medium text-white">{j.title}</p>
                      <p className="truncate text-[11px] text-ink-400">
                        {c.name} · {formatRelative(j.postedAt)}
                      </p>
                    </div>
                    <span
                      className={cn(
                        "rounded px-1.5 py-0.5 font-mono text-[10.5px] font-semibold tabular-nums",
                        m.score >= 75 ? "bg-signal-400/15 text-signal-300" : "bg-white/10 text-ink-300",
                      )}
                    >
                      {m.score}%
                    </span>
                  </li>
                );
              })}
              {!latest.length && <SkeletonRows dark n={5} />}
            </ul>
          </Panel>

          {/* match */}
          <Panel title="Best match" icon={<CircleCheck className="size-3.5" />} meta={`for ${firstName}`} className="hidden md:block">
            {top && topMatch && topCompany ? (
              <div className="rounded-lg border border-white/10 bg-white/[0.04] p-3">
                <div className="flex items-center gap-3">
                  <div className="rounded-full bg-white p-0.5">
                    <MatchRing score={topMatch.score} size={46} />
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-[12.5px] font-semibold text-white">{top.title}</p>
                    <p className="truncate text-[11px] text-ink-400">{topCompany.name}</p>
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap gap-1">
                  {topMatch.matchedSkills.slice(0, 4).map((s) => (
                    <span key={s} className="rounded bg-signal-400/10 px-1.5 py-0.5 text-[10.5px] text-signal-300">
                      {s}
                    </span>
                  ))}
                </div>
                <ol className="mt-3 space-y-1.5 border-t border-white/10 pt-3 text-[11px]">
                  {["Resume tailored", "Cover letter drafted", "Awaiting your approval"].map((s, i) => (
                    <li key={s} className="flex items-center gap-2 text-ink-300">
                      <span
                        className={cn(
                          "grid size-4 place-items-center rounded-full text-[9px] font-bold",
                          i < 2 ? "bg-signal-400 text-ink-950" : "border border-amber-400 text-amber-300",
                        )}
                      >
                        {i < 2 ? "✓" : "•"}
                      </span>
                      {s}
                    </li>
                  ))}
                </ol>
              </div>
            ) : (
              <SkeletonRows dark n={3} />
            )}
            {catalog && (
              <dl className="mt-3 grid grid-cols-3 gap-px overflow-hidden rounded-lg border border-white/10 bg-white/10 text-center">
                {[
                  ["Sources", catalog.companies.filter((c) => c.careerPageStatus === "verified").length],
                  ["Open roles", catalog.jobs.filter((j) => j.status === "open").length],
                  ["Strong fits", [...catalog.matches.values()].filter((m) => m.score >= 75).length],
                ].map(([k, v]) => (
                  <div key={k} className="flex flex-col-reverse bg-ink-950 px-2 py-2.5">
                    <dt className="font-mono text-[9.5px] tracking-wide text-ink-400 uppercase">{k}</dt>
                    <dd className="text-[15px] font-semibold text-white tabular-nums">{v}</dd>
                  </div>
                ))}
              </dl>
            )}
          </Panel>
        </div>
      </div>
      {/* reflection fade */}
      <div className="pointer-events-none absolute inset-x-10 -bottom-10 h-20 rounded-full bg-ink-950/20 blur-3xl" />
    </div>
  );
}

function Panel({
  title,
  icon,
  meta,
  children,
  className,
}: {
  title: string;
  icon: React.ReactNode;
  meta: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("bg-ink-950 p-4", className)}>
      <div className="mb-3 flex items-center justify-between gap-3">
        <p className="inline-flex shrink-0 items-center gap-1.5 text-[11.5px] font-medium text-ink-200">
          <span className="text-signal-400">{icon}</span>
          {title}
        </p>
        <span className="truncate font-mono text-[10px] tracking-wide text-ink-500 uppercase">{meta}</span>
      </div>
      {children}
    </div>
  );
}

function SkeletonRows({ n, dark }: { n: number; dark?: boolean }) {
  return (
    <>
      {Array.from({ length: n }).map((_, i) => (
        <li key={i} className={cn("h-11 list-none rounded-lg", dark ? "bg-white/[0.04]" : "skeleton")} />
      ))}
    </>
  );
}
