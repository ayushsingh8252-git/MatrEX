/**
 * Core domain types for MATRIX.
 *
 * These mirror the shapes we expect the future Rust REST API to return,
 * so swapping mock data for real endpoints should only touch `src/services`.
 */

export type ID = string;

/* ---------------------------------- Company ---------------------------------- */

export type Industry =
  | "IT Services"
  | "Product Engineering"
  | "Engineering R&D"
  | "SaaS"
  | "AI & Data"
  | "Fintech"
  | "PropTech"
  | "GovTech"
  | "Security & Telecom"
  | "Digital Operations"
  | "E-commerce";

/** How the career-page URL was checked during research. */
export type CareerPageStatus =
  | "verified" // URL linked from the official site and loaded during research
  | "not_verified"; // no official career page could be confirmed

/** What kind of footprint the company has. */
export type CompanyPresence = "Headquarters" | "Office" | "Development Centre" | "Hiring location";

/** Indian states currently covered by the directory. */
export const INDIAN_STATES = [
  "Gujarat",
  "Karnataka",
  "Tamil Nadu",
  "Telangana",
  "Kerala",
  "Andhra Pradesh",
] as const;
export type IndianState = (typeof INDIAN_STATES)[number];

/** Gujarat cities the directory covers. */
export const GUJARAT_CITIES = ["Ahmedabad", "Vadodara", "Gandhinagar", "Surat", "Rajkot"] as const;
export type GujaratCity = (typeof GUJARAT_CITIES)[number];

/** Cities covered across all listed states. */
export const INDIAN_CITIES = [
  ...GUJARAT_CITIES,
  "Bengaluru",
  "Chennai",
  "Hyderabad",
  "Thiruvananthapuram",
  "Kochi",
  "Visakhapatnam",
] as const;
export type CompanyCity = (typeof INDIAN_CITIES)[number];

export interface CompanySource {
  label: string;
  url: string;
}

export interface Company {
  id: ID;
  name: string;
  /** Short brand initials used when we do not host a logo. */
  initials: string;
  /** Brand-ish tint for the initials tile (hex). Purely decorative. */
  tint: string;
  website: string;
  careerPageUrl: string; // empty string when not verified
  careerPageStatus: CareerPageStatus;
  /** Careers/HR email published on the official careers page, used for apply by email. */
  applyEmail?: string;
  industry: Industry;
  tags: string[];
  /** Defaults to Gujarat for legacy records that predate multi-state coverage. */
  state?: IndianState;
  /** The city of the office below. */
  city: CompanyCity;
  presence: CompanyPresence;
  /** Address or locality as published on the official site, if any. */
  gujaratAddress?: string;
  headquarters: string;
  founded?: number;
  description: string;
  sources: CompanySource[];
  /** ISO date the record was last researched/verified. */
  verifiedOn: string;
  featured?: boolean;
}

/* ------------------------------------ Job ------------------------------------ */

export type JobType = "Full-time" | "Internship" | "Contract";
export type WorkMode = "On-site" | "Hybrid" | "Remote";
export type JobCategory =
  | "Engineering"
  | "Data & AI"
  | "Quality"
  | "Design"
  | "Product & Analysis"
  | "DevOps & Cloud"
  | "Sales & Growth"
  | "Embedded"
  | "Business & Operations";

export type JobStatus = "open" | "closed";
/** `demo` = simulated listing; `live` = verified from an official source. */
/** demo: labelled sample; live: read from an official career source; external: a job the candidate added by pasting its link (Apply Anywhere). */
export type VerificationStatus = "demo" | "live" | "external";

export interface SalaryRange {
  /** Lakhs per annum (INR). */
  minLpa: number;
  maxLpa: number;
}

export interface Job {
  id: ID;
  companyId: ID;
  title: string;
  category: JobCategory;
  type: JobType;
  workMode: WorkMode;
  location: string;
  /** `null` when the listing does not state an experience range. */
  experience: { min: number; max: number } | null;
  salary?: SalaryRange;
  skills: string[];
  summary: string;
  responsibilities: string[];
  /** Where the listing would be monitored from (company career page). */
  sourceUrl: string;
  postedAt: string; // ISO
  firstDiscoveredAt: string; // ISO
  lastCheckedAt: string; // ISO
  status: JobStatus;
  verification: VerificationStatus;
}

/* --------------------------------- Candidate --------------------------------- */

export interface Education {
  degree: string;
  institution: string;
  year: string;
}

export interface ResumeFile {
  name: string;
  sizeKb: number;
  uploadedAt: string;
  /** Server-side text extraction result. */
  parseStatus?: "pending" | "parsed" | "unsupported" | "failed";
  /** Skills found in the resume — suggestions, not yet in the profile. */
  extractedSkills?: string[];
}

export interface Candidate {
  id: ID;
  fullName: string;
  email: string;
  phone: string;
  currentLocation: string;
  preferredLocations: string[];
  totalExperienceYears: number;
  currentRole: string;
  currentCompany?: string;
  expectedSalaryLpa: number | null;
  skills: string[];
  preferredRoles: string[];
  education: Education[];
  resume: ResumeFile | null;
  headline?: string;
}

/* -------------------------------- Applications ------------------------------- */

export type ApplicationStatus =
  | "Prepared"
  | "Awaiting Approval"
  | "Submitted"
  | "Under Review"
  | "Interview"
  | "Rejected"
  | "Offer";

export interface ApplicationEvent {
  status: ApplicationStatus;
  at: string; // ISO
  note: string;
}

export interface Application {
  id: ID;
  jobId: ID;
  companyId: ID;
  status: ApplicationStatus;
  createdAt: string;
  updatedAt: string;
  appliedAt?: string;
  /** Interview date and note the candidate entered. */
  interviewAt?: string;
  interviewNote?: string;
  timeline: ApplicationEvent[];
  /** Sample data shipped with the demo, never a real application. */
  isDemo: boolean;
  /** What MATRIX can prove about the last time it sent this application; absent if it never did. */
  delivery?: "submitting" | "submitted_unverified" | "outcome_unknown" | "submitted_verified" | "failed" | "bounced";
}

/* --------------------------------- Activity ---------------------------------- */

export type ActivityKind = "job_discovered" | "profile_updated" | "application" | "company_checked";

export interface Activity {
  id: ID;
  kind: ActivityKind;
  title: string;
  description: string;
  at: string;
  jobId?: ID;
  companyId?: ID;
}

/* ---------------------------------- Matching --------------------------------- */

export interface MatchBreakdown {
  score: number; // 0–100
  matchedSkills: string[];
  missingSkills: string[];
  locationFit: boolean;
  /** `unknown` when the job does not state an experience range. */
  experienceFit: "under" | "within" | "over" | "unknown";
  /** The candidate marked this job "not interested". */
  hidden?: boolean;
  /** Pay against the expected salary; `unknown` when either isn't stated. */
  salaryFit?: "below" | "ok" | "unknown";
  /** Why learned preferences moved the score (only with learning on). */
  learned?: string[];
}

/* ------------------------------- Discovery ---------------------------------- */

export interface AppNotification {
  id: number;
  kind: "job_match";
  title: string;
  body: string;
  jobId?: string;
  companyId?: string;
  score?: number;
  createdAt: string;
  read: boolean;
}

/** How a company's openings are discovered. */
export interface SourceStatus {
  companyId: ID;
  kind: "lever" | "workable" | "workday" | "keka" | "jsonld" | "links" | "manual";
  /** false = MATRIX cannot read this career page automatically. */
  automated: boolean;
  note?: string;
  lastRunAt?: string;
  lastSuccessAt?: string;
  lastError?: string;
  openJobs: number;
}
