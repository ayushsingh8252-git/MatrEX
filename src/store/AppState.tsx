import { createContext, startTransition, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Application, ApplicationStatus, Candidate } from "@/types";
import { api, ApiError, setUnauthorizedHandler, type HideReason, type SessionUser, type Settings } from "@/services/api";
import { demoCandidate } from "@/data/candidates";

/**
 * Session-aware app state. Signed-in data (profile, applications, saved jobs,
 * settings) lives on the MATRIX API; this store caches it and applies
 * mutations optimistically where it is safe to do so.
 *
 * Signed out, `candidate` is the labelled demo profile so the marketing
 * preview can show example matches.
 */

export type { Settings };

export interface Toast {
  id: number;
  title: string;
  description?: string;
  tone?: "default" | "success" | "warning";
}

export type AuthStatus = "loading" | "authenticated" | "anonymous";

interface AppState {
  authStatus: AuthStatus;
  /** False when no MATRIX API is reachable (accounts are unavailable). */
  apiAvailable: boolean;
  user: SessionUser | null;
  signup: (fullName: string, email: string, password: string, invite?: string) => Promise<void>;
  login: (email: string, password: string) => Promise<void>;
  /**
   * Ends the session. `beforeClear` runs once the server confirms, before the
   * local session is cleared: navigate away there so protected routes don't
   * bounce to /login first.
   */
  /** `everywhere`: also end every other session and extension connection. */
  logout: (beforeClear?: () => void, everywhere?: boolean) => Promise<void>;
  deleteAccount: (password: string, beforeClear?: () => void) => Promise<void>;

  candidate: Candidate;
  /** Saves the profile; throws ApiError (with `fields`) on validation errors. */
  saveProfile: (c: Candidate) => Promise<void>;
  uploadResume: (file: File) => Promise<boolean>;
  removeResume: () => Promise<boolean>;

  applications: Application[];
  prepareApplication: (jobId: string) => Promise<Application | null>;
  setApplicationStatus: (id: string, status: ApplicationStatus, note?: string) => Promise<boolean>;
  removeApplication: (id: string) => Promise<boolean>;
  applicationForJob: (jobId: string) => Application | undefined;
  /** Reloads the profile and applications (e.g. after the agent changed them). */
  refreshAccount: () => Promise<void>;

  savedJobIds: string[];
  toggleSaved: (jobId: string) => void;
  /** Jobs marked "not interested": hidden from lists, similar roles score lower. */
  hiddenJobIds: string[];
  toggleHidden: (jobId: string, reason?: HideReason) => void;

  settings: Settings;
  updateSettings: (patch: Partial<Settings>) => void;
  saveSettings: (patch: Partial<Settings>) => Promise<Settings>;

  toasts: Toast[];
  notify: (t: Omit<Toast, "id">) => void;
  dismissToast: (id: number) => void;
}

const DEFAULT_SETTINGS: Settings = { emailAlerts: true, weeklyDigest: true, minMatchForAlerts: 70, aiDrafts: false, learnFromActivity: false, keepResumeText: false, keepChatHistory: false, requireApproval: true };

const EMPTY_CANDIDATE: Candidate = {
  id: "",
  fullName: "",
  email: "",
  phone: "",
  currentLocation: "",
  preferredLocations: [],
  totalExperienceYears: 0,
  currentRole: "",
  expectedSalaryLpa: null,
  skills: [],
  preferredRoles: [],
  education: [],
  resume: null,
};

const Ctx = createContext<AppState | null>(null);

function message(e: unknown) {
  return e instanceof Error ? e.message : "Something went wrong.";
}

export function AppStateProvider({ children }: { children: ReactNode }) {
  const [authStatus, setAuthStatus] = useState<AuthStatus>("loading");
  const [apiAvailable, setApiAvailable] = useState(true);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [profile, setProfile] = useState<Candidate>(EMPTY_CANDIDATE);
  const [applications, setApplications] = useState<Application[]>([]);
  const [savedJobIds, setSaved] = useState<string[]>([]);
  const [hiddenJobIds, setHidden] = useState<string[]>([]);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastId = useRef(0);

  const notify = useCallback((t: Omit<Toast, "id">) => {
    const id = ++toastId.current;
    setToasts((ts) => [...ts, { ...t, id }]);
    setTimeout(() => setToasts((ts) => ts.filter((x) => x.id !== id)), 4200);
  }, []);
  const dismissToast = useCallback((id: number) => setToasts((ts) => ts.filter((x) => x.id !== id)), []);
  const fail = useCallback((title: string, e: unknown) => notify({ tone: "warning", title, description: message(e) }), [notify]);

  const clearSession = useCallback(() => {
    setUser(null);
    setProfile(EMPTY_CANDIDATE);
    setApplications([]);
    setSaved([]);
    setHidden([]);
    setSettings(DEFAULT_SETTINGS);
    setAuthStatus("anonymous");
  }, []);

  /** Loads everything that belongs to the signed-in user. */
  const hydrate = useCallback(async (u: SessionUser) => {
    const [p, apps, saved, hidden, s] = await Promise.all([
      api.getProfile(),
      api.listApplications(),
      api.listSaved(),
      api.listHidden().catch(() => [] as string[]),
      api.getSettings(),
    ]);
    setUser(u);
    setProfile(p);
    setApplications(apps);
    setSaved(saved);
    setHidden(hidden);
    setSettings(s);
    setAuthStatus("authenticated");
  }, []);

  // restore an existing session on load
  useEffect(() => {
    let alive = true;
    api
      .me()
      .then((u) => {
        if (!alive) return;
        return u ? hydrate(u) : clearSession();
      })
      .catch((e) => {
        if (!alive) return;
        if (e instanceof ApiError && e.offline) setApiAvailable(false);
        clearSession();
      });
    return () => {
      alive = false;
    };
  }, [hydrate, clearSession]);

  // any 401 from a signed-in call means the session expired
  const statusRef = useRef(authStatus);
  statusRef.current = authStatus;
  useEffect(() => {
    setUnauthorizedHandler(() => {
      if (statusRef.current === "authenticated") {
        notify({ tone: "warning", title: "Your session has ended", description: "Please log in again." });
      }
      clearSession();
    });
    return () => setUnauthorizedHandler(null);
  }, [clearSession, notify]);

  /* ---------------------------------------------------------------- auth */

  /**
   * Clears the session after an intentional sign-out. react-router runs
   * navigations in a transition, so the clear goes in one too: both land in
   * the same render and protected routes never see "anonymous" first.
   */
  const endSession = useCallback(
    (beforeClear?: () => void) => {
      startTransition(() => {
        beforeClear?.();
        clearSession();
      });
    },
    [clearSession],
  );

  const signup = useCallback(
    async (fullName: string, email: string, password: string, invite?: string) => {
      const u = await api.signup(fullName, email, password, invite);
      await hydrate(u);
    },
    [hydrate],
  );

  const login = useCallback(
    async (email: string, password: string) => {
      const u = await api.login(email, password);
      await hydrate(u);
    },
    [hydrate],
  );

  const logout = useCallback(
    async (beforeClear?: () => void, everywhere = false) => {
      if (everywhere) {
        // only end the session here once the server has ended them all
        await api.logoutAll();
        endSession(beforeClear);
        return;
      }
      try {
        await api.logout();
      } finally {
        endSession(beforeClear);
      }
    },
    [endSession],
  );

  const deleteAccount = useCallback(
    /** `secret`: the password, or "DELETE" typed by an account without one. */
    async (secret: string, beforeClear?: () => void) => {
      if (user?.hasPassword === false) await api.deleteAccount("", secret);
      else await api.deleteAccount(secret);
      endSession(beforeClear);
    },
    [endSession, user?.hasPassword],
  );

  /* ------------------------------------------------------------- profile */

  const saveProfile = useCallback(async (c: Candidate) => {
    const { id: _id, resume: _resume, ...input } = c;
    setProfile(await api.updateProfile(input));
  }, []);

  const uploadResume = useCallback(
    async (file: File) => {
      try {
        setProfile(await api.uploadResume(file));
        return true;
      } catch (e) {
        fail("Resume upload failed", e);
        return false;
      }
    },
    [fail],
  );

  const removeResume = useCallback(async () => {
    try {
      setProfile(await api.deleteResume());
      return true;
    } catch (e) {
      fail("Could not remove resume", e);
      return false;
    }
  }, [fail]);

  /* -------------------------------------------------------- applications */

  const applicationForJob = useCallback((jobId: string) => applications.find((a) => a.jobId === jobId), [applications]);

  const refreshAccount = useCallback(async () => {
    try {
      const [p, apps] = await Promise.all([api.getProfile(), api.listApplications()]);
      setProfile(p);
      setApplications(apps);
    } catch {
      // keep what is shown; the next action surfaces any error
    }
  }, []);

  const prepareApplication = useCallback(
    async (jobId: string) => {
      try {
        const app = await api.createApplication(jobId);
        setApplications((list) => [app, ...list.filter((a) => a.id !== app.id)]);
        return app;
      } catch (e) {
        fail("Could not create the application workspace", e);
        return null;
      }
    },
    [fail],
  );

  const setApplicationStatus = useCallback(
    async (id: string, status: ApplicationStatus, note?: string) => {
      try {
        const app = await api.updateApplication(id, status, note);
        setApplications((list) => list.map((a) => (a.id === id ? app : a)));
        return true;
      } catch (e) {
        fail("Could not update the application", e);
        return false;
      }
    },
    [fail],
  );

  const removeApplication = useCallback(
    async (id: string) => {
      try {
        await api.deleteApplication(id);
        setApplications((list) => list.filter((a) => a.id !== id));
        return true;
      } catch (e) {
        fail("Could not remove the application", e);
        return false;
      }
    },
    [fail],
  );

  /* ---------------------------------------------------------- saved jobs */

  const toggleSaved = useCallback(
    (jobId: string) => {
      const wasSaved = savedJobIds.includes(jobId);
      setSaved((ids) => (wasSaved ? ids.filter((x) => x !== jobId) : [...ids, jobId]));
      (wasSaved ? api.unsaveJob(jobId) : api.saveJob(jobId)).then(setSaved).catch((e) => {
        setSaved((ids) => (wasSaved ? [...ids, jobId] : ids.filter((x) => x !== jobId)));
        fail(wasSaved ? "Could not unsave the job" : "Could not save the job", e);
      });
    },
    [savedJobIds, fail],
  );

  const toggleHidden = useCallback(
    (jobId: string, reason?: HideReason) => {
      const wasHidden = hiddenJobIds.includes(jobId);
      setHidden((ids) => (wasHidden ? ids.filter((x) => x !== jobId) : [...ids, jobId]));
      (wasHidden ? api.unhideJob(jobId) : api.hideJob(jobId, reason)).then(setHidden).catch((e) => {
        setHidden((ids) => (wasHidden ? [...ids, jobId] : ids.filter((x) => x !== jobId)));
        fail(wasHidden ? "Could not show the job again" : "Could not hide the job", e);
      });
    },
    [hiddenJobIds, fail],
  );

  /* ------------------------------------------------------------ settings */

  const settingsTimer = useRef<number | undefined>(undefined);
  const updateSettings = useCallback(
    (patch: Partial<Settings>) => {
      setSettings((s) => {
        const next = { ...s, ...patch, requireApproval: true };
        // debounce so dragging the threshold slider sends one request
        window.clearTimeout(settingsTimer.current);
        settingsTimer.current = window.setTimeout(() => {
          api.updateSettings(next).then(setSettings).catch((e) => fail("Could not save settings", e));
        }, 450);
        return next;
      });
    },
    [fail],
  );

  /** Saves now (no debounce) and resolves with what the server stored. */
  const saveSettings = useCallback(
    async (patch: Partial<Settings>) => {
      window.clearTimeout(settingsTimer.current);
      const saved = await api.updateSettings({ ...settings, ...patch, requireApproval: true });
      setSettings(saved);
      return saved;
    },
    [settings],
  );

  const candidate = authStatus === "authenticated" ? profile : demoCandidate;

  const value = useMemo<AppState>(
    () => ({
      authStatus, apiAvailable, user, signup, login, logout, deleteAccount,
      candidate, saveProfile, uploadResume, removeResume,
      applications, prepareApplication, setApplicationStatus, removeApplication, applicationForJob, refreshAccount,
      savedJobIds, toggleSaved, hiddenJobIds, toggleHidden,
      settings, updateSettings, saveSettings,
      toasts, notify, dismissToast,
    }),
    [
      authStatus, apiAvailable, user, signup, login, logout, deleteAccount, candidate, saveProfile, uploadResume, removeResume,
      applications, prepareApplication, setApplicationStatus, removeApplication, applicationForJob, refreshAccount, savedJobIds,
      toggleSaved, hiddenJobIds, toggleHidden, settings, updateSettings, saveSettings, toasts, notify, dismissToast,
    ],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAppState(): AppState {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useAppState must be used inside <AppStateProvider>");
  return ctx;
}

export { ApiError };
