import type { Activity } from "@/types";
import { daysAgo, hoursAgo } from "@/lib/date";

/** DEMO activity feed shown on the dashboard. */
export const demoActivities: Activity[] = [
  { id: "act-01", kind: "job_discovered", title: "New role discovered", description: "Senior Full-Stack Developer at Atyantik Technologies", at: hoursAgo(2), jobId: "j-at-01", companyId: "atyantik" },
  { id: "act-02", kind: "application", title: "Interview scheduled", description: "Senior React Developer · Rishabh Software", at: hoursAgo(5), jobId: "j-rs-01", companyId: "rishabh-software" },
  { id: "act-03", kind: "company_checked", title: "Career page checked", description: "MRI Software — 3 listings, 1 new since last check", at: hoursAgo(7), companyId: "mri-software" },
  { id: "act-04", kind: "job_discovered", title: "New role discovered", description: "AI Engineer — LLM & RAG at IndaPoint Technologies", at: daysAgo(1, 9), jobId: "j-ip-01", companyId: "indapoint" },
  { id: "act-05", kind: "application", title: "Awaiting your approval", description: "Senior Application Developer · Office Beacon", at: daysAgo(1, 16), jobId: "j-ob-01", companyId: "office-beacon" },
  { id: "act-06", kind: "profile_updated", title: "Profile updated", description: "Added Docker and AWS to your skills", at: daysAgo(3, 12) },
  { id: "act-07", kind: "application", title: "Offer stage reached", description: "Node.js Developer · Nivida Software", at: daysAgo(3, 15), jobId: "j-nv-01", companyId: "nivida" },
  { id: "act-08", kind: "profile_updated", title: "Resume uploaded", description: "Aarav_Shah_Resume_2026.pdf", at: daysAgo(6, 10) },
];
