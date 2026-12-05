import type { ApplicationStatus } from "@/types";

/** Every status a tracked application can have (order used for menus). */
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
