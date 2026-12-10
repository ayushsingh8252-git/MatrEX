import { useEffect } from "react";
import { api } from "@/services/api";
import { useAppState } from "@/store/AppState";

/**
 * Tells MATRIX which jobs were shown (or opened), so it can learn which
 * kinds of job the candidate keeps skipping. Sent only while the candidate
 * has "Learn from what I do" on; the server ignores it otherwise too.
 */
export function useImpressions(jobIds: string[], surface: string, kind: "shown" | "opened" = "shown") {
  const { settings, user } = useAppState();
  const on = !!user && settings.learnFromActivity;
  const key = jobIds.slice(0, 30).join(",");
  useEffect(() => {
    if (!on || !key) return;
    // Wait a moment: a list the candidate scrolls past at once isn't "seen".
    const t = setTimeout(() => {
      const ids = key.split(",");
      api.recordImpressions(surface, kind === "shown" ? ids : [], kind === "opened" ? ids : []).catch(() => {});
    }, 2500);
    return () => clearTimeout(t);
  }, [on, key, surface, kind]);
}
