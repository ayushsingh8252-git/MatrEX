import { useMemo } from "react";
import type { Company, Job, MatchBreakdown } from "@/types";
import { api, ApiError } from "@/services/api";
import { useAsync } from "./useAsync";
import { useAppState } from "@/store/AppState";
import { matchJob } from "@/lib/matching";

/**
 * Loads companies + jobs once per session (cached promise) and exposes lookup
 * maps plus per-job match scores for the current candidate.
 *
 * When no API is deployed (e.g. the static website preview) it falls back to
 * the same researched companies and labelled demo jobs the API is seeded with.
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

export interface Catalog {
  companies: Company[];
  jobs: Job[];
  companyMap: Map<string, Company>;
  jobMap: Map<string, Job>;
  matches: Map<string, MatchBreakdown>;
  jobsByCompany: Map<string, Job[]>;
}

export function useCatalog() {
  const { candidate } = useAppState();
  const state = useAsync(loadCatalog, []);

  const catalog = useMemo<Catalog | undefined>(() => {
    if (!state.data) return undefined;
    const [companies, jobs] = state.data;
    const jobsByCompany = new Map<string, Job[]>();
    for (const j of jobs) jobsByCompany.set(j.companyId, [...(jobsByCompany.get(j.companyId) ?? []), j]);
    return {
      companies,
      jobs,
      companyMap: new Map(companies.map((c) => [c.id, c])),
      jobMap: new Map(jobs.map((j) => [j.id, j])),
      matches: new Map(jobs.map((j) => [j.id, matchJob(candidate, j)])),
      jobsByCompany,
    };
  }, [state.data, candidate]);

  return { catalog, loading: state.loading, error: state.error, reload: state.reload };
}
