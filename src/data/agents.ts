/**
 * Roadmap of the future AI agents (NOT implemented in Phase 1).
 * Used by the landing page and the AI Assistant page to set expectations.
 */
export interface AgentSpec {
  id: string;
  key: string;
  name: string;
  tagline: string;
  description: string;
  does: string[];
  guardrail: string;
  phase: "Phase 2" | "Phase 3" | "Phase 4";
}

export const AGENTS: AgentSpec[] = [
  {
    id: "discovery",
    key: "D",
    name: "Job Discovery Agent",
    tagline: "Watches official career pages",
    description: "Periodically checks each company's career page, detects changes and extracts structured job data.",
    does: ["Monitors company career pages on a schedule", "Detects newly published openings", "Extracts title, skills, experience and location"],
    guardrail: "Only reads public, official company sources.",
    phase: "Phase 2",
  },
  {
    id: "matching",
    key: "M",
    name: "Job Matching Agent",
    tagline: "Reads your resume, ranks openings",
    description: "Evaluates job requirements against your resume and preferences to recommend relevant vacancies.",
    does: ["Parses your resume into skills and experience", "Scores each opening with reasons", "Surfaces only roles above your threshold"],
    guardrail: "Explains every score — no black-box ranking.",
    phase: "Phase 2",
  },
  {
    id: "resume",
    key: "R",
    name: "Resume Optimisation Agent",
    tagline: "Tailors resumes and cover letters",
    description: "Customises your resume and drafts a relevant cover letter for a specific role.",
    does: ["Re-orders and rephrases real achievements", "Highlights skills the role asks for", "Drafts a role-specific cover letter"],
    guardrail: "Never invents experience, skills or credentials.",
    phase: "Phase 3",
  },
  {
    id: "application",
    key: "A",
    name: "Application Agent",
    tagline: "Fills forms, waits for your go-ahead",
    description: "Opens supported application pages, fills forms and prepares answers for your review.",
    does: ["Pre-fills supported application forms", "Prepares answers to screening questions", "Verifies successful submission"],
    guardrail: "Requests your approval before every submission.",
    phase: "Phase 3",
  },
  {
    id: "outreach",
    key: "O",
    name: "Recruiter Outreach Agent",
    tagline: "Drafts outreach to official channels",
    description: "Identifies publicly available official recruiting channels and drafts personalised messages.",
    does: ["Finds official, public recruiting contacts", "Drafts a personalised email", "Tracks responses where you authorise it"],
    guardrail: "Nothing is sent without your explicit approval.",
    phase: "Phase 4",
  },
];
