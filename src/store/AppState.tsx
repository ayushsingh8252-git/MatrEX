import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Application, ApplicationStatus, Candidate } from "@/types";
import { demoCandidate } from "@/data/candidates";
import { demoApplications, STATUS_NOTES } from "@/data/applications";
import { jobById } from "@/data/jobs";

/**
 * Client-side app state for Phase 1 (persisted to localStorage).
 * When the Rust backend lands, these actions become API mutations.
 */

export interface Settings {
  emailAlerts: boolean;
  weeklyDigest: boolean;
  minMatchForAlerts: number;
  requireApproval: boolean; // always true in Phase 1 — shown read-only
}

export interface Toast {
  id: number;
  title: string;
  description?: string;
  tone?: "default" | "success" | "warning";
}

interface AppState {
  candidate: Candidate;
  updateCandidate: (patch: Partial<Candidate>) => void;

  applications: Application[];
  prepareApplication: (jobId: string) => Application | null;
  setApplicationStatus: (id: string, status: ApplicationStatus, note?: string) => void;
  removeApplication: (id: string) => void;
  applicationForJob: (jobId: string) => Application | undefined;

  savedJobIds: string[];
  toggleSaved: (jobId: string) => void;

  settings: Settings;
  updateSettings: (patch: Partial<Settings>) => void;

  toasts: Toast[];
  notify: (t: Omit<Toast, "id">) => void;
  dismissToast: (id: number) => void;

  resetDemo: () => void;
}

const KEYS = {
  candidate: "matrix.candidate.v1",
  applications: "matrix.applications.v1",
  saved: "matrix.saved.v1",
  settings: "matrix.settings.v1",
};

const DEFAULT_SETTINGS: Settings = {
  emailAlerts: true,
  weeklyDigest: true,
  minMatchForAlerts: 70,
  requireApproval: true,
};

function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function usePersistent<T>(key: string, fallback: T) {
  const [value, setValue] = useState<T>(() => load(key, fallback));
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* storage may be unavailable (private mode) — state still works in memory */
    }
  }, [key, value]);
  return [value, setValue] as const;
}

const Ctx = createContext<AppState | null>(null);

export function AppStateProvider({ children }: { children: ReactNode }) {
  const [candidate, setCandidate] = usePersistent<Candidate>(KEYS.candidate, demoCandidate);
  const [applications, setApplications] = usePersistent<Application[]>(KEYS.applications, demoApplications);
  const [savedJobIds, setSaved] = usePersistent<string[]>(KEYS.saved, ["j-ltts-03", "j-wm-01"]);
  const [settings, setSettings] = usePersistent<Settings>(KEYS.settings, DEFAULT_SETTINGS);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastId = useRef(0);

  const notify = useCallback((t: Omit<Toast, "id">) => {
    const id = ++toastId.current;
    setToasts((ts) => [...ts, { ...t, id }]);
    setTimeout(() => setToasts((ts) => ts.filter((x) => x.id !== id)), 4200);
  }, []);
  const dismissToast = useCallback((id: number) => setToasts((ts) => ts.filter((x) => x.id !== id)), []);

  const updateCandidate = useCallback(
    (patch: Partial<Candidate>) => setCandidate((c) => ({ ...c, ...patch })),
    [setCandidate],
  );

  const applicationForJob = useCallback(
    (jobId: string) => applications.find((a) => a.jobId === jobId),
    [applications],
  );

  const prepareApplication = useCallback(
    (jobId: string): Application | null => {
      const job = jobById.get(jobId);
      if (!job) return null;
      const existing = applications.find((a) => a.jobId === jobId);
      if (existing) return existing;
      const now = new Date().toISOString();
      const app: Application = {
        id: `app-${Date.now().toString(36)}`,
        jobId,
        companyId: job.companyId,
        status: "Prepared",
        createdAt: now,
        updatedAt: now,
        timeline: [{ status: "Prepared", at: now, note: "Application workspace created. AI drafting arrives in a later phase." }],
        isDemo: true,
      };
      setApplications((list) => [app, ...list]);
      return app;
    },
    [applications, setApplications],
  );

  const setApplicationStatus = useCallback(
    (id: string, status: ApplicationStatus, note?: string) => {
      const now = new Date().toISOString();
      setApplications((list) =>
        list.map((a) =>
          a.id === id && a.status !== status
            ? {
                ...a,
                status,
                updatedAt: now,
                appliedAt: status === "Submitted" ? now : a.appliedAt,
                timeline: [...a.timeline, { status, at: now, note: note ?? STATUS_NOTES[status] }],
              }
            : a,
        ),
      );
    },
    [setApplications],
  );

  const removeApplication = useCallback(
    (id: string) => setApplications((list) => list.filter((a) => a.id !== id)),
    [setApplications],
  );

  const toggleSaved = useCallback(
    (jobId: string) =>
      setSaved((ids) => (ids.includes(jobId) ? ids.filter((x) => x !== jobId) : [...ids, jobId])),
    [setSaved],
  );

  const updateSettings = useCallback(
    (patch: Partial<Settings>) => setSettings((s) => ({ ...s, ...patch, requireApproval: true })),
    [setSettings],
  );

  const resetDemo = useCallback(() => {
    setCandidate(demoCandidate);
    setApplications(demoApplications);
    setSaved([]);
    setSettings(DEFAULT_SETTINGS);
  }, [setCandidate, setApplications, setSaved, setSettings]);

  const value = useMemo<AppState>(
    () => ({
      candidate,
      updateCandidate,
      applications,
      prepareApplication,
      setApplicationStatus,
      removeApplication,
      applicationForJob,
      savedJobIds,
      toggleSaved,
      settings,
      updateSettings,
      toasts,
      notify,
      dismissToast,
      resetDemo,
    }),
    [
      candidate, updateCandidate, applications, prepareApplication, setApplicationStatus, removeApplication,
      applicationForJob, savedJobIds, toggleSaved, settings, updateSettings, toasts, notify, dismissToast, resetDemo,
    ],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAppState(): AppState {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useAppState must be used inside <AppStateProvider>");
  return ctx;
}
