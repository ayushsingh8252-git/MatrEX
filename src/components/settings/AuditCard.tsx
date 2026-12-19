import { useEffect, useState } from "react";
import { History } from "lucide-react";
import { Link } from "react-router";
import { Card, CardHeader } from "@/components/ui/Card";
import { Notice, Skeleton } from "@/components/ui/Feedback";
import { api, ApiError, type AuditEntry } from "@/services/api";
import { formatDate } from "@/lib/date";

const str = (v: unknown) => (typeof v === "string" ? v : "");
const where = (d: Record<string, unknown>) => {
  const t = str(d.target);
  if (!t) return "";
  try {
    return t.includes("@") ? t : new URL(t).hostname;
  } catch {
    return t;
  }
};

/** A plain sentence for each kind of entry; null hides it. */
function describe(e: AuditEntry): string | null {
  const d = e.detail;
  switch (e.action) {
    case "application_sent":
      return d.by === "browser"
        ? `MATRIX's browser submitted an application on ${where(d)} after you approved the filled form.`
        : `You sent an application ${d.channel === "email" ? "by email to" : "on"} ${where(d) || "the company's page"}.`;
    case "agent_approved":
      return `You approved ${d.channel === "email" ? "an email to" : "form answers for"} ${where(d) || "a company"}.`;
    case "browser_fill":
      return `You asked MATRIX's browser to fill a form on ${where(d) || "a company's page"}.`;
    case "browser_submit_approved":
      return "You approved a filled form for submitting.";
    case "browser_handoff":
      return `MATRIX's browser handed a form back to you (${str(d.reason)}). ${d.pressedSubmit ? "It had pressed Submit." : "Nothing was submitted."}`;
    case "extension_filled":
      return `The extension filled ${d.fields} fields on ${where(d) || "a company's page"}.`;
    case "ai_draft":
      return d.used ? `AI${d.to ? ` (${str(d.to)})` : ""} wrote the opening of an application email from your profile facts.` : "The agent used its template for an email.";
    case "ai_label_match":
      return `AI${d.to ? ` (${str(d.to)})` : ""} matched ${d.labels} form labels to your saved answers.`;
    case "ai_vision":
      return d.purpose === "filled"
        ? "AI (Google Gemini) checked a screenshot of a form MATRIX's browser filled."
        : d.purpose === "find_form"
          ? "AI (Google Gemini) looked for the Apply button on a careers page."
          : "AI (Google Gemini) read the page shown after Submit.";
    case "ai_assistant":
      return `You asked the assistant something; AI${d.to ? ` (${str(d.to)})` : ""} answered from your profile facts, applications and open jobs.`;
    case "ai_tailor":
      return `AI${d.to ? ` (${str(d.to)})` : ""} read your resume's lines, without contact details, to ${d.instruction ? "make the change you asked for" : "reword them for a job"}.`;
    case "ai_resume_review":
      return `AI${d.to ? ` (${str(d.to)})` : ""} read your resume's lines, without contact details, to suggest improvements.`;
    case "ai_consent_given":
      return "You turned on AI help.";
    case "ai_consent_withdrawn":
      return "You turned off AI help.";
    case "agent_started":
      return `You started the agent${d.source === "telegram" ? " from Telegram" : ""}.`;
    case "agent_cancelled":
      return "You stopped the agent.";
    case "extension_code_created":
      return "You made a browser extension connection code.";
    case "extension_disconnected":
      return "You disconnected the browser extension.";
    case "telegram_linked":
      return "You connected Telegram.";
    case "telegram_unlinked":
      return "You disconnected Telegram.";
    case "limit_hit":
      return "MATRIX held back an action to stay within daily limits.";
    default:
      return null;
  }
}

/** What MATRIX did for the candidate, and what was sent where. */
export function AuditCard() {
  const [entries, setEntries] = useState<AuditEntry[]>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    api
      .getAudit()
      .then(setEntries)
      .catch((e) => setError(e instanceof ApiError ? e.message : "Could not load the activity log."));
  }, []);
  const shown = (entries ?? []).map((e) => ({ e, text: describe(e) })).filter((x) => x.text).slice(0, 15);
  return (
    <Card>
      <CardHeader title="What MATRIX did for you" description="Every application sent, every approval and every use of AI. The full log is in your data download." action={<History className="size-4 text-ink-400" />} />
      <div className="px-5 pt-2 pb-5">
        {!entries && !error && <Skeleton className="h-16 w-full" />}
        {error && <Notice tone="ink">{error}</Notice>}
        {entries && shown.length === 0 && <p className="text-[13px] text-ink-500">Nothing yet. Start with Apply with MATRIX on a job.</p>}
        {shown.length > 0 && (
          <ol className="divide-y divide-ink-100 text-[13px]">
            {shown.map(({ e, text }, i) => (
              <li key={i} className="flex items-start justify-between gap-4 py-2">
                <span className="text-ink-800">
                  {text}
                  {typeof e.detail.runId === "string" && (
                    <>
                      {" "}
                      <Link to={`/agent/${e.detail.runId}`} className="text-ink-500 underline">
                        View
                      </Link>
                    </>
                  )}
                </span>
                <time className="shrink-0 text-[12px] text-ink-400">{formatDate(e.at)}</time>
              </li>
            ))}
          </ol>
        )}
      </div>
    </Card>
  );
}
