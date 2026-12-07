import { useEffect, useState, type ReactNode } from "react";
import {
  ChevronDown,
  Image as ImageIcon,
  Link2,
  Lock,
  Maximize2,
  Minus,
  MoreVertical,
  Paperclip,
  PenLine,
  Smile,
  Trash2,
  Triangle,
  Type,
  X,
} from "lucide-react";
import { cn } from "@/lib/cn";
import { usePrefersReducedMotion } from "./doodles";

/**
 * "Real applications. Not AI slop." Toggles between a generic AI cover note
 * and the kind MATRIX drafts from your real resume and the job listing.
 * Illustrative copy; the company and the candidate are fictional.
 */

type Mode = "ai" | "matrix";

export function HumanizedDrafts() {
  const [mode, setMode] = useState<Mode>("ai");
  const [touched, setTouched] = useState(false);
  const reduced = usePrefersReducedMotion();

  // Flip between the two drafts until the visitor picks one.
  useEffect(() => {
    if (touched || reduced) return;
    const t = setInterval(() => setMode((m) => (m === "ai" ? "matrix" : "ai")), 7000);
    return () => clearInterval(t);
  }, [touched, reduced]);

  const pick = (m: Mode) => {
    setTouched(true);
    setMode(m);
  };
  const ai = mode === "ai";

  return (
    <section className="relative overflow-hidden bg-[#0d0d0f] py-20 text-white sm:py-28">
      <div className="mx-auto max-w-5xl px-5 sm:px-8">
        <h2 className="text-center font-serif text-[2.5rem] leading-none tracking-[-0.02em] sm:text-[4rem]">
          Real applications.{" "}
          <span className="text-white/45">
            Not{" "}
            <span className="relative inline-block">
              AI slop
              <svg viewBox="0 0 200 20" preserveAspectRatio="none" className="absolute top-1/2 -left-[3%] h-4 w-[106%] -translate-y-1/3" aria-hidden>
                <path d="M2 12C50 7 120 6 198 10" stroke="#f0563f" strokeWidth="4" strokeLinecap="round" fill="none" />
              </svg>
            </span>
            .
          </span>
        </h2>

        <div className="mt-8 flex justify-center">
          <div role="tablist" aria-label="Compare drafts" className="inline-flex rounded-full bg-white/10 p-1">
            {(["ai", "matrix"] as const).map((m) => (
              <button
                key={m}
                role="tab"
                aria-selected={mode === m}
                onClick={() => pick(m)}
                className={cn(
                  "rounded-full px-4 py-2 text-[14.5px] transition",
                  mode === m ? "bg-white text-ink-950" : "text-white/70 hover:text-white",
                )}
              >
                {m === "ai" ? "AI draft" : "MATRIX"}
              </button>
            ))}
          </div>
        </div>

        <p className={cn("mt-5 flex items-center justify-center gap-2.5 text-[16.5px]", ai ? "text-[#ff7a6b]" : "text-signal-300")}>
          <span className={cn("size-2.5 rounded-full", ai ? "bg-[#f0563f]" : "bg-signal-400")} />
          {ai ? "Why recruiters skip it" : "How MATRIX writes it"}
        </p>

        <Compose key={mode} mode={mode} />

        <p className="mt-6 text-center text-[13px] text-white/40">
          MATRIX only uses what is on your resume and in the listing. Nothing is sent without your OK.
        </p>
      </div>
    </section>
  );
}

function Compose({ mode }: { mode: Mode }) {
  const ai = mode === "ai";
  return (
    <div className="mt-10 animate-fade-up rounded-xl bg-white text-ink-950 shadow-[0_30px_80px_-20px_rgb(0_0_0/0.6)]">
      <div className="flex items-center justify-between rounded-t-xl bg-[#f2f6fc] px-5 py-3">
        <span className="text-[15px] font-medium">New Message</span>
        <span className="flex items-center gap-4 text-ink-500">
          <Minus className="size-4" />
          <Maximize2 className="size-3.5" />
          <X className="size-4" />
        </span>
      </div>

      <div className="px-5">
        <div className="flex items-center gap-3 border-b border-[#eceef1] py-3">
          <span className="text-[15px] text-ink-500">To</span>
          <span className="inline-flex items-center gap-2 rounded-full border border-[#d6d9df] py-0.5 pr-3 pl-0.5 text-[14.5px]">
            <span className="grid size-6 place-items-center rounded-full bg-[#1a5fd0] text-[11px] text-white">N</span>
            Hiring team at Northwind Labs
          </span>
          <span className="ml-auto hidden text-[14px] text-ink-400 sm:inline">Cc Bcc</span>
        </div>

        <div className="border-b border-[#eceef1] py-3.5 text-[16px]">
          {ai ? (
            <Mark tone="bad" note="Vague, reads like spam" place="right">
              Application for the Position
            </Mark>
          ) : (
            <>
              Backend Engineer at{" "}
              <Mark tone="good" note="Role + company" place="right">
                Northwind Labs
              </Mark>
            </>
          )}
        </div>

        <div className="space-y-4 pt-5 pb-9 text-[15.5px] leading-[1.75] sm:text-[16px]">{ai ? <AiBody /> : <MatrixBody />}</div>
      </div>

      <div className="flex items-center gap-4 px-4 pb-4 sm:gap-5">
        <span className={cn("inline-flex overflow-hidden rounded-full bg-[#0b57d0] text-white", !ai && "ring-4 ring-[#0b57d0]/25")}>
          <span className="px-6 py-2.5 text-[15.5px] font-medium">Send</span>
          <span className="grid place-items-center border-l border-white/25 px-2.5">
            <ChevronDown className="size-4" />
          </span>
        </span>
        <span className="hidden items-center gap-5 text-ink-600 sm:flex">
          <Type className="size-[18px]" />
          <Paperclip className="size-[18px]" />
          <Link2 className="size-[18px]" />
          <Smile className="size-[18px]" />
          <Triangle className="size-[18px]" />
          <ImageIcon className="size-[18px]" />
          <Lock className="size-[18px]" />
          <PenLine className="size-[18px]" />
          <MoreVertical className="size-[18px]" />
        </span>
        <Trash2 className="ml-auto size-[18px] text-ink-600" />
      </div>
    </div>
  );
}

function AiBody() {
  return (
    <>
      <p>Dear Hiring Manager,</p>
      <p>
        I am writing to express my <Mark tone="bad">keen interest in your esteemed organization</Mark>, as your{" "}
        <Mark tone="bad">commitment to innovation</Mark> truly resonates with me and{" "}
        <Mark tone="bad" note="Could be any company" place="below">
          aligns with my values
        </Mark>
        .
      </p>
      <p>
        As a <Mark tone="bad">passionate, results-driven developer</Mark>, I have a <Mark tone="bad">proven track record</Mark> of
        delivering high-quality solutions and I <Mark tone="bad">thrive in fast-paced environments</Mark>. I am also a quick
        learner who{" "}
        <Mark tone="bad" note="Buzzwords, no proof" place="below">
          brings a lot to the table
        </Mark>
        .
      </p>
      <p>
        I believe I would be <Mark tone="bad">a great cultural fit</Mark> and would{" "}
        <Mark tone="bad">welcome the opportunity to discuss</Mark> at{" "}
        <Mark tone="bad" note="Long, vague ask" place="under">
          your earliest convenience
        </Mark>
        .
      </p>
      <p className="text-ink-600">Arjun</p>
    </>
  );
}

function MatrixBody() {
  return (
    <>
      <p>Hi Northwind team,</p>
      <p>
        I saw the Backend Engineer role on your careers page this morning. It asks for{" "}
        <Mark tone="good" note="Matches the listing" place="below">
          Go, PostgreSQL and Kafka
        </Mark>
        , which is my day-to-day stack.
      </p>
      <p>
        At a Vadodara fintech I rebuilt our payout reconciliation job:{" "}
        <Mark tone="good">runtime went from 40 minutes to 6</Mark> and{" "}
        <Mark tone="good" note="Real numbers, from your resume" place="below">
          failed payouts dropped from 2.1% to 0.4%
        </Mark>
        .
      </p>
      <p>
        I'd love to do that kind of work on your payments team.{" "}
        <Mark tone="good" note="One easy ask" place="under">
          Could we talk for 15 minutes this week
        </Mark>
        ?
      </p>
      <p className="text-ink-600">Arjun</p>
    </>
  );
}

/** Highlighted phrase with an optional handwritten note pinned to it. */
function Mark({
  children,
  tone,
  note,
  place = "right",
}: {
  children: ReactNode;
  tone: "bad" | "good";
  note?: string;
  place?: "right" | "below" | "under";
}) {
  const bad = tone === "bad";
  return (
    <span className="relative">
      <span className={cn("rounded-[3px] px-0.5 box-decoration-clone", bad ? "bg-[#fde3e3] text-[#d61f1f]" : "bg-[#e1f5e6] text-[#1a7a36]")}>
        {children}
      </span>
      {note && (
        <span
          className={cn(
            "pointer-events-none absolute z-10 hidden items-center gap-1 whitespace-nowrap md:inline-flex",
            place === "right"
              ? "top-1/2 left-full ml-1 -translate-y-1/2"
              : place === "below"
                ? "top-[85%] right-0 translate-x-[30%]"
                : "top-[90%] left-[55%]",
          )}
        >
          <svg viewBox="0 0 40 16" className="h-3.5 w-9 shrink-0" fill="none" aria-hidden>
            <path
              d={place === "right" ? "M2 6c8 9 22 9 36 3" : "M2 2c6 9 22 12 36 8"}
              stroke={bad ? "#e2a417" : "#3b74e0"}
              strokeWidth="1.8"
              strokeLinecap="round"
            />
          </svg>
          <span
            className={cn(
              "rounded-lg px-3 py-1 font-hand text-[18px] leading-none font-bold shadow-[0_2px_8px_rgb(10_13_18/0.12)]",
              place === "right" ? "-rotate-1" : "rotate-[-2deg]",
              bad ? "bg-[#fdf1c7] text-[#8a5a00]" : "bg-[#e5eefc] text-[#2856b8]",
            )}
          >
            {note}
          </span>
        </span>
      )}
    </span>
  );
}
