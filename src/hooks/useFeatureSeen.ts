import { useEffect, useState } from "react";
import { api } from "@/services/api";
import { RELEASES, isFresh } from "@/data/releases";

/** Features the signed-in candidate has seen, loaded once and shared. */
let seen: Set<string> | null = null;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function load() {
  loading ??= api
    .featuresSeen()
    .then((list) => {
      seen = new Set(list);
    })
    .catch(() => {
      // Offline or signed out: show no badges rather than wrong ones.
      seen = new Set(RELEASES.map((r) => r.id));
    })
    .finally(emit);
  return loading;
}

/** Marks a feature as seen; its badge goes away everywhere. */
export function markFeatureSeen(feature: string) {
  if (seen?.has(feature)) return;
  seen = new Set(seen ?? []).add(feature);
  emit();
  api.markFeatureSeen(feature).catch(() => {});
}

/** Whether `feature` should show its "New" badge. */
export function useIsNew(feature: string): boolean {
  const [, tick] = useState(0);
  useEffect(() => {
    const l = () => tick((n) => n + 1);
    listeners.add(l);
    void load();
    return () => {
      listeners.delete(l);
    };
  }, []);
  // At most two badges at once: the two newest features not yet seen.
  if (seen === null) return false;
  const live = RELEASES.filter((r) => isFresh(r) && !seen!.has(r.id)).slice(0, 2);
  return live.some((r) => r.id === feature);
}

/** Releases still inside their badge window, for "What's new". */
export function useFreshReleases() {
  const [, tick] = useState(0);
  useEffect(() => {
    const l = () => tick((n) => n + 1);
    listeners.add(l);
    void load();
    return () => {
      listeners.delete(l);
    };
  }, []);
  const fresh = RELEASES.filter((r) => isFresh(r));
  return { fresh, unseen: seen ? fresh.filter((r) => !seen!.has(r.id)) : [] };
}
