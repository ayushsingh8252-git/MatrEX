import { ArrowRight, CalendarClock, Mail } from "lucide-react";
import { Link } from "react-router";
import { useAsync } from "@/hooks/useAsync";
import { api } from "@/services/api";
import { useAppState } from "@/store/AppState";
import { formatDate, formatDateTime } from "@/lib/date";

/** One thing to do now (an interview soon, or a follow-up that's due), or nothing. */
export function NextStepCard() {
  const { applications } = useAppState();
  const { data: step } = useAsync(api.nextStep, [applications]);
  if (!step) return null;
  const Icon = step.kind === "interview" ? CalendarClock : Mail;
  return (
    <Link
      to={`/applications?focus=${step.applicationId}`}
      className="group flex items-center gap-3 rounded-xl border border-signal-200 bg-signal-50/40 px-4 py-3 transition hover:border-signal-300"
    >
      <span className="grid size-8 shrink-0 place-items-center rounded-md bg-white text-signal-700 ring-1 ring-signal-200">
        <Icon className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[11.5px] font-medium tracking-wide text-signal-700 uppercase">Next step</span>
        <span className="block truncate text-[13.5px] text-ink-900">
          {step.kind === "interview" ? (
            <>
              Interview with <b>{step.company}</b> for {step.jobTitle}, {formatDateTime(step.at)}
            </>
          ) : (
            <>
              Follow up with <b>{step.company}</b> about {step.jobTitle} (applied {formatDate(step.appliedAt)})
            </>
          )}
        </span>
      </span>
      <ArrowRight className="size-4 text-ink-400 transition group-hover:translate-x-0.5 group-hover:text-ink-900" />
    </Link>
  );
}
