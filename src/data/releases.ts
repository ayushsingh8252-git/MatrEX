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
