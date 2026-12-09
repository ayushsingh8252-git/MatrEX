import type { Candidate, Job, MatchBreakdown } from "@/types";

/**
 * Transparent, deterministic match score — the browser copy of the server's
 * `matching.rs`, used for the signed-out demo profile. Signed-in candidates
 * get scores from the API (`/api/me/matches`), computed the same way.
 *
 * Weights: skills 60 · experience 20 · location 10 · role 10
 */

const ALIASES: Record<string, string> = {
  "node": "node.js",
  "nodejs": "node.js",
  "reactjs": "react",
  "react.js": "react",
  "ts": "typescript",
  "js": "javascript",
  "postgres": "postgresql",
  "dotnet": ".net",
  "asp.net": ".net",
  "rest": "rest apis",
  "rest api": "rest apis",
};

const norm = (s: string) => {
  const k = s.trim().toLowerCase();
  return ALIASES[k] ?? k;
};

export function matchJob(candidate: Candidate, job: Job): MatchBreakdown {
  const mine = new Set(candidate.skills.map(norm));
  const matchedSkills = job.skills.filter((s) => mine.has(norm(s)));
  const missingSkills = job.skills.filter((s) => !mine.has(norm(s)));
  const skillRatio = job.skills.length ? matchedSkills.length / job.skills.length : 0;
  const skillPts = skillRatio * 60;

  const yrs = candidate.totalExperienceYears;
  const { min, max } = job.experience ?? { min: 0, max: 99 };
  let experienceFit: MatchBreakdown["experienceFit"] = job.experience ? "within" : "unknown";
  let expPts = job.experience ? 20 : 14;
  if (!job.experience) {
    // neutral: the listing doesn't say
  } else if (yrs < min) {
    experienceFit = "under";
    expPts = min - yrs <= 1 ? 12 : 4;
  } else if (yrs > max + 0.5) {
    experienceFit = "over";
    expPts = yrs - max <= 3 ? 14 : 6;
  }

  const prefs = candidate.preferredLocations.map((l) => l.toLowerCase());
  const loc = job.location.toLowerCase();
  const locationFit =
    prefs.some((p) => loc.includes(p)) || (job.workMode === "Remote" && prefs.includes("remote"));
  const locPts = locationFit ? 10 : 3;

  const title = job.title.toLowerCase();
  const roleWords = candidate.preferredRoles.flatMap((r) =>
    r.toLowerCase().split(/[\s/-]+/).filter((w) => w.length > 3 && !["developer", "engineer"].includes(w)),
  );
  const roleHit = candidate.preferredRoles.some((r) => title.includes(r.toLowerCase()));
  const rolePartial = roleWords.some((w) => title.includes(w));
  const rolePts = roleHit ? 10 : rolePartial ? 7 : 2;

  const score = Math.min(98, Math.round(skillPts + expPts + locPts + rolePts));
  return { score, matchedSkills, missingSkills, locationFit, experienceFit };
}

export function matchTone(score: number): "high" | "mid" | "low" {
  if (score >= 75) return "high";
  if (score >= 55) return "mid";
  return "low";
}

export function profileCompletion(c: Candidate): { percent: number; missing: string[] } {
  const checks: Array<[string, boolean]> = [
    ["Full name", !!c.fullName.trim()],
    ["Email", /\S+@\S+\.\S+/.test(c.email)],
    ["Phone", c.phone.replace(/\D/g, "").length >= 10],
    ["Current location", !!c.currentLocation.trim()],
    ["Preferred locations", c.preferredLocations.length > 0],
    ["Experience", c.totalExperienceYears > 0],
    ["Current role", !!c.currentRole.trim()],
    ["Expected salary", c.expectedSalaryLpa !== null && c.expectedSalaryLpa > 0],
    ["At least 5 skills", c.skills.length >= 5],
    ["Preferred roles", c.preferredRoles.length > 0],
    ["Education", c.education.length > 0],
    ["Resume", !!c.resume],
  ];
  const done = checks.filter(([, ok]) => ok).length;
  return {
    percent: Math.round((done / checks.length) * 100),
    missing: checks.filter(([, ok]) => !ok).map(([label]) => label),
  };
}
