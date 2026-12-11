import { Link } from "react-router";
import { ExternalLink, Plus } from "lucide-react";
import { useAsync } from "@/hooks/useAsync";
import { api } from "@/services/api";
import { useAppState } from "@/store/AppState";
import { Card, CardHeader } from "@/components/ui/Card";

/**
 * Resume page: skills that would turn near-matches into strong ones, each
 * linked to the jobs it unlocks and to one free official resource. "I have
 * this" adds it to the profile (only if it's true; the candidate decides).
 */
export function SkillGapCard() {
  const { candidate, saveProfile, notify } = useAppState();
  const { data } = useAsync(api.insights, [candidate.skills.join("|"), candidate.currentRole]);
  if (!data || data.skillGap.length === 0) return null;
  const add = async (skill: string) => {
    try {
      await saveProfile({ ...candidate, skills: [...candidate.skills, skill] });
      notify({ tone: "success", title: `Added ${skill}` });
    } catch {
      notify({ tone: "warning", title: `Couldn't add ${skill}` });
    }
  };
  return (
    <Card id="skill-gap" className="scroll-mt-24">
      <CardHeader title="Skills that would unlock more jobs" description="Each one would turn current near-matches into strong matches (70%+)." />
      <ul className="divide-y divide-ink-100 px-5 pb-3 text-[13px]">
        {data.skillGap.map((g) => (
          <li key={g.skill} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
            <span>
              <span className="font-medium text-ink-900">{g.skill}</span>{" "}
              <Link to={`/jobs?q=${encodeURIComponent(g.skill)}`} className="text-ink-500 underline hover:text-ink-900">
                {g.unlocks} job{g.unlocks === 1 ? "" : "s"}
              </Link>
              {g.learn && (
                <a href={g.learn.url} target="_blank" rel="noreferrer" className="ml-2 inline-flex items-center gap-1 text-[12px] text-ink-500 hover:text-ink-900">
                  {g.learn.title} <ExternalLink className="size-3" />
                </a>
              )}
            </span>
            <button onClick={() => add(g.skill)} className="inline-flex items-center gap-1 text-[12px] font-medium text-ink-500 hover:text-ink-900">
              <Plus className="size-3.5" /> I have this
            </button>
          </li>
        ))}
      </ul>
    </Card>
  );
}
