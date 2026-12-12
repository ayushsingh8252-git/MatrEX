/**
 * New features, newest first. Each one gets a small "New" badge where it
 * lives until the candidate uses it, or for BADGE_DAYS after release,
 * whichever comes first; "What's new" in the top bar lists the latest few.
 * Keep at most two badges live at once, so the app never looks crowded.
 */
export interface Release {
  /** Feature id used by <NewBadge feature="…" />. */
  id: string;
  title: string;
  body: string;
  to: string;
  /** ISO date the feature went live. */
  date: string;
}

export const BADGE_DAYS = 14;

export const RELEASES: Release[] = [
  {
    id: "resume-studio",
    title: "Improve your resume in MATRIX",
    body: "On your Resume page: your ATS score and AI slop rate, what to add (GitHub, LeetCode, project links), an editor, and a clean Word file to download or send.",
    to: "/profile#resume-check",
    date: "2026-12-12",
  },
  {
    id: "contacts",
    title: "People to reach, every day",
    body: "HR, careers and founder contacts that matching companies publish on their own websites, each with where it was found and when it was last checked.",
    to: "/reach-out",
    date: "2026-12-11",
  },
  {
    id: "resume-change",
    title: "Change your resume by typing",
    body: "Under a tailored resume, type what you want (\"focus on backend\", \"make it shorter\"). You see every change before keeping it; nothing new is ever added.",
    to: "/applications",
    date: "2026-12-11",
  },
  {
    id: "chat-history",
    title: "Assistant: saved chats and next steps",
    body: "Keep your chats with the assistant (off until you turn it on; 90 days), and get one-tap links to your next step under each answer.",
    to: "/assistant",
    date: "2026-12-11",
  },
  {
    id: "insights",
    title: "Insights from real listings",
    body: "Which skills would unlock more strong matches, typical pay for your kind of role, and where demand is. Every figure says how many listings it comes from.",
    to: "/dashboard",
    date: "2026-12-11",
  },
  {
    id: "goals",
    title: "Career goals and a memory you control",
    body: "Set a target role, salary and timeline on your Resume page; matches and the assistant use them. The assistant can now tell you what was sent for each application.",
    to: "/profile",
    date: "2026-12-10",
  },
  {
    id: "followups",
    title: "Follow-ups and interview dates",
    body: "A week after you apply, MATRIX drafts a polite follow-up for you to send or copy. Add interview dates and get a reminder the day before.",
    to: "/applications",
    date: "2026-12-10",
  },
  {
    id: "cover-letter",
    title: "Cover letters",
    body: "In an application's package: a short letter from your own facts. It opens your email or fills the form's cover letter box.",
    to: "/applications",
    date: "2026-12-10",
  },
  {
    id: "smarter-matches",
    title: "Matches that know your pay and your taste",
    body: "Scores now weigh pay against your expected salary, and (if you allow it) learn from jobs you hide, with a reason you can see.",
    to: "/jobs",
    date: "2026-12-10",
  },
  {
    id: "tailor",
    title: "Resumes tailored to each job",
    body: "In an application's package: your own lines, picked and ordered for the job. Nothing invented; you choose whether to send it.",
    to: "/applications",
    date: "2026-12-10",
  },
  {
    id: "memory",
    title: "See what MATRIX remembers",
    body: "Everything MATRIX keeps about you, in one place in Settings. Delete any of it, any time.",
    to: "/settings#memory",
    date: "2026-12-10",
  },
];

export function isFresh(r: Release, now = Date.now()) {
  return now - new Date(r.date).getTime() < BADGE_DAYS * 86_400_000;
}
