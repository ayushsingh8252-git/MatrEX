import { useEffect, useState } from "react";
import { CheckCircle2, CircleAlert, ScanSearch } from "lucide-react";
import { Card, CardHeader } from "@/components/ui/Card";
import { Notice, Skeleton } from "@/components/ui/Feedback";
import { MatchRing } from "@/components/ui/MatchRing";
import { NewBadge } from "@/components/ui/NewBadge";
import { markFeatureSeen } from "@/hooks/useFeatureSeen";
import { api, ApiError, type ResumeCheck } from "@/services/api";

/**
 * "Will applicant-tracking systems read my resume?" Rules only: the file is
 * read, checked and forgotten. Shows the score and the top fixes; passed
 * checks fold away so the card stays short.
 */
export function ResumeCheckCard({ resumeKey }: { resumeKey: string }) {
  const [report, setReport] = useState<ResumeCheck>();
  const [error, setError] = useState<string>();
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    setReport(undefined);
    setError(undefined);
    api
      .resumeCheck()
      .then((r) => {
        setReport(r);
        markFeatureSeen("resume-check");
      })
      .catch((e) => setError(e instanceof ApiError ? e.message : "Could not check the resume."));
  }, [resumeKey]);

  const failed = report?.checks.filter((c) => !c.ok) ?? [];
  const passed = report?.checks.filter((c) => c.ok) ?? [];

  return (
    <Card id="resume-check" className="scroll-mt-24">
      <CardHeader
        title={
          <span className="inline-flex items-center gap-2">
            Resume check <NewBadge feature="resume-check" />
          </span>
        }
        description="Whether applicant-tracking systems can read your resume, and what to fix. Nothing is stored."
        action={<ScanSearch className="size-4 text-ink-400" />}
      />
      <div className="p-5 pt-4">
        {!report && !error && <Skeleton className="h-20 w-full" />}
        {error && <Notice tone="ink">{error}</Notice>}
        {report && (
          <div className="flex gap-4">
            <MatchRing score={report.score} size={56} />
            <div className="min-w-0 flex-1">
              {failed.length === 0 ? (
                <p className="flex items-center gap-1.5 text-[13px] text-signal-700">
                  <CheckCircle2 className="size-4" /> Looks good. Systems should read it well.
                </p>
              ) : (
                <ul className="space-y-2">
                  {failed.slice(0, 5).map((c) => (
                    <li key={c.id} className="text-[13px]">
                      <p className="flex items-center gap-1.5 font-medium text-ink-900">
                        <CircleAlert className="size-3.5 shrink-0 text-amber-600" /> {c.title}
                      </p>
                      <p className="pl-5 text-[12.5px] text-ink-500">{c.fix}</p>
                    </li>
                  ))}
                </ul>
              )}
              {passed.length > 0 && (
                <button onClick={() => setShowAll((s) => !s)} className="mt-2 text-[12px] font-medium text-ink-500 hover:text-ink-900">
                  {showAll ? "Hide passed checks" : `${passed.length} checks passed`}
                </button>
              )}
              {showAll && (
                <ul className="mt-1 space-y-1">
                  {passed.map((c) => (
                    <li key={c.id} className="flex items-center gap-1.5 text-[12.5px] text-ink-600">
                      <CheckCircle2 className="size-3.5 text-signal-600" /> {c.title}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </div>
    </Card>
  );
}
