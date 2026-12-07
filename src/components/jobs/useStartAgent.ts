import { useCallback, useState } from "react";
import { useNavigate } from "react-router";
import { useAppState } from "@/store/AppState";
import { api, ApiError } from "@/services/api";

/**
 * "Auto apply": makes sure the job is in the tracker, starts (or resumes) the
 * application agent for it and opens the live agent screen.
 */
export function useStartAgent() {
  const { prepareApplication, applicationForJob, notify } = useAppState();
  const navigate = useNavigate();
  const [starting, setStarting] = useState(false);

  const start = useCallback(
    async (jobId: string) => {
      setStarting(true);
      try {
        const app = applicationForJob(jobId) ?? (await prepareApplication(jobId));
        if (!app) return;
        const run = await api.startAgent(app.id);
        navigate(`/agent/${run.id}`);
      } catch (e) {
        notify({ tone: "warning", title: "Could not start the agent", description: e instanceof ApiError ? e.message : undefined });
      } finally {
        setStarting(false);
      }
    },
    [applicationForJob, prepareApplication, navigate, notify],
  );

  return { start, starting };
}
