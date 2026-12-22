import { useEffect, useMemo, useState } from "react";
import type { Candidate, Company, Job, MatchBreakdown } from "@/types";
import { api, ApiError } from "@/services/api";
import { useAsync } from "./useAsync";
import { useAppState } from "@/store/AppState";
import { matchJob } from "@/lib/matching";

/**
 * Loads companies + jobs once per session (cached promise) and exposes lookup
 * maps plus per-job match scores for the current candidate.
 *
 * - Signed in, scores come from the API (`/api/me/matches`); signed out, the
 *   demo profile is scored in the browser with the same formula.
 * - When live listings (read from official career sources) exist, the app
 *   shows those; the labelled demo listings are only a fallback.
 * - When no API is deployed (e.g. the static website preview) it falls back
 *   to the same researched companies and demo jobs the API is seeded with.
 */
let cache: Promise<[Company[], Job[]]> | null = null;
function loadCatalog() {
  if (!cache) {
    cache = Promise.all([api.listCompanies(), api.listJobs()]).catch(async (e) => {
      if (e instanceof ApiError && e.offline) {
        const [c, j] = await Promise.all([import("@/data/companies"), import("@/data/jobs")]);
        return [c.companies, j.jobs] as [Company[], Job[]];
      }
      cache = null;
      throw e;
    });
  }
  return cache;
}

/**
 * Jobs the candidate added by pasting a link (Apply Anywhere), with their
 * employers. Only looked up by id (applications, the agent's page), never
 * listed among the jobs to discover. Reloaded after a new link is read.
 */
type MyJobs = { jobs: Job[]; companies: Company[] };
let mine: Promise<MyJobs> | null = null;
const EMPTY_MINE: MyJobs = { jobs: [], companies: [] };
function loadMine(signedIn: boolean) {
  if (!signedIn) {
    mine = null; // never shown to the next person who signs in on this tab
    return Promise.resolve(EMPTY_MINE);
  }
  if (!mine) {
    mine = api.listMyJobs().catch(() => {
      mine = null;
      return EMPTY_MINE; // the catalog still works without them
    });
  }
  return mine;
}
const MINE_EVENT = "matrix:my-jobs";
/** Call after a job link was read or changed, so pages see the job. */
export function refreshMyJobs() {
  mine = null;
  window.dispatchEvent(new Event(MINE_EVENT));
}

/**
 * Server scores, cached per profile version and per saved / hidden list (the
 * server learns from those) so pages share one request.
 */
let matchCache: { key: Candidate; history: string; promise: Promise<Record<string, MatchBreakdown> | null> } | null = null;
function loadMatches(candidate: Candidate, history: string, signedIn: boolean) {
  if (!signedIn) return Promise.resolve(null);
  if (matchCache?.key !== candidate || matchCache.history !== history) {
    const promise = api.getMatches().catch(() => {
      matchCache = null;
      return null; // fall back to browser scoring
    });
    matchCache = { key: candidate, history, promise };
  }
  return matchCache.promise;
}

export interface Catalog {
  companies: Company[];
  /** Open listings shown across the app: live ones when any exist, else demo. */
  jobs: Job[];
  /** Every open listing, demo included (for the "include demo listings" toggle). */
  allOpenJobs: Job[];
  /** True once at least one live listing has been discovered. */
  hasLive: boolean;
  companyMap: Map<string, Company>;
  /** All known listings, closed ones included (applications and saved jobs may point at them), and the candidate's own added jobs. */
  jobMap: Map<string, Job>;
  matches: Map<string, MatchBreakdown>;
  jobsByCompany: Map<string, Job[]>;
}

export function useCatalog() {
  const { candidate, authStatus, savedJobIds, hiddenJobIds } = useAppState();
  const state = useAsync(loadCatalog, []);
  const signedIn = authStatus === "authenticated";
  const [mineVersion, setMineVersion] = useState(0);
  useEffect(() => {
    const on = () => setMineVersion((v) => v + 1);
    window.addEventListener(MINE_EVENT, on);
    return () => window.removeEventListener(MINE_EVENT, on);
  }, []);
  const myJobs = useAsync(() => loadMine(signedIn), [signedIn, mineVersion]);
  const history = useMemo(
    () => [...savedJobIds].sort().join(",") + "|" + [...hiddenJobIds].sort().join(","),
    [savedJobIds, hiddenJobIds],
  );
  const serverMatches = useAsync(() => loadMatches(candidate, history, signedIn), [candidate, history, signedIn]);

  const catalog = useMemo<Catalog | undefined>(() => {
    if (!state.data) return undefined;
    const [companies, listed] = state.data;
    const own = signedIn ? (myJobs.data ?? EMPTY_MINE) : EMPTY_MINE;
    // looked up by id only: an added job is never among the jobs to discover
    const all = [...listed, ...own.jobs];
    const allOpenJobs = listed.filter((j) => j.status === "open");
    const hasLive = allOpenJobs.some((j) => j.verification === "live");
    const jobs = hasLive ? allOpenJobs.filter((j) => j.verification === "live") : allOpenJobs;
    const jobsByCompany = new Map<string, Job[]>();
    for (const j of jobs) jobsByCompany.set(j.companyId, [...(jobsByCompany.get(j.companyId) ?? []), j]);
    const server = serverMatches.data;
    return {
      companies,
      jobs,
      allOpenJobs,
      hasLive,
      companyMap: new Map([...own.companies, ...companies].map((c) => [c.id, c])),
      jobMap: new Map(all.map((j) => [j.id, j])),
      matches: new Map(all.map((j) => [j.id, server?.[j.id] ?? matchJob(candidate, j)])),
      jobsByCompany,
    };
  }, [state.data, serverMatches.data, candidate, myJobs.data, signedIn]);

  return { catalog, loading: state.loading, error: state.error, reload: state.reload };
}
