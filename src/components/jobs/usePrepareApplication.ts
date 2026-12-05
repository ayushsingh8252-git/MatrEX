import { useCallback } from "react";
import type { Job } from "@/types";
import { useAppState } from "@/store/AppState";

/**
 * Creates a local "Prepared" application workspace.
 * Phase 1 never contacts the employer — the future Resume Optimisation and
 * Application agents will plug in here, always behind candidate approval.
 */
export function usePrepareApplication() {
  const { prepareApplication, notify, applicationForJob } = useAppState();
  return useCallback(
    (job: Job) => {
      if (applicationForJob(job.id)) {
        notify({ title: "Already in your tracker", description: job.title });
        return;
      }
      const app = prepareApplication(job.id);
      if (app) {
        notify({
          tone: "success",
          title: "Application workspace created",
          description: `${job.title} added to My Applications as “Prepared”. Nothing has been sent to the employer.`,
        });
      }
    },
    [prepareApplication, notify, applicationForJob],
  );
}
