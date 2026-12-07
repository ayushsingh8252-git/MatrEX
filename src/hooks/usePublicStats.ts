import { useEffect, useState } from "react";
import { api, type PublicStats } from "@/services/api";

let cached: { at: number; stats: PublicStats } | undefined;
let pending: Promise<PublicStats> | undefined;

/** Real counts from the server (people joined, career pages, open jobs).
 * Undefined while loading or when the server can't be reached: callers then
 * show no number rather than a made-up one. */
export function usePublicStats(): PublicStats | undefined {
  const fresh = cached && Date.now() - cached.at < 60_000 ? cached.stats : undefined;
  const [stats, setStats] = useState<PublicStats | undefined>(fresh);
  useEffect(() => {
    if (fresh) return;
    let live = true;
    pending ??= api.publicStats().finally(() => (pending = undefined));
    pending
      .then((s) => {
        cached = { at: Date.now(), stats: s };
        if (live) setStats(s);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [fresh]);
  return stats;
}

/** "1,234" in Indian grouping, as the rest of the site shows numbers. */
export const formatCount = (n: number) => n.toLocaleString("en-IN");
