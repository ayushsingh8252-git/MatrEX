import type { Candidate, Job, MatchBreakdown } from "@/types";

/**
 * Transparent, deterministic match score: the browser copy of the server's
 * `matching.rs`, used for the signed-out demo profile. Signed-in candidates
 * get scores from the API (`/api/me/matches`), computed the same way. Keep
 * the two in step.
 *
 * Relevance 65 (skills, weighted, and the kind of role in the title) ·
 * experience 20 · location 15, then ×0.75 / ×0.55 for pay under 80% / 60% of the
 * expected salary, ×0.55 for an on-site job in a city the
 * candidate didn't choose, ×0.6 for a title two or more seniority levels
 * away, and ×0.6 for a job outside the candidate's field.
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

/** How much a skill says about fit. Skills most jobs list say little. */
function weight(key: string): number {
  if (["agile", "git", "jira", "excel", "networking", "stakeholder management", "project management", "requirements"].includes(key)) return 0.35;
  if (["html", "css", "sql", "rest apis", "linux"].includes(key)) return 0.6;
  return 1;
}
const SKILL_SMOOTHING = 1;

/** "Knowing A means knowing B" (MySQL → SQL); mirrors `IMPLIES` in skills.rs. */
const IMPLIES: Array<[string, string]> = [
  ["mysql", "sql"], ["postgresql", "sql"], ["sql server", "sql"], ["oracle", "sql"], ["next.js", "react"],
  ["redux", "react"], ["react native", "react"], ["react", "javascript"], ["vue.js", "javascript"],
  ["angular", "typescript"], ["typescript", "javascript"], ["node.js", "javascript"], ["express", "node.js"],
  ["nestjs", "node.js"], ["django", "python"], ["flask", "python"], ["fastapi", "python"], ["pandas", "python"],
  ["spring boot", "java"], ["laravel", "php"], ["wordpress", "php"], [".net core", ".net"],
  ["kubernetes", "docker"], ["deep learning", "machine learning"], ["pytorch", "deep learning"],
  ["tensorflow", "deep learning"], ["scikit-learn", "machine learning"], ["rag", "llms"], ["langchain", "llms"],
  ["langgraph", "langchain"], ["selenium", "test automation"], ["playwright", "test automation"],
  ["cypress", "test automation"], ["appium", "test automation"], ["rest assured", "api testing"],
  ["postman", "api testing"], ["salesforce", "crm"], ["dynamics 365", "crm"], ["tailwind css", "css"],
  ["embedded linux", "linux"], ["rtos", "embedded systems"],
];
/** Close alternatives (Angular for React) count for half; mirrors `SIMILAR`. */
const SIMILAR: string[][] = [
  ["mysql", "postgresql", "sql server", "oracle"], ["react", "angular", "vue.js"], ["aws", "azure", "gcp"],
  ["selenium", "playwright", "cypress"], ["pytorch", "tensorflow"], ["django", "flask", "fastapi"],
  ["power bi", "tableau"], ["figma", "adobe xd"], ["photoshop", "illustrator"], ["java", "kotlin"],
  ["flutter", "react native"], ["terraform", "ansible"], ["spark", "databricks"], ["snowflake", "databricks"],
  ["mongodb", "firebase"],
];

function withImplied(keys: Set<string>): Set<string> {
  const all = new Set(keys);
  for (let before = -1; before !== all.size; ) {
    before = all.size;
    for (const [from, to] of IMPLIES) if (all.has(from)) all.add(to);
  }
  return all;
}
const hasSimilar = (keys: Set<string>, key: string) =>
  SIMILAR.some((g) => g.includes(key) && g.some((k) => k !== key && keys.has(k)));

const ROLE_CONCEPTS: Array<[string, string[]]> = [
  ["frontend", ["frontend", "front end", "front-end", "react", "reactjs", "angular", "vue", "ui developer"]],
  ["backend", ["backend", "back end", "back-end"]],
  ["fullstack", ["fullstack", "full stack", "full-stack", "mern", "mean"]],
  ["node", ["node", "nodejs", "node.js"]],
  ["java", ["java", "spring"]],
  ["python", ["python", "django"]],
  ["php", ["php", "laravel", "wordpress"]],
  ["dotnet", [".net", "dotnet", "c#"]],
  ["golang", ["golang", "go developer"]],
  ["mobile", ["mobile", "android", "ios", "flutter", "react native"]],
  ["qa", ["qa", "quality assurance", "quality analyst", "tester", "testing", "test", "sdet", "verification"]],
  ["devops", ["devops", "cloud", "sre", "site reliability", "infrastructure", "infra"]],
  ["ai", ["ai", "ml", "machine learning", "data scientist", "llm", "genai", "deep learning", "nlp"]],
  ["data", ["data engineer", "data engineering", "etl"]],
  ["embedded", ["embedded", "firmware"]],
  ["hardware", ["hardware", "pcb", "schematic"]],
  ["mechanical", ["mechanical", "mcad", "draftsman"]],
  ["design", ["designer", "ui/ux", "ux", "graphic", "design"]],
  ["analyst", ["business analyst", "analyst"]],
  ["product", ["product manager", "product management", "product owner"]],
  ["project", ["project manager", "project coordinator", "delivery manager", "scrum master"]],
  ["sales", ["sales", "business development", "bde", "bdm", "account executive", "account manager", "sdr", "inside sales"]],
  ["marketing", ["marketing", "seo", "social media", "ppc", "performance marketer", "demand generation", "growth"]],
  ["content", ["content", "writer", "copywriter"]],
  ["recruiting", ["recruiter", "recruitment", "talent acquisition", "hiring"]],
  ["hr", ["hr", "human resources", "people operations"]],
  ["finance", ["accountant", "accounts", "finance", "billing", "revenue"]],
  ["support", ["support", "helpdesk", "system administrator", "system admin", "sysadmin"]],
  ["security", ["security", "soc"]],
  ["erp", ["d365", "dynamics", "odoo", "netsuite", "sap", "salesforce", "sharepoint", "power platform"]],
];

const RELATED_ROLES: Array<[string, string]> = [
  ["frontend", "fullstack"], ["backend", "fullstack"], ["node", "fullstack"], ["node", "backend"],
  ["java", "backend"], ["python", "backend"], ["php", "backend"], ["dotnet", "backend"], ["golang", "backend"],
  ["frontend", "design"], ["ai", "data"], ["ai", "python"], ["devops", "support"], ["devops", "security"],
  ["recruiting", "hr"], ["sales", "marketing"], ["marketing", "content"], ["analyst", "product"],
  ["product", "project"], ["embedded", "hardware"],
];

const ROLE_STOP = new Set([
  "developer", "engineer", "executive", "specialist", "senior", "sr", "junior", "jr", "lead", "manager",
  "intern", "trainee", "fresher", "the", "and", "of", "for", "with", "in", "i", "ii", "iii", "team", "principal",
  "head", "officer", "associate", "consultant", "expert", "job", "opening", "software", "it", "level", "l1",
  "l2", "l3", "staff", "assistant", "deputy", "group", "global", "india", "international", "domestic", "us",
  "shift", "remote", "hybrid", "onsite", "candidate", "position", "role",
]);

const isWordChar = (c: string | undefined) => !!c && /[\p{L}\p{N}]/u.test(c);

/** The role concepts a title or role phrase names. */
export function concepts(text: string): Set<string> {
  const lower = ` ${text.toLowerCase().replace(/[(),|–—&]/g, " ")} `;
  const out = new Set<string>();
  const used = new Set<string>();
  for (const [concept, words] of ROLE_CONCEPTS) {
    for (const w of words) {
      let i = lower.indexOf(w);
      while (i !== -1) {
        if (!isWordChar(lower[i - 1]) && !isWordChar(lower[i + w.length])) {
          out.add(concept);
          w.split(/[^\p{L}\p{N}]+/u).forEach((p) => used.add(p));
          break;
        }
        i = lower.indexOf(w, i + 1);
      }
    }
  }
  for (const w of lower.split(/[^\p{L}\p{N}]+/u)) {
    if (w.length > 3 && !ROLE_STOP.has(w) && !used.has(w)) out.add(w);
  }
  return out;
}

/** Known kinds of role a phrase names (no leftover words). */
const roleKinds = (text: string) => new Set([...concepts(text)].filter((c) => ROLE_CONCEPTS.some(([k]) => k === c)));

const STUDY_WORDS = [
  "student", "students", "fresher", "freshers", "pursuing", "undergraduate", "undergrad", "btech", "mtech", "b tech", "m tech",
  "be", "b e", "me", "bsc", "b sc", "msc", "m sc", "bca", "mca", "bcom", "b com", "bba", "bachelor", "bachelors", "diploma",
  "degree", "semester", "final year", "college", "university",
];

/** A role phrase that is a study status, not a job ("Final-year B.Tech", "MCA student"), as on the server. */
export function isStudyStatus(phrase: string): boolean {
  const t = ` ${phrase.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\s+/g, " ")} `;
  return STUDY_WORDS.some((w) => t.includes(` ${w} `));
}

const related = (a: Set<string>, b: Set<string>) =>
  RELATED_ROLES.some(([x, y]) => (a.has(x) && b.has(y)) || (a.has(y) && b.has(x)));

/** 0 intern/fresher, 1 junior, 2 senior or manager, 3 lead/principal/head; null when unsaid. */
export function titleLevel(title: string): number | null {
  const t = ` ${title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ")} `;
  const any = (ws: string[]) => ws.some((w) => t.includes(` ${w} `));
  if (any(["intern", "internship", "trainee", "fresher", "freshers", "apprentice", "graduate"])) return 0;
  if (any(["head", "director", "principal", "vp", "chief", "architect"]) || t.includes(" team lead") || t.includes(" tech lead") || (t.includes(" lead ") && !t.includes("lead generation"))) return 3;
  if (any(["senior", "sr", "manager", "sme"])) return 2;
  if (any(["junior", "jr", "associate"])) return 1;
  return null;
}

const yearsLevel = (y: number) => (y < 1 ? 0 : y < 4 ? 1 : y < 8 ? 2 : 3);

export function matchJob(candidate: Candidate, job: Job): MatchBreakdown {
  // a skill implied by one the candidate has counts; a close alternative counts half
  const mine = withImplied(new Set([...candidate.skills, ...(candidate.resume?.extractedSkills ?? [])].map(norm)));
  const matchedSkills = job.skills.filter((s) => mine.has(norm(s)));
  const missingSkills = job.skills.filter((s) => !mine.has(norm(s)));
  const totalW = job.skills.reduce((a, s) => a + weight(norm(s)), 0);
  const matchedW = matchedSkills.reduce((a, s) => a + weight(norm(s)), 0);
  const similarW = missingSkills.reduce((a, s) => a + (hasSimilar(mine, norm(s)) ? 0.5 * weight(norm(s)) : 0), 0);
  const skillFit = job.skills.length ? (matchedW + similarW) / (totalW + SKILL_SMOOTHING) : null;

  // a study status ("Final-year B.Tech") isn't a role; only the kinds of role it names count
  const all = [...candidate.preferredRoles, candidate.currentRole].map((r) => r.trim().toLowerCase()).filter(Boolean);
  const phrases = all.filter((r) => !isStudyStatus(r));
  const roles = new Set([...phrases.flatMap((r) => [...concepts(r)]), ...all.filter(isStudyStatus).flatMap((r) => [...roleKinds(r)])]);
  const title = job.title.toLowerCase();
  let roleFit: number | null = null;
  if (roles.size) {
    const jobRoles = concepts(job.title);
    roleFit = phrases.some((r) => title.includes(r)) ? 1 : [...jobRoles].some((r) => roles.has(r)) ? 0.85 : related(jobRoles, roles) ? 0.45 : 0;
  }
  const relevance =
    skillFit !== null && roleFit !== null ? 0.6 * skillFit + 0.4 * roleFit : skillFit ?? (roleFit !== null ? 0.8 * roleFit : 0.3);
  const fieldFactor = relevance < 0.1 ? 0.6 : 1;

  const level = titleLevel(job.title);
  let exp = job.experience;
  if (level === 0 && exp && exp.min > 1) exp = { min: 0, max: 1 };
  const yrs = candidate.totalExperienceYears;
  let experienceFit: MatchBreakdown["experienceFit"] = "unknown";
  let expPts = 0.7;
  if (exp) {
    if (yrs < exp.min) [experienceFit, expPts] = ["under", exp.min - yrs <= 1 ? 0.6 : 0.15];
    else if (yrs > exp.max + 0.5) [experienceFit, expPts] = ["over", yrs - exp.max <= 3 ? 0.7 : 0.3];
    else [experienceFit, expPts] = ["within", 1];
  }
  const gap = level === null ? 0 : level - yearsLevel(yrs);
  if (experienceFit === "unknown" && gap !== 0) experienceFit = gap > 0 ? "under" : "over";
  if (!exp && Math.abs(gap) === 1) expPts = 0.5;

  const prefs = [...candidate.preferredLocations, candidate.currentLocation].map((l) => l.trim().toLowerCase()).filter(Boolean);
  // only places the candidate chose mark other cities down; where they live alone doesn't
  const stated = candidate.preferredLocations.some((l) => l.trim());
  const loc = job.location.toLowerCase();
  const locationFit = job.workMode === "Remote" || prefs.some((p) => loc.includes(p));
  const unknownPlace = !loc.trim() || loc.includes("not stated");
  const [locPts, locFactor] = locationFit ? [1, 1] : !prefs.length || unknownPlace || !stated ? [0.6, 1] : [0, 0.55];
  const seniorityFactor = Math.abs(gap) >= 2 ? 0.6 : 1;

  // pay: only when both the job and the candidate state it (as on the server)
  const expected = candidate.expectedSalaryLpa ?? 0;
  const max = job.salary?.maxLpa ?? 0;
  let salaryFit: MatchBreakdown["salaryFit"] = "unknown";
  let salaryFactor = 1;
  if (expected > 0 && max > 0) {
    if (max < 0.6 * expected) [salaryFit, salaryFactor] = ["below", 0.55];
    else if (max < 0.8 * expected) [salaryFit, salaryFactor] = ["below", 0.75];
    else salaryFit = "ok";
  }

  const raw = (65 * relevance + 20 * expPts + 15 * locPts) * locFactor * seniorityFactor * fieldFactor * salaryFactor;
  const score = Math.max(0, Math.min(98, Math.round(raw)));
  return { score, matchedSkills, missingSkills, locationFit, experienceFit, salaryFit };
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
    // a student or fresher has 0 years, and that is complete
    ["Experience", c.totalExperienceYears > 0 || isStudyStatus(c.currentRole) || c.education.length > 0],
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
