import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, type AgentRun, type AgentRunStatus, type AgentStep } from "@/services/api";

const FINISHED: AgentRunStatus[] = ["done", "cancelled", "failed"];

function mergeSteps(a: AgentStep[], b: AgentStep[]) {
  const bySeq = new Map(a.map((s) => [s.seq, s]));
  for (const s of b) bySeq.set(s.seq, s);
  return [...bySeq.values()].sort((x, y) => x.seq - y.seq);
}

/**
 * One agent run, kept live: loads it, then follows its steps and status over
 * Server-Sent Events until it finishes. Actions (answer, approve, ...) merge
 * the server's reply into the same state.
 */
export function useAgentRun(runId: string | undefined) {
  const [run, setRun] = useState<AgentRun>();
  const [error, setError] = useState<string>();
  const [live, setLive] = useState(false);
  const runRef = useRef<AgentRun | undefined>(undefined);
  runRef.current = run;

  const apply = useCallback((next: AgentRun) => {
    setRun((cur) => (cur && cur.id === next.id ? { ...next, steps: mergeSteps(cur.steps, next.steps) } : next));
  }, []);

  useEffect(() => {
    if (!runId) return;
    let closed = false;
    let source: EventSource | undefined;
    setRun(undefined);
    setError(undefined);

    api
      .getAgentRun(runId)
      .then((r) => {
        if (closed) return;
        setRun(r);
        if (FINISHED.includes(r.status)) return;
        source = new EventSource(api.agentEventsUrl(runId), { withCredentials: true });
        source.onopen = () => setLive(true);
        source.addEventListener("step", (e) => {
          const step = JSON.parse((e as MessageEvent).data) as AgentStep;
          setRun((cur) => (cur ? { ...cur, steps: mergeSteps(cur.steps, [step]) } : cur));
        });
        source.addEventListener("status", (e) => {
          const { status, draft } = JSON.parse((e as MessageEvent).data) as Pick<AgentRun, "status" | "draft">;
          setRun((cur) => (cur ? { ...cur, status, draft: draft ?? undefined } : cur));
          // The rest of the run moves with the status: why it stopped, what
          // was sent, or that it now goes by email.
          api.getAgentRun(runId).then((r) => !closed && apply(r)).catch(() => {});
          if (FINISHED.includes(status)) {
            source?.close();
            setLive(false);
          }
        });
        source.onerror = () => {
          // The browser reconnects by itself; the server resends from the start
          // and steps are merged by number, so nothing is shown twice.
          setLive(false);
          const cur = runRef.current;
          if (cur && FINISHED.includes(cur.status)) source?.close();
        };
      })
      .catch((e) => !closed && setError(e instanceof ApiError ? e.message : "Could not load the agent run."));

    return () => {
      closed = true;
      source?.close();
      setLive(false);
    };
  }, [runId, apply]);

  return { run, error, live, apply };
}
