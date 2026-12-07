import type { Company, Job, JobCategory, JobType, MatchBreakdown, WorkMode } from "@/types";

/** Job discovery filter model — pure functions so they're easy to move server-side later. */

export type ExperienceBand = "any" | "fresher" | "0-2" | "2-5" | "5-8" | "8+";
export type DatePosted = "any" | "1" | "3" | "7" | "14";
export type SortKey = "latest" | "match" | "experience" | "salary";

export interface JobFilters {
  q: string;
  locations: string[]; // city names, e.g. "Ahmedabad" | "Remote"
  workModes: WorkMode[];
  experience: ExperienceBand;
  types: JobType[];
  skills: string[];
  minSalary: number; // LPA, 0 = any
  companyId: string; // "" = any
  datePosted: DatePosted;
  categories: JobCategory[];
  includeClosed: boolean;
}

export const DEFAULT_FILTERS: JobFilters = {
  q: "",
  locations: [],
  workModes: [],
  experience: "any",
  types: [],
  skills: [],
  minSalary: 0,
  companyId: "",
  datePosted: "any",
  categories: [],
  includeClosed: false,
};

export const EXPERIENCE_OPTIONS: Array<{ value: ExperienceBand; label: string }> = [
  { value: "any", label: "Any experience" },
  { value: "fresher", label: "Fresher / Intern" },
  { value: "0-2", label: "0–2 years" },
  { value: "2-5", label: "2–5 years" },
  { value: "5-8", label: "5–8 years" },
  { value: "8+", label: "8+ years" },
];

export const DATE_OPTIONS: Array<{ value: DatePosted; label: string }> = [
  { value: "any", label: "Any time" },
  { value: "1", label: "Last 24 hours" },
  { value: "3", label: "Last 3 days" },
  { value: "7", label: "Last 7 days" },
  { value: "14", label: "Last 14 days" },
];

export const SALARY_OPTIONS = [0, 5, 10, 15, 20];

export const SORT_OPTIONS: Array<{ value: SortKey; label: string }> = [
  { value: "latest", label: "Latest first" },
  { value: "match", label: "Best match" },
  { value: "experience", label: "Experience (low → high)" },
  { value: "salary", label: "Salary (high → low)" },
];

const BANDS: Record<Exclude<ExperienceBand, "any">, [number, number]> = {
  fresher: [0, 0],
  "0-2": [0, 2],
  "2-5": [2, 5],
  "5-8": [5, 8],
  "8+": [8, 99],
};

function overlaps(job: Job, band: ExperienceBand) {
  if (band === "any") return true;
  // a listing that states no range can't be ruled out
  if (!job.experience) return true;
  const [lo, hi] = BANDS[band];
  if (band === "fresher") return job.experience.min === 0;
  return job.experience.min <= hi && job.experience.max >= lo;
}

export function jobLocationKey(job: Job): string {
  return job.workMode === "Remote" ? "Remote" : job.location.split(/[,/]/)[0].trim();
}

export function applyFilters(
  jobs: Job[],
  f: JobFilters,
  companies: Map<string, Company>,
): Job[] {
  const q = f.q.trim().toLowerCase();
  const now = Date.now();
  return jobs.filter((j) => {
    if (!f.includeClosed && j.status === "closed") return false;
    if (q) {
      const company = companies.get(j.companyId)?.name ?? "";
      const hay = [j.title, company, j.summary, j.category, ...j.skills].join(" ").toLowerCase();
      if (!q.split(/\s+/).every((term) => hay.includes(term))) return false;
    }
    if (f.locations.length && !f.locations.includes(jobLocationKey(j))) return false;
    if (f.workModes.length && !f.workModes.includes(j.workMode)) return false;
    if (!overlaps(j, f.experience)) return false;
    if (f.types.length && !f.types.includes(j.type)) return false;
    if (f.skills.length) {
      const js = j.skills.map((s) => s.toLowerCase());
      if (!f.skills.every((s) => js.includes(s.toLowerCase()))) return false;
    }
    if (f.minSalary && (!j.salary || j.salary.maxLpa < f.minSalary)) return false;
    if (f.companyId && j.companyId !== f.companyId) return false;
    if (f.datePosted !== "any") {
      const days = (now - new Date(j.postedAt).getTime()) / 864e5;
      if (days > Number(f.datePosted)) return false;
    }
    if (f.categories.length && !f.categories.includes(j.category)) return false;
    return true;
  });
}

export function sortJobs(jobs: Job[], key: SortKey, matches: Map<string, MatchBreakdown>): Job[] {
  const list = [...jobs];
  switch (key) {
    case "latest":
      return list.sort((a, b) => b.postedAt.localeCompare(a.postedAt));
    case "match":
      return list.sort((a, b) => (matches.get(b.id)?.score ?? 0) - (matches.get(a.id)?.score ?? 0));
    case "experience":
      // listings without a stated range go last
      return list.sort(
        (a, b) =>
          (a.experience?.min ?? 99) - (b.experience?.min ?? 99) || (a.experience?.max ?? 99) - (b.experience?.max ?? 99),
      );
    case "salary":
      return list.sort((a, b) => (b.salary?.maxLpa ?? -1) - (a.salary?.maxLpa ?? -1));
  }
}

export function countActive(f: JobFilters): number {
  return (
    f.locations.length +
    f.workModes.length +
    (f.experience !== "any" ? 1 : 0) +
    f.types.length +
    f.skills.length +
    (f.minSalary ? 1 : 0) +
    (f.companyId ? 1 : 0) +
    (f.datePosted !== "any" ? 1 : 0) +
    f.categories.length +
    (f.includeClosed ? 1 : 0)
  );
}

/** Most frequent skills across the catalog — used for the skills filter. */
export function topSkills(jobs: Job[], limit = 18): string[] {
  const counts = new Map<string, number>();
  for (const j of jobs) for (const s of j.skills) counts.set(s, (counts.get(s) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, limit).map(([s]) => s);
}
