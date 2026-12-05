import { useRef, useState, type DragEvent } from "react";
import { FileText, RefreshCw, Trash2, UploadCloud } from "lucide-react";
import type { ResumeFile } from "@/types";
import { Button } from "@/components/ui/Button";
import { formatDate } from "@/lib/date";
import { cn } from "@/lib/cn";

const ACCEPT = [".pdf", ".doc", ".docx"];
const MAX_MB = 5;

/**
 * Resume upload UI. Phase 1 only records file metadata locally —
 * the file is never uploaded or parsed.
 */
export function ResumeUpload({ resume, onChange }: { resume: ResumeFile | null; onChange: (r: ResumeFile | null) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const accept = (file: File) => {
    const ext = "." + file.name.split(".").pop()?.toLowerCase();
    if (!ACCEPT.includes(ext)) return setError("Please upload a PDF or Word document.");
    if (file.size > MAX_MB * 1024 * 1024) return setError(`File is larger than ${MAX_MB} MB.`);
    setError(null);
    setBusy(true);
    // brief local "processing" state — no network request is made
    setTimeout(() => {
      onChange({ name: file.name, sizeKb: Math.max(1, Math.round(file.size / 1024)), uploadedAt: new Date().toISOString() });
      setBusy(false);
    }, 600);
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDrag(false);
    const f = e.dataTransfer.files?.[0];
    if (f) accept(f);
  };

  return (
    <div>
      <input
        ref={input}
        type="file"
        accept={ACCEPT.join(",")}
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) accept(f);
          e.target.value = "";
        }}
      />
      {resume && !busy ? (
        <div className="flex items-center gap-3 rounded-lg border border-ink-200 bg-white p-3 shadow-card">
          <span className="grid size-10 place-items-center rounded-lg bg-red-50 text-red-600 ring-1 ring-red-100">
            <FileText className="size-5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[13.5px] font-medium text-ink-900">{resume.name}</p>
            <p className="text-[12px] text-ink-500">
              {resume.sizeKb} KB · added {formatDate(resume.uploadedAt)}
            </p>
          </div>
          <Button variant="ghost" size="sm" onClick={() => input.current?.click()} aria-label="Replace resume" className="px-2">
            <RefreshCw className="size-4" />
          </Button>
          <Button variant="ghost" size="sm" onClick={() => onChange(null)} aria-label="Remove resume" className="px-2 hover:text-red-600">
            <Trash2 className="size-4" />
          </Button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => input.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            setDrag(true);
          }}
          onDragLeave={() => setDrag(false)}
          onDrop={onDrop}
          disabled={busy}
          className={cn(
            "flex w-full flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-8 text-center transition",
            drag ? "border-signal-500 bg-signal-50" : "border-ink-200 bg-ink-50/50 hover:border-ink-300 hover:bg-ink-50",
          )}
        >
          <span className={cn("grid size-11 place-items-center rounded-xl bg-white shadow-card ring-1 ring-ink-200", busy && "animate-pulse")}>
            <UploadCloud className="size-5 text-ink-600" />
          </span>
          <p className="mt-3 text-[14px] font-medium text-ink-900">{busy ? "Reading file…" : "Drop your resume here, or browse"}</p>
          <p className="mt-1 text-[12px] text-ink-500">PDF, DOC or DOCX · up to {MAX_MB} MB</p>
        </button>
      )}
      {error && <p className="mt-2 text-[12.5px] text-red-600">{error}</p>}
      <p className="mt-2 text-[11.5px] text-ink-500">Stored only in this browser for the demo. Your file is not uploaded or parsed.</p>
    </div>
  );
}
