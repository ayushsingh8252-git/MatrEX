import type { Application, ApplicationStatus } from "@/types";
import { daysAgo } from "@/lib/date";
import { jobById } from "./jobs";

/**
 * DEMO APPLICATION RECORDS
 * These illustrate the tracker. No application has actually been prepared,
 * approved or submitted to any employer.
 */

export const APPLICATION_STATUSES: ApplicationStatus[] = [
  "Prepared",
  "Awaiting Approval",
  "Submitted",
  "Under Review",
  "Interview",
  "Offer",
  "Rejected",
];

/** The happy-path order, used to draw progress. "Rejected" is terminal. */
export const PIPELINE: ApplicationStatus[] = [
  "Prepared",
  "Awaiting Approval",
  "Submitted",
  "Under Review",
  "Interview",
  "Offer",
];

const NOTES: Record<ApplicationStatus, string> = {
  Prepared: "Tailored resume and cover letter drafted for this role.",
  "Awaiting Approval": "Application package ready — waiting for your approval.",
  Submitted: "Marked as submitted on the company career page.",
  "Under Review": "Company portal shows the application is being reviewed.",
  Interview: "Interview round scheduled with the hiring team.",
  Rejected: "Company indicated they are moving ahead with other candidates.",
  Offer: "Offer discussion initiated by the company.",
};

function record(id: string, jobId: string, path: Array<[ApplicationStatus, number]>): Application {
  const job = jobById.get(jobId);
  if (!job) throw new Error(`Unknown job ${jobId} for application ${id}`);
  const timeline = path.map(([status, d]) => ({ status, at: daysAgo(d, 11), note: NOTES[status] }));
  const last = timeline[timeline.length - 1];
  const submitted = timeline.find((e) => e.status === "Submitted");
  return {
    id,
    jobId,
    companyId: job.companyId,
    status: last.status,
    createdAt: timeline[0].at,
    updatedAt: last.at,
    appliedAt: submitted?.at,
    timeline,
    isDemo: true,
  };
}

export const demoApplications: Application[] = [
  record("app-01", "j-rs-01", [["Prepared", 12], ["Awaiting Approval", 11], ["Submitted", 10], ["Under Review", 7], ["Interview", 2]]),
  record("app-02", "j-mri-03", [["Prepared", 9], ["Awaiting Approval", 9], ["Submitted", 8], ["Under Review", 4]]),
  record("app-03", "j-at-01", [["Prepared", 5], ["Awaiting Approval", 4], ["Submitted", 3]]),
  record("app-04", "j-ip-01", [["Prepared", 1]]),
  record("app-05", "j-ob-01", [["Prepared", 2], ["Awaiting Approval", 1]]),
  record("app-06", "j-mc-01", [["Prepared", 20], ["Awaiting Approval", 19], ["Submitted", 18], ["Under Review", 14], ["Rejected", 6]]),
  record("app-07", "j-nv-01", [["Prepared", 24], ["Awaiting Approval", 23], ["Submitted", 22], ["Under Review", 18], ["Interview", 11], ["Offer", 3]]),
  record("app-08", "j-mg-01", [["Prepared", 0]]),
];

export const STATUS_NOTES = NOTES;
