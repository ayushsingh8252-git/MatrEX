import { useState } from "react";
import { Link } from "react-router";
import { ChevronDown, Lightbulb } from "lucide-react";
import { useAsync } from "@/hooks/useAsync";
import { api } from "@/services/api";
import { useAppState } from "@/store/AppState";
import { NewBadge } from "@/components/ui/NewBadge";
import { markFeatureSeen } from "@/hooks/useFeatureSeen";
import { payRange, roleKindLabel } from "@/lib/insights";
import { cn } from "@/lib/cn";

/**
 * Overview: one collapsed line ("3 skills would unlock 14 more matches"),
 * opening to the skill gap, typical pay and demand. Every figure names
 * how many listings it comes from; small samples aren't shown at all.
 */
export function InsightsCard() {
  const { candidate } = useAppState();
  const { data } = useAsync(api.insights, [candidate]);
  const [open, setOpen] = useState(false);
  if (!data) return null;
  const unlock = data.skillGap.reduce((n, g) => Math.max(n, g.unlocks), 0);
  const headline =
    data.skillGap.length > 0
      ? unlock === 1
        ? "One new skill could add a strong match"
        : `${data.skillGap.length} skill${data.skillGap.length === 1 ? "" : "s"} could add up to ${unlock} strong matches`
      : data.salary?.salary
        ? `Typical pay for ${roleKindLabel(data.salary.roleKind)} roles: ${payRange(data.salary.salary)}`
        : data.trends.length > 0
          ? `Most openings right now: ${roleKindLabel(data.trends[0].roleKind)} roles`
          : null;
  if (!headline) return null;

  return (
    <div className="rounded-xl border border-ink-200/80 bg-white shadow-card">
      <button
        onClick={() => {
          setOpen((o) => !o);
          markFeatureSeen("insights");
        }}
        className="flex w-full items-center gap-3 px-4 py-3 text-left"
        aria-expanded={open}
      >
        <span className="grid size-8 shrink-0 place-items-center rounded-md bg-amber-50 text-amber-600 ring-1 ring-amber-200">
          <Lightbulb className="size-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2 text-[12px] font-medium tracking-wide text-ink-500 uppercase">
            Insights <NewBadge feature="insights" />
          </span>
          <span className="block text-[14px] leading-snug text-ink-900">{headline}</span>
        </span>
        <ChevronDown className={cn("size-4 text-ink-400 transition", open && "rotate-180")} />
      </button>
      {open && (
        <div className="grid gap-5 border-t border-ink-100 px-4 py-4 text-[13px] md:grid-cols-3">
          <div>
            <p className="mb-1.5 font-mono text-[12px] font-semibold tracking-wider text-ink-500 uppercase">Skills to add</p>
            {data.skillGap.length === 0 ? (
              <p className="text-ink-500">No single skill would turn a near-match into a strong one right now.</p>
            ) : (
              <ul className="space-y-1">
                {data.skillGap.map((g) => (
                  <li key={g.skill}>
                    <Link to={`/jobs?q=${encodeURIComponent(g.skill)}`} className="font-medium text-ink-900 hover:underline">
                      {g.skill}
                    </Link>{" "}
                    <span className="text-ink-500">
                      +{g.unlocks} strong match{g.unlocks === 1 ? "" : "es"}
                    </span>
                    {g.learn && (
                      <a href={g.learn.url} target="_blank" rel="noreferrer" className="ml-1 text-[12px] text-ink-400 underline hover:text-ink-900">
                        learn
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            )}
            <Link to="/profile#skill-gap" className="mt-2 inline-block text-[12px] text-ink-500 underline hover:text-ink-900">
              Add skills you have
            </Link>
          </div>
          <div>
            <p className="mb-1.5 font-mono text-[12px] font-semibold tracking-wider text-ink-500 uppercase">Typical pay</p>
            {data.salary?.salary ? (
              <p className="text-ink-700">
                {roleKindLabel(data.salary.roleKind)} roles{data.salary.city ? ` in ${data.salary.city}` : ""}:{" "}
                <span className="font-medium text-ink-900">{payRange(data.salary.salary)}</span>, median {data.salary.salary.median} LPA
                <span className="block text-[12px] text-ink-400">from {data.salary.salary.listings} listings that state pay</span>
              </p>
            ) : (
              <p className="text-ink-500">Not enough listings with pay for your kind of role yet (we need at least {data.minSample}).</p>
            )}
          </div>
          <div>
            <p className="mb-1.5 font-mono text-[12px] font-semibold tracking-wider text-ink-500 uppercase">Where the openings are</p>
            {data.trends.length === 0 ? (
              <p className="text-ink-500">Not enough listings yet.</p>
            ) : (
              <ul className="space-y-1 text-ink-700">
                {data.trends.map((t) => (
                  <li key={t.roleKind}>
                    <span className="text-ink-900 capitalize">{roleKindLabel(t.roleKind)}</span>: {t.jobs} listings
                    {t.new30d > 0 && <span className="text-ink-500">, {t.new30d} new this month</span>}
                  </li>
                ))}
              </ul>
            )}
          </div>
          {data.sample && <p className="text-[12px] text-amber-700 md:col-span-3">These figures come from sample listings, not real vacancies.</p>}
        </div>
      )}
    </div>
  );
}
