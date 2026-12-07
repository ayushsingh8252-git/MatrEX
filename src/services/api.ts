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
}

export interface Settings {
  emailAlerts: boolean;
  weeklyDigest: boolean;
  minMatchForAlerts: number;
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
  tier: "api" | "form" | "assist";
  resumeAttached: boolean;
  fields: PackField[];
  missing: string[];
  ready: boolean;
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
  getJob: (id: string) => http<Job>("GET", `/jobs/${encodeURIComponent(id)}`),
  /** How each company's openings are discovered, and when they were last checked. */
  listSources: () => http<SourceStatus[]>("GET", "/sources"),

  /* ---- auth ---- */
  /** The signed-in user, or null when signed out. */
  me: () => http<{ user: SessionUser | null }>("GET", "/auth/me").then((r) => r.user),
  signup: (fullName: string, email: string, password: string) =>
    http<{ user: SessionUser }>("POST", "/auth/signup", { fullName, email, password }).then((r) => r.user),
  login: (email: string, password: string) =>
    http<{ user: SessionUser }>("POST", "/auth/login", { email, password }).then((r) => r.user),
  logout: () => http<void>("POST", "/auth/logout"),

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

  getAnswers: () => http<AnswerBank>("GET", "/me/answers"),
  setAnswer: (key: string, answer: string) => http<AnswerBank>("PUT", `/me/answers/${encodeURIComponent(key)}`, { answer }),
  addCustomAnswer: (question: string, answer: string) => http<AnswerBank>("POST", "/me/answers", { question, answer }),
  deleteAnswer: (key: string) => http<AnswerBank>("DELETE", `/me/answers/${encodeURIComponent(key)}`),

  listSaved: () => http<string[]>("GET", "/me/saved"),
  saveJob: (jobId: string) => http<string[]>("PUT", `/me/saved/${encodeURIComponent(jobId)}`),
  unsaveJob: (jobId: string) => http<string[]>("DELETE", `/me/saved/${encodeURIComponent(jobId)}`),

  getSettings: () => http<Settings>("GET", "/me/settings"),
  updateSettings: (s: Settings) => http<Settings>("PUT", "/me/settings", s),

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

  exportUrl: `${API_BASE_URL}/api/me/export`,
  deleteAccount: (password: string) => http<void>("DELETE", "/me", { password }),
};
