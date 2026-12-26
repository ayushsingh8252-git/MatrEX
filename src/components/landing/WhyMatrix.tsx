import type { ReactNode } from "react";
import { Check, CheckCircle2, CornerUpLeft, X } from "lucide-react";
import { cn } from "@/lib/cn";

/**
 * "Why MATRIX": where a job-board application ends up, what MATRIX does
 * instead, and a comparison with job boards and ChatGPT.
 * All names and messages are illustrative.
 */

type Tone = "bad" | "mute" | "ok";
const PILE: { name: string; src: string; ago: string; score: number; status: string; tone: Tone; avatar: string; you?: boolean; faded?: boolean }[] = [
  { name: "Rohan Mehta", src: "Naukri", ago: "2h ago", score: 41, status: "Auto-rejected", tone: "bad", avatar: "bg-[#eef0fb] text-[#4b5390]" },
  { name: "Ananya Iyer", src: "LinkedIn", ago: "3h ago", score: 55, status: "Not reviewed", tone: "mute", avatar: "bg-[#fdf0ea] text-[#9a5a3c]" },
  { name: "Karthik R.", src: "Instahyre", ago: "5h ago", score: 72, status: "Screening", tone: "ok", avatar: "bg-[#ebf6ee] text-[#3f7a52]" },
  { name: "You", src: "Easy Apply", ago: "1d ago", score: 63, status: "Not reviewed", tone: "mute", avatar: "bg-[#f1eefa] text-[#5d5486]", you: true },
  { name: "Sneha Gupta", src: "Naukri", ago: "1d ago", score: 38, status: "Auto-rejected", tone: "bad", avatar: "bg-[#fdf6e3] text-[#8d6d1e]" },
  { name: "Aditya Rao", src: "LinkedIn", ago: "2d ago", score: 59, status: "Not reviewed", tone: "mute", avatar: "bg-[#eaf3fb] text-[#3e6b8f]" },
  { name: "Pooja Nair", src: "Indeed", ago: "2d ago", score: 47, status: "Not reviewed", tone: "mute", avatar: "bg-[#eef0fb] text-[#4b5390]" },
  { name: "Vikram Singh", src: "Easy Apply", ago: "3d ago", score: 52, status: "Not reviewed", tone: "mute", avatar: "bg-[#fdf0ea] text-[#9a5a3c]", faded: true },
];

const STATUS: Record<Tone, string> = {
  bad: "bg-[#fdecec] text-[#c43d3d]",
  mute: "bg-[#f0f1f3] text-[#5b6372]",
  ok: "bg-[#fdf4d6] text-[#855c00]",
};

export function WhyMatrix() {
  return (
    <section id="why" className="relative scroll-mt-24 overflow-hidden bg-[#f4f5f8] py-20 sm:py-28">
      <div className="relative mx-auto max-w-6xl px-5 sm:px-8">
        <div className="mx-auto max-w-3xl text-center">
          <h2 className="font-serif text-[2.4rem] leading-[1.05] tracking-[-0.02em] text-ink-950 sm:text-[3.4rem]">
            Tired of applying and hearing nothing?
          </h2>
          <p className="mx-auto mt-5 max-w-2xl text-[16px] leading-relaxed text-ink-500 sm:text-[18px]">
            A job-board post gets hundreds of applications through the same button. The company's own careers page gets
            far fewer. So MATRIX applies there.
          </p>
        </div>

        <div className="relative mt-14 pb-2 lg:mt-16 lg:min-h-[780px]">
          <PileTable />
          <InboxCard />
        </div>

        <Comparison />
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Applicant pile                                                      */
/* ------------------------------------------------------------------ */

function PileTable() {
  return (
    <div className="relative overflow-hidden rounded-2xl border border-[#e4e6eb] bg-white shadow-[0_1px_2px_rgb(10_13_18/0.04),0_12px_32px_-12px_rgb(10_13_18/0.08)] lg:w-[78%]">
      <div className="flex items-center justify-between gap-3 px-5 py-4">
        <p className="text-[15px] text-ink-950">
          <span className="font-semibold">Software Engineer</span>
          <span className="text-ink-400"> · Vadodara</span>
        </p>
        <span className="rounded-full bg-[#f0f1f3] px-3 py-1 text-[13px] text-ink-600">1,284 applicants</span>
      </div>
      {/* scrolls sideways on phones, so a keyboard must be able to reach it too */}
      <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Example applicant list">
        <table className="w-full min-w-[620px] text-left">
          <thead className="border-y border-[#eceef1] bg-[#f8f9fa] text-[13px] text-ink-400">
            <tr>
              <th className="px-5 py-3 font-normal">Candidate</th>
              <th className="px-3 py-3 font-normal">Source</th>
              <th className="px-3 py-3 font-normal">Applied ↓</th>
              <th className="px-3 py-3 font-normal">AI score</th>
              <th className="px-5 py-3 font-normal">Status</th>
            </tr>
          </thead>
          <tbody className="text-[14px]">
            {PILE.map((r) =>
              r.faded ? (
                // the pile goes on: drawn as placeholder bars, not as faded text nobody can read
                <tr key={r.name} aria-hidden className="border-b border-[#f0f1f3] last:border-0">
                  <td className="px-5 py-3">
                    <div className="flex items-center gap-3">
                      <span className="size-8 rounded-full bg-[#f0f1f3]" />
                      <span className="h-2.5 w-28 rounded-full bg-[#f0f1f3]" />
                    </div>
                  </td>
                  <td className="px-3 py-3"><span className="block h-2.5 w-16 rounded-full bg-[#f0f1f3]" /></td>
                  <td className="px-3 py-3"><span className="block h-2.5 w-12 rounded-full bg-[#f0f1f3]" /></td>
                  <td className="px-3 py-3"><span className="block h-2.5 w-16 rounded-full bg-[#f0f1f3]" /></td>
                  <td className="px-5 py-3"><span className="block h-6 w-24 rounded-full bg-[#f0f1f3]" /></td>
                </tr>
              ) : (
              <tr
                key={r.name}
                className={cn("border-b border-[#f0f1f3] last:border-0", r.you && "bg-[#fef8dc]")}
              >
                <td className="relative px-5 py-3">
                  <div className="flex items-center gap-3">
                    <span className={cn("grid size-8 place-items-center rounded-full text-[12px] font-medium", r.avatar)}>
                      {r.name[0]}
                    </span>
                    <span className="font-medium text-ink-950">{r.name}</span>
                  </div>
                  {r.you && (
                    <Note tone="red" className="absolute -top-11 left-[112px] z-10 hidden -rotate-3 sm:flex" arrow="down">
                      Yours, one of 1,284
                    </Note>
                  )}
                </td>
                <td className="px-3 py-3 text-ink-500">{r.src}</td>
                <td className="px-3 py-3 text-ink-500">{r.ago}</td>
                <td className="px-3 py-3">
                  <div className="flex items-center gap-2">
                    <span className="w-6 text-ink-800 tabular-nums">{r.score}</span>
                    <span className="h-1 w-10 overflow-hidden rounded-full bg-[#eceef1]">
                      <span className="block h-full rounded-full bg-ink-400" style={{ width: `${r.score}%` }} />
                    </span>
                  </div>
                </td>
                <td className="px-5 py-3">
                  <span className={cn("rounded-full px-2.5 py-1 text-[13px] whitespace-nowrap", STATUS[r.tone])}>{r.status}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* With MATRIX: reply from the hiring team                             */
/* ------------------------------------------------------------------ */

function InboxCard() {
  return (
    <div className="relative z-10 mx-auto -mt-16 w-[94%] max-w-[580px] sm:-mt-24 lg:absolute lg:top-[40%] lg:right-0 lg:mt-0 lg:w-[48%] lg:max-w-none">
      <div className="pointer-events-none absolute -inset-10 rounded-[40px] bg-signal-200/40 blur-3xl" aria-hidden />
      <div className="relative rounded-2xl border border-[#e4e6eb] bg-white shadow-[0_24px_60px_-20px_rgb(10_13_18/0.25)]">
        <span className="absolute -top-4 left-6 inline-flex items-center gap-1.5 rounded-full bg-[#e3f6e8] px-3 py-1.5 text-[13px] font-medium text-[#1d7a3c]">
          <CheckCircle2 className="size-4" /> With MATRIX
        </span>

        <div className="flex flex-wrap items-center gap-2.5 border-b border-[#eceef1] px-6 pt-7 pb-4">
          <h3 className="text-[20px] text-ink-950 sm:text-[20px]">Backend Engineer application</h3>
          <span className="rounded bg-[#e8eaee] px-1.5 py-0.5 text-[12px] text-ink-500">Inbox</span>
        </div>

        <div className="flex items-center gap-3.5 border-b border-[#eceef1] px-6 py-4">
          <span className="grid size-10 shrink-0 place-items-center rounded-full bg-[#1a5fd0] text-[15px] text-white">Y</span>
          <div className="min-w-0 flex-1">
            <p className="text-[14px] font-semibold text-ink-950">me</p>
            <p className="truncate text-[14px] text-ink-500">
              Applied on careers.northwind.dev. I rebuilt payout reconciliation at my last job and cut its runtime…
            </p>
          </div>
          <span className="shrink-0 self-start text-[13px] text-ink-500">Mon</span>
        </div>

        <div className="px-6 pt-4 pb-6">
          <div className="relative flex items-start gap-3.5">
            <span className="grid size-10 shrink-0 place-items-center rounded-full bg-[#e8710a] text-[15px] text-white">P</span>
            <div className="min-w-0 flex-1">
              <p className="text-[15px] font-semibold text-ink-950">Priya, Engineering Lead</p>
              <p className="text-[14px] text-ink-500">to me</p>
            </div>
            <span className="shrink-0 text-[13px] text-ink-500">Wed</span>
            <Note tone="green" arrow="left" className="absolute top-1 left-[46%] hidden -rotate-2 sm:flex">
              The hiring team, not a job-board pile
            </Note>
          </div>
          <div className="mt-4 space-y-3.5 pl-0 text-[16px] leading-relaxed text-ink-950 sm:pl-[54px]">
            <p>Hi, thanks for applying directly.</p>
            <p>Reconciliation is exactly what this role owns, and you're one of the first through the door. Free for a quick call Thursday?</p>
            <p>Priya</p>
            <button
              type="button"
              tabIndex={-1}
              className="mt-1 inline-flex items-center gap-2 rounded-full border border-[#d6d9df] px-5 py-2 text-[15px] text-ink-800"
            >
              <CornerUpLeft className="size-4" /> Reply
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Comparison                                                          */
/* ------------------------------------------------------------------ */

const COMPARE: { title: string; good?: boolean; icon: ReactNode; points: string[] }[] = [
  {
    title: "Job boards and easy-apply",
    icon: (
      <div className="flex -space-x-2">
        <Tile className="bg-[#0a66c2] text-white">in</Tile>
        <Tile className="bg-white text-[#2557a7]">i</Tile>
        <Tile className="bg-white text-[#4a90e2]">n</Tile>
        <Tile className="bg-white text-ink-950">w:</Tile>
      </div>
    ),
    points: ["Only listings already reposted", "The same application, sent everywhere", "You land in the pile with everyone else"],
  },
  {
    title: "ChatGPT",
    icon: (
      <Tile className="bg-white text-ink-950">
        <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
          <circle cx="12" cy="12" r="3.2" />
          <path d="M12 3.5c2.6 0 4.3 2 4.3 4.3M20.5 12c0 2.6-2 4.3-4.3 4.3M12 20.5c-2.6 0-4.3-2-4.3-4.3M3.5 12c0-2.6 2-4.3 4.3-4.3" />
        </svg>
      </Tile>
    ),
    points: ["Cover letters sound like AI wrote them", "You find the openings yourself", "You fill every form by hand"],
  },
  {
    title: "MATRIX",
    good: true,
    icon: <Tile className="bg-ink-950 text-signal-400">M</Tile>,
    points: ["Finds fresh roles that fit you, daily", "Tailors your resume, in your words", "Telegram ping, one tap, form filled"],
  },
];

function Tile({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        "grid size-9 place-items-center rounded-[10px] border border-[#e4e6eb] text-[14px] font-bold shadow-[0_1px_3px_rgb(10_13_18/0.1)]",
        className,
      )}
    >
      {children}
    </span>
  );
}

function Comparison() {
  return (
    <div className="mt-20 sm:mt-24">
      <h3 className="text-center font-serif text-[2rem] leading-tight tracking-[-0.01em] text-ink-950 sm:text-[2.6rem]">
        Why not auto-apply tools or ChatGPT?
      </h3>
      <div className="mt-10 grid grid-cols-1 overflow-hidden rounded-sm border border-[#e4e6eb] md:grid-cols-3">
        {COMPARE.map((c, i) => (
          <div
            key={c.title}
            className={cn(
              "px-8 py-9",
              c.good ? "bg-white" : "bg-[#f8f9fb]",
              i > 0 && "border-t border-[#e4e6eb] md:border-t-0 md:border-l",
            )}
          >
            {c.icon}
            <h4 className={cn("mt-4 text-[18px]", c.good ? "text-ink-950" : "text-ink-600")}>{c.title}</h4>
            <ul className="mt-5 space-y-3">
              {c.points.map((p) => (
                <li key={p} className="flex gap-3 text-[15px] leading-snug">
                  {c.good ? (
                    <Check className="mt-0.5 size-4 shrink-0 text-[#1d7a3c]" strokeWidth={2.2} />
                  ) : (
                    <X className="mt-0.5 size-4 shrink-0 text-[#e07a7a]" strokeWidth={2} />
                  )}
                  <span className={c.good ? "text-ink-950" : "text-ink-500"}>{p}</span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Handwritten annotation pill                                         */
/* ------------------------------------------------------------------ */

export function Note({
  children,
  tone,
  arrow,
  className,
}: {
  children: ReactNode;
  tone: "red" | "green" | "yellow" | "blue";
  arrow?: "down" | "left";
  className?: string;
}) {
  const styles = {
    red: { pill: "bg-[#fde8e8] text-[#d23b3b]", stroke: "#e0574f" },
    green: { pill: "bg-[#e3f6e8] text-[#1d7a3c]", stroke: "#2fa865" },
    yellow: { pill: "bg-[#fdf1c7] text-[#8a5a00]", stroke: "#e2a417" },
    blue: { pill: "bg-[#e5eefc] text-[#2856b8]", stroke: "#3b74e0" },
  }[tone];
  return (
    <span className={cn("pointer-events-none items-center gap-1 whitespace-nowrap", arrow === "down" && "flex-col", className)}>
      {arrow === "left" && (
        <svg viewBox="0 0 40 16" className="h-4 w-10 shrink-0" fill="none" aria-hidden>
          <path d="M38 9c-9 4-21 4-33-1" stroke={styles.stroke} strokeWidth="1.8" strokeLinecap="round" />
          <path d="M9 3.5 4.5 8l5.5 2.6" stroke={styles.stroke} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
      <span
        className={cn(
          "rounded-lg px-3.5 py-1.5 font-hand text-[20px] leading-none font-bold shadow-[0_2px_8px_rgb(10_13_18/0.08)]",
          styles.pill,
        )}
      >
        {children}
      </span>
      {arrow === "down" && (
        <svg viewBox="0 0 24 30" className="-mt-0.5 ml-6 h-7 w-6" fill="none" aria-hidden>
          <path d="M18 2c3 10-1 18-11 24" stroke={styles.stroke} strokeWidth="1.8" strokeLinecap="round" />
          <path d="M5 19.5 6.5 26l6.5-1" stroke={styles.stroke} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
    </span>
  );
}
