/**
 * Data access layer.
 *
 * Phase 1: every function resolves from local mock data with a small,
 * simulated latency so loading states are exercised.
 *
 * Phase 2: replace the bodies with `http()` calls to the Rust REST API
 * (e.g. GET /api/v1/companies). Components only depend on these signatures,
 * so no UI code needs to change.
 */
import type { Activity, Application, Candidate, Company, Job } from "@/types";
import { companies, companyById } from "@/data/companies";
import { jobs, jobById } from "@/data/jobs";
import { demoCandidate } from "@/data/candidates";
import { demoApplications } from "@/data/applications";
import { demoActivities } from "@/data/activities";

export class ApiError extends Error {
  status: number;
  constructor(message: string, status = 500) {
    super(message);
    this.status = status;
  }
}

/** Placeholder for the future backend base URL (unused in Phase 1). */
export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? "";

const LATENCY_MS = 220;
function mock<T>(value: T, ms = LATENCY_MS): Promise<T> {
  return new Promise((resolve) => setTimeout(() => resolve(structuredClone(value)), ms));
}

export const api = {
  listCompanies(): Promise<Company[]> {
    return mock(companies);
  },
  async getCompany(id: string): Promise<Company> {
    const c = companyById.get(id);
    if (!c) throw new ApiError("Company not found", 404);
    return mock(c);
  },
  listJobs(): Promise<Job[]> {
    return mock(jobs);
  },
  async getJob(id: string): Promise<Job> {
    const j = jobById.get(id);
    if (!j) throw new ApiError("Job not found", 404);
    return mock(j);
  },
  getCandidate(): Promise<Candidate> {
    return mock(demoCandidate);
  },
  listApplications(): Promise<Application[]> {
    return mock(demoApplications);
  },
  listActivities(): Promise<Activity[]> {
    return mock(demoActivities);
  },
};
