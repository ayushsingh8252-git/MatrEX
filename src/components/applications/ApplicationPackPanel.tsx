import { Link } from "react-router";
import { CheckCircle2, CircleAlert, ExternalLink, FileText } from "lucide-react";
import type { ApplicationPack } from "@/services/api";
import { Skeleton } from "@/components/ui/Feedback";
import { cn } from "@/lib/cn";
import { TailorSection } from "./TailorSection";
import { CoverLetterSection } from "./CoverLetterSection";

/**
 * The details an application form would be filled with, taken from your
 * profile and answers, and what is still missing. Read-only: nothing is
 * sent to the employer.
 */
export function ApplicationPackPanel({ pack, error }: { pack?: ApplicationPack; error?: string }) {
  if (error) return <p className="p-5 text-[12.5px] text-red-600">{error}</p>;
  if (!pack) {
    return (
      <div className="space-y-2 p-5">
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-24 w-full" />
      </div>
    );
  }
  return (
    <div className="border-b border-ink-100 p-5">
      <div className="flex items-start justify-between gap-3">
        <h3 className="text-[13px] font-semibold text-ink-950">Application package</h3>
        <span className="rounded-full bg-ink-100 px-2 py-0.5 text-[11px] font-medium text-ink-600">
          {pack.channel === "email" ? "Applies by email" : `Applies on ${pack.ats}`}
        </span>
      </div>

      {pack.ready ? (
        <p className="mt-2 flex items-center gap-1.5 text-[12.5px] text-signal-700">
          <CheckCircle2 className="size-4" /> Everything the form usually asks for is ready.
        </p>
      ) : (
        <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2.5 text-[12.5px] text-amber-900">
          <p className="flex items-center gap-1.5 font-medium">
            <CircleAlert className="size-4" /> Still needed: {pack.missing.join(", ")}
          </p>
          <p className="mt-1">
            Add answers in <Link to="/settings" className="font-medium underline">Settings</Link> and details in your{" "}
            <Link to="/profile" className="font-medium underline">profile</Link>.
          </p>
        </div>
      )}

      <dl className="mt-3 divide-y divide-ink-100 rounded-lg border border-ink-200/80 text-[12.5px]">
        <div className="flex items-center justify-between gap-3 px-3 py-2">
          <dt className="flex items-center gap-1.5 text-ink-500">
            <FileText className="size-3.5" /> Resume
          </dt>
          <dd className={cn("font-medium", pack.resumeAttached ? "text-ink-900" : "text-amber-700")}>
            {pack.resumeAttached ? "Uploaded" : "Not uploaded"}
          </dd>
        </div>
        {pack.fields.filter((f) => f.key !== "cover_letter").map((f) => (
          <div key={f.key} className="flex items-start justify-between gap-3 px-3 py-2">
            <dt className="text-ink-500">{f.label}</dt>
            <dd className={cn("max-w-[60%] text-right font-medium break-words", f.value ? "text-ink-900" : f.required ? "text-amber-700" : "text-ink-400")}>
              {f.value ?? (f.required ? "Missing" : "Not set")}
            </dd>
          </div>
        ))}
      </dl>

      {pack.resumeAttached && <TailorSection applicationId={pack.applicationId} />}
      <CoverLetterSection applicationId={pack.applicationId} channel={pack.channel === "email" ? "email" : "page"} />

      <p className="mt-3 flex items-center gap-1 text-[12px] text-ink-500">
        <ExternalLink className="size-3.5" />
        {pack.channel === "email"
          ? `${pack.applyEmail} is published on the company's careers page. MATRIX does not send anything without your approval.`
          : "You submit on the company's own page. MATRIX does not send anything without your approval."}
      </p>
    </div>
  );
}
