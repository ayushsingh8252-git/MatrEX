/**
 * Data access layer — talks to the MATRIX Rust API.
 *
 * In development Vite proxies `/api` to the API (see vite.config.ts), so the
 * session cookie is same-origin. Set `VITE_API_BASE_URL` to call an API on
 * another origin (it must then list this site in CORS_ORIGIN).
 */
import type {
  Activity,
  AppNotification,
  Application,
  ApplicationStatus,
  Candidate,
  Company,
  Job,
  MatchBreakdown,
  SourceStatus,
} from "@/types";

export interface SessionUser {
  id: string;
  email: string;
  createdAt: string;
  /** Signs in with a password (false for Google and Telegram accounts). */
  hasPassword: boolean;
  /** Linked to a Google account. */
  google: boolean;
}

/** Real counts for the public pages (cached for a minute on the server). */
export interface PublicStats {
  candidates: number;
  joinedThisWeek: number;
  companies: number;
  verifiedCareerPages: number;
  liveJobs: number;
  newJobsThisWeek: number;
  applicationsSent: number;
}

export interface Settings {
  emailAlerts: boolean;
  weeklyDigest: boolean;
  minMatchForAlerts: number;
  /** Consent to AI help (profile facts to Groq, form screenshots to Google Gemini). */
  aiDrafts: boolean;
  /** Consent to learn from saved, hidden and ignored jobs (kept in "What MATRIX remembers"). */
  learnFromActivity: boolean;
  /** Consent to keep the resume's text, needed for tailored resumes. */
  keepResumeText: boolean;
  /** Keep assistant chats for 90 days (off until turned on). */
  keepChatHistory: boolean;
  /** Always true: agents can prepare, only the candidate approves. */
  requireApproval: boolean;
}

export interface StandardAnswer {
  key: string;
  question: string;
  hint: string;
  required: boolean;
  answer: string | null;
}

export interface CustomAnswer {
  key: string;
  question: string;
  answer: string;
}

export interface AnswerBank {
  standard: StandardAnswer[];
  custom: CustomAnswer[];
}

export interface PackField {
  key: string;
  label: string;
  value: string | null;
  source: "profile" | "answers";
  required: boolean;
}

/** What an application form would be filled with, and what is still missing. */
export interface ApplicationPack {
  applicationId: string;
  applyUrl: string;
  /** Careers email the company publishes, when known. */
  applyEmail?: string;
  /** "email" when the company takes applications by email, else "page". */
  channel: "email" | "page";
  ats: string;
  tier: "api" | "form" | "assist" | "account";
  resumeAttached: boolean;
  fields: PackField[];
  missing: string[];
  ready: boolean;
}

/* ---- application agent ---- */

export type AgentStepKind = "think" | "act" | "observe" | "ask" | "draft" | "approval" | "done" | "error";
export type AgentRunStatus =
  | "running"
  | "needs_input"
  | "awaiting_approval"
  | "browser"
  | "awaiting_submit"
  | "handoff"
  | "done"
  | "cancelled"
  | "failed";

export interface EmailDraft {
  to: string;
  subject: string;
  body: string;
  edited?: boolean;
  /** Written by AI (Phase E). */
  ai?: boolean;
  /** Still being written: the text grows as the step is re-sent. */
  streaming?: boolean;
}

export interface PageDraft {
  applyUrl: string;
  ats: string;
  fields: { label: string; value: string }[];
}

/** A step with a screenshot taken by MATRIX's cloud browser. */
export interface StepShot {
  shot?: true;
  /** The screenshot was deleted (30 days after the run ended). */
  shotPurged?: true;
}

export interface AskData {
  key: string;
  label: string;
  input: "text" | "resume";
  /** Every missing answer, so the web can ask for them in one form. */
  all?: { key: string; label: string; hint?: string | null }[];
}

export interface AgentStep {
  seq: number;
  kind: AgentStepKind;
  title: string;
  detail?: string;
  data?: EmailDraft | PageDraft | AskData | StepShot;
  at: string;
}

/** A question the company's form requires, and the answer it takes. */
export interface FormAsk {
  label: string;
  kind: "text" | "long" | "number" | "date" | "month" | "choice" | "multi" | "consent" | "fact" | "";
  options?: string[];
}

/** What was sent, and how MATRIX knows. */
export interface Submission {
  jobId: string;
  employer: string;
  applicationUrl: string;
  ats: string;
  method: "browser" | "matrix_email" | "candidate_page" | "candidate_email";
  target: string;
  resume?: { name: string; sha256: string } | null;
  status: "submitting" | "submitted_unverified" | "submitted_verified" | "failed" | "bounced";
  /** What is known about the result (migration 0033); null while sending. Unknown is never retried. */
  outcome?: "confirmed" | "unconfirmed" | "unknown" | "failed" | null;
  evidence?: { kind: string; text?: string; url?: string; reference?: string } | null;
  failureReason?: string | null;
  /** Emails only: what the mail system reported. "delivered" is the employer's mail server, not the employer confirming. */
  deliveryStatus?: "smtp_accepted" | "delivered" | "bounced" | "unknown" | null;
  deliveryAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AgentRun {
  id: string;
  applicationId: string;
  jobId: string;
  channel: "email" | "page";
  status: AgentRunStatus;
  draft?: EmailDraft | PageDraft;
  createdAt: string;
  updatedAt: string;
  steps: AgentStep[];
  /** MATRIX's cloud browser can fill this form. */
  cloudBrowser: boolean;
  /** MATRIX can send this approved email itself. */
  canSend?: boolean;
  /** QUEUED, PREPARING, NEEDS_INPUT, AUTH_REQUIRED, … */
  state?: string;
  submissionState?: string;
  /** Where the application is in the ATS state machine: FILLING, APPROVAL_REQUIRED, SUBMITTED_CONFIRMED, … */
  pipelineState?: string;
  /** Why it's with the candidate: auth_required, unconfirmed, rejected, … */
  stopCode?: string;
  submission?: Submission;
}

export const AGENT_ACTIVE: AgentRunStatus[] = ["running", "needs_input", "awaiting_approval", "browser", "awaiting_submit", "handoff"];

export interface AuditEntry {
  action: string;
  detail: Record<string, unknown>;
  at: string;
}

export interface ExtensionStatus {
  connected: boolean;
  createdAt?: string;
  lastUsedAt?: string;
}

export interface TelegramStatus {
  /** The server has a Telegram bot configured. */
  available: boolean;
  botUsername: string | null;
  connected: boolean;
  telegramUsername: string | null;
  alertsEnabled: boolean;
  linkedAt: string | null;
  /** The candidate blocked the bot in Telegram. */
  blocked: boolean;
}

/* ---------------------------------------------------------- Apply Anywhere */

/** extracting → ready, or needs_details (the candidate fills in what the page didn't say), or failed. */
export type JobLinkStatus = "extracting" | "ready" | "needs_details" | "failed";

/** A job link the candidate pasted, and what MATRIX read from it. */
export interface JobLink {
  id: string;
  url: string;
  normalizedUrl: string;
  /** The job board the link is on: Greenhouse, Lever, …, or "Company site". */
  ats: string;
  status: JobLinkStatus;
  /** How it was read: greenhouse_api, lever_api, …, jsonld, page, catalog, candidate. */
  method: string | null;
  /** high: the board's own data; medium: the page's job data; low: guessed from headings; candidate: typed by you. */
  confidence: "high" | "medium" | "low" | "candidate" | null;
  /** What the page didn't state. */
  missing: string[];
  /** Best guesses for the details form; companyFrom "link" means the name was taken from the address. */
  guess: { title?: string | null; company?: string | null; companyFrom?: string | null; location?: string | null };
  error: string | null;
  errorCode: string | null;
  attempts: number;
  canRetry: boolean;
  canEdit: boolean;
  /** MATRIX already lists this job: that listing is used. */
  fromCatalog: boolean;
  job: Job | null;
  company: Company | null;
  match: MatchBreakdown | null;
  application: { id: string; status: ApplicationStatus; runId: string | null; runStatus: string | null; submission: string | null } | null;
  duplicates: { applicationId: string; jobId: string; title: string; company: string; status: ApplicationStatus; submission: string | null }[];
  createdAt: string;
  updatedAt: string;
}

export interface JobLinkSummary {
  id: string;
  url: string;
  ats: string;
  status: JobLinkStatus;
  error: string | null;
  title: string | null;
  company: string | null;
  applicationStatus: ApplicationStatus | null;
  updatedAt: string;
}

export interface JobLinkDetails {
  title: string;
  company: string;
  location?: string;
  description?: string;
}

export class ApiError extends Error {
  status: number;
  /** Field-level validation messages, keyed by the request's field names. */
  fields: Record<string, string>;
  constructor(message: string, status = 500, fields: Record<string, string> = {}) {
    super(message);
    this.status = status;
    this.fields = fields;
  }
  /** True when no MATRIX API answered (network error, or no API deployed at this origin). */
  get offline() {
    return this.status === 0;
  }
}

const OFFLINE_MESSAGE = "Can't reach the MATRIX server. Check your connection and try again.";

export const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/$/, "");

/** Called whenever the API reports the session is gone (401). */
let onUnauthorized: (() => void) | null = null;
export function setUnauthorizedHandler(fn: (() => void) | null) {
  onUnauthorized = fn;
}

export type FeedbackKind = "problem" | "idea" | "question" | "other";

/** A message the student sent the MATRIX team from Settings, with any reply. */
export interface BetaFeedback {
  id: string;
  kind: FeedbackKind;
  message: string;
  page: string | null;
  runId: string | null;
  status: "new" | "seen" | "resolved";
  reply: string | null;
  createdAt: string;
  updatedAt: string;
}

async function http<T>(method: string, path: string, body?: unknown): Promise<T> {
  const init: RequestInit = { method, credentials: "include", headers: {} };
  if (body instanceof FormData) init.body = body;
  else if (body !== undefined) {
    init.body = JSON.stringify(body);
    (init.headers as Record<string, string>)["content-type"] = "application/json";
  }

  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}/api${path}`, init);
  } catch {
    throw new ApiError(OFFLINE_MESSAGE, 0);
  }

  if (res.status === 204) return undefined as T;
  const isJson = res.headers.get("content-type")?.includes("application/json");
  // The API always answers in JSON; anything else (a static host's 404 page,
  // a proxy error) means there is no API behind this origin.
  if (!isJson && (res.ok || res.status === 404 || res.status >= 500)) throw new ApiError(OFFLINE_MESSAGE, 0);
  const data = isJson ? await res.json().catch(() => null) : null;
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith("/auth/")) onUnauthorized?.();
    const err = data?.error;
    throw new ApiError(err?.message ?? defaultMessage(res.status), res.status, err?.fields ?? {});
  }
  return data as T;
}

function defaultMessage(status: number) {
  if (status === 413) return "That file is too large.";
  if (status >= 500) return "Something went wrong on our side. Please try again.";
  return "The request could not be completed.";
}

type ProfileInput = Omit<Candidate, "id" | "resume">;

export const api = {
  /* ---- public catalog ---- */
  listCompanies: () => http<Company[]>("GET", "/companies"),
  getCompany: (id: string) => http<Company>("GET", `/companies/${encodeURIComponent(id)}`),
  listJobs: () => http<Job[]>("GET", "/jobs"),
  /** Jobs the candidate added by link, with their employers (never in the catalog). */
  listMyJobs: () => http<{ jobs: Job[]; companies: Company[] }>("GET", "/me/external-jobs"),
  addJobLink: (url: string) => http<JobLink>("POST", "/me/apply-anywhere", { url }),
  listJobLinks: () => http<JobLinkSummary[]>("GET", "/me/apply-anywhere"),
  getJobLink: (id: string) => http<JobLink>("GET", `/me/apply-anywhere/${id}`),
  retryJobLink: (id: string) => http<JobLink>("POST", `/me/apply-anywhere/${id}/retry`),
  jobLinkDetails: (id: string, details: JobLinkDetails) => http<JobLink>("POST", `/me/apply-anywhere/${id}/details`, details),
  applyFromLink: (id: string) => http<{ applicationId: string; runId: string; intake: JobLink }>("POST", `/me/apply-anywhere/${id}/apply`),
  removeJobLink: (id: string) => http<void>("DELETE", `/me/apply-anywhere/${id}`),
  getJob: (id: string) => http<Job>("GET", `/jobs/${encodeURIComponent(id)}`),
  /** How each company's openings are discovered, and when they were last checked. */
  listSources: () => http<SourceStatus[]>("GET", "/sources"),

  /* ---- auth ---- */
  /** The signed-in user, or null when signed out. */
  me: () => http<{ user: SessionUser | null }>("GET", "/auth/me").then((r) => r.user),
  signup: (fullName: string, email: string, password: string, invite?: string) =>
    http<{ user: SessionUser }>("POST", "/auth/signup", { fullName, email, password, ...(invite ? { invite } : {}) }).then((r) => r.user),
  /** Which email an invite link is for, while the link still works. */
  invite: (token: string) => http<{ email: string; expiresAt: string }>("GET", `/auth/invite?token=${encodeURIComponent(token)}`),
  login: (email: string, password: string) =>
    http<{ user: SessionUser }>("POST", "/auth/login", { email, password }).then((r) => r.user),
  logout: () => http<void>("POST", "/auth/logout"),
  /** Ends every session and extension connection of this account, this one too. */
  logoutAll: () => http<void>("POST", "/auth/logout-all"),
  /** Which ways to sign in the server offers. */
  providers: () => http<{ password: boolean; google: boolean }>("GET", "/auth/providers"),
  /** Full-page address that starts Sign in with Google (returns to `next`). */
  googleSignInUrl: (next?: string | null) =>
    `${API_BASE_URL}/api/auth/google${next ? `?next=${encodeURIComponent(next)}` : ""}`,
  publicStats: () => http<PublicStats>("GET", "/stats"),

  /* ---- the signed-in candidate ---- */
  getProfile: () => http<Candidate>("GET", "/me/profile"),
  updateProfile: (p: ProfileInput) => http<Candidate>("PUT", "/me/profile", p),
  uploadResume: (file: File) => {
    const form = new FormData();
    form.append("file", file, file.name);
    return http<Candidate>("POST", "/me/resume", form);
  },
  deleteResume: () => http<Candidate>("DELETE", "/me/resume"),
  resumeFileUrl: `${API_BASE_URL}/api/me/resume/file`,

  listApplications: () => http<Application[]>("GET", "/me/applications"),
  createApplication: (jobId: string) => http<Application>("POST", "/me/applications", { jobId }),
  updateApplication: (id: string, status: ApplicationStatus, note?: string) =>
    http<Application>("PATCH", `/me/applications/${id}`, { status, note }),
  deleteApplication: (id: string) => http<void>("DELETE", `/me/applications/${id}`),
  getApplicationPack: (id: string) => http<ApplicationPack>("GET", `/me/applications/${id}/pack`),

  startAgent: (applicationId: string) => http<AgentRun>("POST", `/me/applications/${applicationId}/agent`),
  latestAgentRun: (applicationId: string) => http<AgentRun>("GET", `/me/applications/${applicationId}/agent`),
  getAgentRun: (id: string) => http<AgentRun>("GET", `/me/agent/runs/${id}`),
  agentEventsUrl: (id: string) => `${API_BASE_URL}/api/me/agent/runs/${id}/events`,
  answerAgent: (id: string, key: string, value = "") => http<AgentRun>("POST", `/me/agent/runs/${id}/answer`, { key, value }),
  answerAgentMany: (id: string, answers: Record<string, string>) => http<AgentRun>("POST", `/me/agent/runs/${id}/answers`, { answers }),
  approveAgent: (id: string, draft?: { subject: string; body: string }) => http<AgentRun>("POST", `/me/agent/runs/${id}/approve`, draft ?? {}),
  confirmAgent: (id: string) => http<AgentRun>("POST", `/me/agent/runs/${id}/confirm`),
  /** Settles an application MATRIX couldn't confirm: the company's confirmation arrived, or it didn't go through. */
  reconcileAgent: (id: string, received: boolean) => http<AgentRun>("POST", `/me/agent/runs/${id}/reconcile`, { received }),
  sendAgent: (id: string) => http<AgentRun>("POST", `/me/agent/runs/${id}/send`),
  /** Answers to the questions a form asked, saved for later forms; the browser fills it again. */
  retryAgent: (id: string, answers: { question: string; answer: string }[]) => http<AgentRun>("POST", `/me/agent/runs/${id}/retry`, { answers }),
  cancelAgent: (id: string) => http<AgentRun>("POST", `/me/agent/runs/${id}/cancel`),
  browserFillAgent: (id: string) => http<AgentRun>("POST", `/me/agent/runs/${id}/browser`),
  browserSubmitAgent: (id: string) => http<AgentRun>("POST", `/me/agent/runs/${id}/submit`),
  browserSelfAgent: (id: string) => http<AgentRun>("POST", `/me/agent/runs/${id}/self`),
  agentShotUrl: (id: string, seq: number) => `${API_BASE_URL}/api/me/agent/runs/${id}/shots/${seq}`,
  /** The cloud browser's live view during an "I'm not a robot" check. */
  agentLiveUrl: (id: string) => `${API_BASE_URL}/api/me/agent/runs/${id}/live`,
  agentLiveClick: (id: string, x: number, y: number) => http<void>("POST", `/me/agent/runs/${id}/live/click`, { x, y }),
  /** Characters the candidate reads off a picture code, typed into the page. */
  agentLiveType: (id: string, text: string) => http<void>("POST", `/me/agent/runs/${id}/live/type`, { text }),

  getAnswers: () => http<AnswerBank>("GET", "/me/answers"),
  setAnswer: (key: string, answer: string) => http<AnswerBank>("PUT", `/me/answers/${encodeURIComponent(key)}`, { answer }),
  addCustomAnswer: (question: string, answer: string) => http<AnswerBank>("POST", "/me/answers", { question, answer }),
  deleteAnswer: (key: string) => http<AnswerBank>("DELETE", `/me/answers/${encodeURIComponent(key)}`),

  listSaved: () => http<string[]>("GET", "/me/saved"),
  saveJob: (jobId: string) => http<string[]>("PUT", `/me/saved/${encodeURIComponent(jobId)}`),
  unsaveJob: (jobId: string) => http<string[]>("DELETE", `/me/saved/${encodeURIComponent(jobId)}`),
  /** Jobs marked "not interested" (hidden; similar roles score lower). */
  listHidden: () => http<string[]>("GET", "/me/hidden"),
  /** `reason` (optional) says why: it teaches MATRIX more than a plain hide. */
  hideJob: (jobId: string, reason?: HideReason) =>
    http<string[]>("PUT", `/me/hidden/${encodeURIComponent(jobId)}`, reason ? { reason } : undefined),
  recordImpressions: (surface: string, shown: string[], opened: string[]) =>
    http<{ recorded: boolean }>("POST", "/me/impressions", { surface, shown, opened }),
  unhideJob: (jobId: string) => http<string[]>("DELETE", `/me/hidden/${encodeURIComponent(jobId)}`),

  getSettings: () => http<Settings>("GET", "/me/settings"),
  getAudit: () => http<AuditEntry[]>("GET", "/me/audit"),
  updateSettings: (s: Settings) => http<Settings>("PUT", "/me/settings", s),

  /* ---- resume check, resume text, tailored resumes ---- */
  resumeCheck: () => http<ResumeCheck>("GET", "/me/resume/check"),
  getResumeDocument: () => http<ResumeDocument>("GET", "/me/resume/document"),
  saveResumeDocument: (sections: ResumeSection[]) => http<ResumeDocument>("PUT", "/me/resume/document", { sections }),
  rereadResumeDocument: () => http<ResumeDocument>("POST", "/me/resume/document/reread"),
  resumeDocumentFileUrl: () => `${API_BASE_URL}/api/me/resume/document/file`,
  /** ATS score, slop rate and what to add; without sections, for the uploaded file. Nothing is stored. */
  reviewResume: (sections?: ResumeSection[]) => http<ResumeReview>("POST", "/me/resume/review", { sections }),
  suggestResume: (sections: ResumeSection[]) => http<ResumeSuggestions>("POST", "/me/resume/suggest", { sections }),
  getTailored: (applicationId: string) => http<TailoredResume>("GET", `/me/applications/${applicationId}/tailor`),
  tailorResume: (applicationId: string, ai: boolean) => http<TailoredResume>("POST", `/me/applications/${applicationId}/tailor`, { ai }),
  chooseTailored: (applicationId: string, chosen: boolean) =>
    http<TailoredResume>("PUT", `/me/applications/${applicationId}/tailor/choose`, { chosen }),
  tailoredFileUrl: (applicationId: string) => `${API_BASE_URL}/api/me/applications/${applicationId}/tailor/file`,
  proposeResumeChange: (applicationId: string, instruction: string) =>
    http<ResumeProposal>("POST", `/me/applications/${applicationId}/tailor/change`, { instruction }),
  keepResumeChange: (applicationId: string) => http<TailoredResume>("PUT", `/me/applications/${applicationId}/tailor/change`),
  discardResumeChange: (applicationId: string) => http<TailoredResume>("DELETE", `/me/applications/${applicationId}/tailor/change`),

  getCoverLetter: (applicationId: string) => http<CoverLetter>("GET", `/me/applications/${applicationId}/cover-letter`),
  writeCoverLetter: (applicationId: string, ai: boolean) => http<CoverLetter>("POST", `/me/applications/${applicationId}/cover-letter`, { ai }),
  editCoverLetter: (applicationId: string, body: string) => http<CoverLetter>("PUT", `/me/applications/${applicationId}/cover-letter`, { body }),
  removeCoverLetter: (applicationId: string) => http<{ removed: boolean }>("DELETE", `/me/applications/${applicationId}/cover-letter`),
  coverLetterFileUrl: (applicationId: string) => `${API_BASE_URL}/api/me/applications/${applicationId}/cover-letter/file`,

  /* ---- follow-ups, interviews, next step ---- */
  listFollowUps: () => http<FollowUp[]>("GET", "/me/followups"),
  followUpDraft: (id: string) => http<FollowUpDraft>("GET", `/me/followups/${id}/draft`),
  sendFollowUp: (id: string, subject: string, body: string) => http<{ sent: boolean; to: string }>("POST", `/me/followups/${id}/send`, { subject, body }),
  skipFollowUp: (id: string) => http<{ skipped: boolean }>("POST", `/me/followups/${id}/skip`),
  setInterview: (applicationId: string, at: string | null, note: string) =>
    http<{ interviewAt: string | null; interviewNote: string | null }>("PUT", `/me/applications/${applicationId}/interview`, { at, note }),
  nextStep: () => http<NextStep | null>("GET", "/me/next-step"),

  /* ---- saved assistant chats ---- */
  listChats: () => http<ChatList>("GET", "/me/assistant/chats"),
  getChat: (id: string) => http<{ id: string; title: string; messages: ChatTurn[] }>("GET", `/me/assistant/chats/${id}`),
  deleteChat: (id: string) => http<{ deleted: number }>("DELETE", `/me/assistant/chats/${id}`),
  deleteAllChats: () => http<{ deleted: number }>("DELETE", "/me/assistant/chats"),

  /* ---- company contacts ---- */
  contactsToday: (all = false) => http<ContactsToday>("GET", `/me/contacts/today${all ? "?all=true" : ""}`),
  hiringActivity: () => http<HiringActivity>("GET", "/me/hiring-activity"),
  companyContacts: (companyId: string) => http<{ checkedAt: string | null; contacts: CompanyContact[]; freshDays: number }>("GET", `/me/companies/${companyId}/contacts`),
  markContacted: (id: string) => http<{ contacted: boolean; outreachToday: number; dailyLimit: number }>("POST", `/me/contacts/${id}/contacted`),
  unmarkContacted: (id: string) => http<{ contacted: boolean }>("DELETE", `/me/contacts/${id}/contacted`),
  reportContact: (id: string, reason: ContactReportReason) => http<{ reported: boolean }>("POST", `/me/contacts/${id}/report`, { reason }),
  requestContactRemoval: (value: string, reason: string) => http<{ removed: boolean }>("POST", "/contacts/removal", { value, reason }),

  /* ---- insights ---- */
  insights: () => http<Insights>("GET", "/me/insights"),
  jobSalaryInsight: (jobId: string) => http<MarketStat | null>("GET", `/jobs/${jobId}/salary-insight`),

  /* ---- memory and new features ---- */
  getMemory: () => http<MemoryState>("GET", "/me/memory"),
  forgetMemory: (id: string) => http<MemoryState>("DELETE", `/me/memory/${id}`),
  forgetMemoryKind: (kind: MemoryFact["kind"]) => http<MemoryState>("DELETE", `/me/memory?kind=${kind}`),
  getGoals: () => http<Goals>("GET", "/me/goals"),
  saveGoals: (g: Goals) => http<Goals>("PUT", "/me/goals", g),
  profileHistory: () => http<ProfileChange[]>("GET", "/me/profile-history"),
  clearProfileHistory: () => http<{ cleared: number }>("DELETE", "/me/profile-history"),
  featuresSeen: () => http<string[]>("GET", "/me/features/seen"),
  markFeatureSeen: (feature: string) => http<string[]>("PUT", `/me/features/seen/${encodeURIComponent(feature)}`),

  listActivities: () => http<Activity[]>("GET", "/me/activity"),
  /** Server-side match score for every open job (signed in). */
  getMatches: () => http<Record<string, MatchBreakdown>>("GET", "/me/matches"),
  listNotifications: () => http<AppNotification[]>("GET", "/me/notifications"),
  markNotificationsRead: () => http<void>("POST", "/me/notifications/read"),

  /* ---- Telegram alerts ---- */
  getTelegram: () => http<TelegramStatus>("GET", "/me/telegram"),
  /** One-time link that opens the bot; tapping Start there connects the chat. */
  createTelegramLink: () => http<{ url: string; expiresAt: string }>("POST", "/me/telegram/link"),
  setTelegramAlerts: (alertsEnabled: boolean) => http<TelegramStatus>("PUT", "/me/telegram", { alertsEnabled }),
  disconnectTelegram: () => http<void>("DELETE", "/me/telegram"),
  getExtension: () => http<ExtensionStatus>("GET", "/me/extension"),
  createExtensionToken: () => http<{ token: string }>("POST", "/me/extension/token"),
  disconnectExtension: () => http<ExtensionStatus>("DELETE", "/me/extension"),

  exportUrl: `${API_BASE_URL}/api/me/export`,
  myFeedback: () => http<BetaFeedback[]>("GET", "/me/feedback"),
  sendFeedback: (body: { kind: FeedbackKind; message: string; page?: string; runId?: string }) =>
    http<BetaFeedback>("POST", "/me/feedback", body),
  /** Password for password accounts; `confirm: "DELETE"` for the others. */
  deleteAccount: (password: string, confirm = "") => http<void>("DELETE", "/me", { password, confirm }),

  /* ---- AI assistant ---- */
  assistantStatus: () => http<AssistantStatus>("GET", "/me/assistant"),
  assistantChat,
};

export interface CoverLetter {
  applicationId: string;
  body: string;
  ai: boolean;
  edited: boolean;
  updatedAt: string;
}

export interface FollowUp {
  id: string;
  applicationId: string;
  seq: number;
  dueAt: string;
  due: boolean;
  jobTitle: string;
  company: string;
  appliedAt: string;
  channel: "email" | "page";
  to: string | null;
}

export interface FollowUpDraft {
  subject: string;
  body: string;
  to: string | null;
  canSend: boolean;
}

export type NextStep =
  | { kind: "interview"; applicationId: string; at: string; jobTitle: string; company: string }
  | { kind: "followup"; followupId: string; applicationId: string; jobTitle: string; company: string; appliedAt: string };

export type HideReason = "role" | "location" | "salary" | "company" | "seniority" | "other";

export interface ResumeCheckItem {
  id: string;
  ok: boolean;
  title: string;
  fix?: string;
}

export interface ResumeCheck {
  score: number;
  checks: ResumeCheckItem[];
  missingKeywords: string[];
}

export interface ResumeSuggestion {
  id: string;
  kind: "link" | "project-link" | "result" | "section" | "keywords" | "wording";
  title: string;
  detail: string;
  answerKey?: string;
  entryId?: string;
}

export interface ResumeReview {
  ats: ResumeCheck;
  /** Share of lines that sound generic: about wording, not who wrote them. */
  slop: { rate: number; lines: number; flagged: { id: string; text: string; reasons: string[] }[] };
  suggestions: ResumeSuggestion[];
  links: { key: string; url: string }[];
}

export interface ResumeSuggestions {
  rewrites: { lineId: string; before: string; after: string }[];
  ideas: { entryId?: string; about: string; text: string }[];
  refused: number;
}

export interface ResumeEntry {
  id: string;
  heading: string;
  link?: string;
  bullets: ResumeBullet[];
}

export interface ResumeBullet {
  id: string;
  text: string;
}

export interface ResumeSection {
  id: string;
  kind: string;
  title: string;
  entries: ResumeEntry[];
}

export interface ResumeDocument {
  consent: boolean;
  sections: ResumeSection[] | null;
  parsedAt: string | null;
  editedAt: string | null;
}

export interface TailoredLine {
  id: string;
  text: string;
  original?: string;
  ai: boolean;
  shows: string[];
}

export interface TailoredResume {
  applicationId: string;
  content: {
    sections: { id: string; kind: string; title: string; entries: { id: string; heading: string; lines: TailoredLine[]; dropped: number }[] }[];
    matched: string[];
    missing: string[];
    moved: number;
    dropped: number;
  };
  aiLines: number;
  chosen: boolean;
  createdAt: string;
  /** The resume's text changed after this was made. */
  stale: boolean;
  /** A "Change it" proposal waiting to be kept or discarded. */
  proposal?: ResumeProposal | null;
}

export type ResumeChange =
  | { kind: "reworded"; lineId: string; before: string; after: string }
  | { kind: "removed"; lineId: string; text: string }
  | { kind: "sectionsReordered"; order: string[] }
  | { kind: "linesReordered"; heading: string };

export interface ResumeProposal {
  instruction: string;
  changes: ResumeChange[];
  refused: string[];
  note: string | null;
}

export interface MemoryFact {
  id: string;
  kind: "stated" | "learned" | "goal";
  key: string;
  value: unknown;
  source: string;
  confidence: number;
  validFrom: string;
  validTo: string | null;
}

export type ContactReportReason = "bounced" | "wrong" | "not_hr" | "other";

export interface CompanyContact {
  id: string;
  kind: "email" | "phone" | "linkedin";
  value: string;
  role: "hr" | "general" | "founder" | "leadership";
  personName: string | null;
  personTitle: string | null;
  /** The company's own page it was found on. */
  sourceUrl: string;
  evidence: string;
  domainOk: boolean | null;
  firstSeenAt: string;
  lastVerifiedAt: string;
  contacted: boolean;
  reported: boolean;
}

export interface ContactsToday {
  date: string;
  companies: {
    companyId: string;
    company: string;
    bestScore: number;
    city: string | null;
    industry: string | null;
    website: string | null;
    openJobs: number;
    matchingJobs: number;
    jobs: { id: string; title: string; score: number }[];
    contacts: CompanyContact[];
  }[];
  totalCompanies: number;
  outreachToday: number;
  dailyLimit: number;
  freshDays: number;
}

export interface HiringActivity {
  sample: boolean;
  lastCrawl: string | null;
  openJobs: number;
  hiringCompanies: number;
  newThisWeek: number;
  closedThisWeek: number;
  busiest: { companyId: string; company: string; newRoles: number; titles: string[] }[];
  newest: { id: string; title: string; companyId: string; company: string; foundAt: string }[];
}

export interface AssistantAction {
  kind: "interview" | "followup" | "apply" | "resume" | "skill";
  label: string;
  to: string;
}

export interface ChatList {
  keeping: boolean;
  retentionDays: number;
  chats: { id: string; title: string; updatedAt: string; messages: number }[];
}

export interface MarketStat {
  roleKind: string;
  /** "" = all cities */
  city: string;
  jobs: number;
  new30d: number;
  salary: { listings: number; p25: number; median: number; p75: number } | null;
  topSkills: { skill: string; listings: number }[];
}

export interface Insights {
  strongMatches: number;
  skillGap: { skill: string; unlocks: number; jobIds: string[]; learn: { title: string; url: string } | null }[];
  salary: MarketStat | null;
  trends: MarketStat[];
  minSample: number;
  /** Computed from sample listings, not real vacancies. */
  sample: boolean;
}

export type GoalTimeline = "now" | "3_months" | "6_months" | "exploring";

export interface Goals {
  targetRole: string | null;
  targetSalaryLpa: number | null;
  timeline: GoalTimeline | null;
  openToRelocate: boolean | null;
}

export interface ProfileChange {
  at: string;
  changes: { field: string; before?: string; after?: string; added?: string[]; removed?: string[] }[];
}

export interface MemoryState {
  learning: boolean;
  facts: MemoryFact[];
}

export interface AssistantStatus {
  /** The MATRIX team switched AI help off for now. */
  switchedOff?: boolean;
  /** A text AI is configured on the server. */
  available: boolean;
  /** The candidate turned on AI help. */
  consent: boolean;
  vendor: string | null;
  usedToday: number;
  dailyLimit: number;
}

export interface AssistantJob {
  id: string;
  title: string;
  company: string;
  companyId: string;
  location: string;
  workMode: string;
  score: number;
  demo: boolean;
}

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

/**
 * Sends the conversation and streams the reply: `onJobs` once (the jobs the
 * reply may show as cards), then `onText` with each piece of text. Resolves
 * when the reply is complete; rejects with an ApiError on any failure.
 */
async function assistantChat(
  messages: ChatTurn[],
  handlers: {
    onJobs: (jobs: AssistantJob[]) => void;
    onText: (delta: string) => void;
    onActions?: (actions: AssistantAction[]) => void;
    onChat?: (chatId: string) => void;
  },
  signal?: AbortSignal,
  chatId?: string,
): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}/api/me/assistant`, {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ messages, chatId }),
      signal,
    });
  } catch (e) {
    if (signal?.aborted) throw e;
    throw new ApiError(OFFLINE_MESSAGE, 0);
  }
  if (!res.ok || !res.body) {
    const data = await res.json().catch(() => null);
    if (res.status === 401) onUnauthorized?.();
    throw new ApiError(data?.error?.message ?? defaultMessage(res.status), res.status, data?.error?.fields ?? {});
  }
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += value;
    let end: number;
    while ((end = buf.indexOf("\n\n")) >= 0) {
      const raw = buf.slice(0, end);
      buf = buf.slice(end + 2);
      let event = "message";
      let data = "";
      for (const line of raw.split("\n")) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) data += line.slice(5).replace(/^ /, "");
      }
      if (!data) continue;
      const parsed = JSON.parse(data);
      if (event === "jobs") handlers.onJobs(parsed);
      else if (event === "text") handlers.onText(parsed.t ?? "");
      else if (event === "actions") handlers.onActions?.(parsed);
      else if (event === "chat") handlers.onChat?.(parsed.id);
      else if (event === "error") throw new ApiError(parsed.message ?? "The assistant couldn't answer.", 502);
      else if (event === "done") return;
    }
  }
  throw new ApiError("The answer was cut off. Try again.", 0);
}
