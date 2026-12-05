import { Bell, FileCheck2, Radar, Target } from "lucide-react";
import { SectionHeading, Accent } from "@/components/ui/SectionHeading";
import { cn } from "@/lib/cn";
import { Bolt, Eyeball, Magnifier, PaperPlane } from "./doodles";

const TILT = ["-2deg", "1.5deg", "-1.2deg", "2deg"];
const STICKERS = [
  <Magnifier key="m" size={58} />,
  <Bolt key="b" size={52} rotate={14} />,
  <PaperPlane key="p" size={110} />,
  <Eyeball key="e" size={50} veins blinkDelay={2.2} />,
];

const STEPS = [
  {
    n: "01",
    icon: Radar,
    title: "Discover fresh opportunities",
    body: "We maintain a directory of companies and their official career pages. New openings are picked up from the source, not reposted from job boards.",
    visual: <DiscoverVisual />,
  },
  {
    n: "02",
    icon: Target,
    title: "Match your profile",
    body: "Upload your resume and set preferred roles and locations. Every opening gets a transparent match score with matched and missing skills.",
    visual: <MatchVisual />,
  },
  {
    n: "03",
    icon: FileCheck2,
    title: "Prepare applications",
    body: "Create an application workspace per role. AI-tailored resumes and cover letters arrive next — always grounded in your real experience.",
    visual: <PrepareVisual />,
  },
  {
    n: "04",
    icon: Bell,
    title: "Track your progress",
    body: "From prepared to offer, keep every application, status change and recruiter response in one timeline.",
    visual: <TrackVisual />,
  },
];

export function HowItWorks() {
  return (
    <section id="how-it-works" className="scroll-mt-24 py-20 sm:py-28">
      <div className="mx-auto max-w-7xl px-5 sm:px-8">
        <SectionHeading
          eyebrow="How it works"
          title={
            <>
              From career page to offer, <Accent>in one flow.</Accent>
            </>
          }
          description="MATRIX starts at the source — the company — and works forward to you. Four steps replace hours of searching across portals."
        />
        <div className="mt-16 grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-4 lg:gap-5">
          {STEPS.map(({ n, icon: Icon, title, body, visual }, i) => (
            <article
              key={n}
              style={{ ["--tilt" as string]: TILT[i] }}
              className="group relative flex flex-col rounded-2xl border-2 border-ink-950 bg-white shadow-[5px_5px_0_rgb(10_13_18)] transition duration-300 ease-[cubic-bezier(0.3,1.5,0.5,1)] hover:-translate-y-1.5 hover:rotate-0 md:hover:rotate-0 hover:shadow-[8px_10px_0_rgb(10_13_18)] md:rotate-[var(--tilt)]"
            >
              <div
                className={cn(
                  "pointer-events-none absolute z-10 transition duration-300 group-hover:scale-110 group-hover:rotate-6",
                  i === 2 ? "-top-9 -right-2 sm:-right-6" : "-top-6 -right-3 sm:-right-4",
                )}
                aria-hidden
              >
                {STICKERS[i]}
              </div>
              <div className="relative h-40 overflow-hidden rounded-t-[14px] border-b-2 border-ink-950 bg-ink-50/70">
                <div className="absolute inset-0 bg-dots opacity-60" />
                <div className="relative flex h-full items-center justify-center p-5">{visual}</div>
              </div>
              <div className="flex flex-1 flex-col p-5">
                <div className="flex items-center justify-between">
                  <span className="grid size-8 place-items-center rounded-lg bg-ink-950 text-signal-400">
                    <Icon className="size-4" />
                  </span>
                  <span className="font-mono text-[12px] text-ink-300">{n}</span>
                </div>
                <h3 className="mt-4 text-[16px] font-semibold tracking-tight text-ink-950">{title}</h3>
                <p className="mt-2 text-[13.5px] leading-relaxed text-ink-500">{body}</p>
              </div>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}

/* --- tiny illustrative UIs (pure markup, no data) --- */

function Row({ w, accent, className }: { w: string; accent?: boolean; className?: string }) {
  return <div className={cn("h-2 rounded-full", accent ? "bg-signal-400" : "bg-ink-200", className)} style={{ width: w }} />;
}

function DiscoverVisual() {
  return (
    <div className="w-full max-w-[220px] space-y-2">
      {["careers", "jobs", "join-us"].map((p, i) => (
        <div key={p} className="flex items-center gap-2 rounded-md border border-ink-200 bg-white px-2.5 py-1.5 shadow-card">
          <span className={cn("size-1.5 rounded-full", i === 0 ? "bg-signal-500 animate-pulse-dot" : "bg-ink-300")} />
          <span className="font-mono text-[10px] text-ink-500">/{p}</span>
          {i === 0 && <span className="ml-auto rounded bg-signal-50 px-1 text-[9px] font-semibold text-signal-700">+2 NEW</span>}
        </div>
      ))}
    </div>
  );
}

function MatchVisual() {
  return (
    <div className="w-full max-w-[220px] rounded-lg border border-ink-200 bg-white p-3 shadow-card">
      {[
        ["Skills", "78%"],
        ["Experience", "100%"],
        ["Location", "100%"],
      ].map(([k, v], i) => (
        <div key={k} className={cn("flex items-center gap-2", i > 0 && "mt-2")}>
          <span className="w-16 text-[10px] text-ink-500">{k}</span>
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-ink-100">
            <div className="h-full rounded-full bg-signal-500 transition-all duration-700 group-hover:opacity-80" style={{ width: v }} />
          </div>
        </div>
      ))}
    </div>
  );
}

function PrepareVisual() {
  return (
    <div className="relative w-full max-w-[200px]">
      <div className="absolute -top-2 left-4 h-24 w-full -rotate-3 rounded-lg border border-ink-200 bg-white" />
      <div className="relative space-y-1.5 rounded-lg border border-ink-200 bg-white p-3 shadow-card">
        <Row w="45%" className="bg-ink-800" />
        <Row w="90%" />
        <Row w="75%" />
        <Row w="60%" accent />
        <Row w="82%" />
      </div>
    </div>
  );
}

function TrackVisual() {
  const steps = ["Prepared", "Submitted", "Interview"];
  return (
    <div className="flex w-full max-w-[220px] items-center">
      {steps.map((s, i) => (
        <div key={s} className="flex flex-1 items-center">
          <div className="flex flex-col items-center gap-1.5">
            <span className={cn("grid size-5 place-items-center rounded-full text-[9px] font-bold", i < 2 ? "bg-ink-950 text-white" : "bg-signal-400 text-ink-950 ring-4 ring-signal-100")}>
              {i + 1}
            </span>
            <span className="text-[9.5px] text-ink-500">{s}</span>
          </div>
          {i < steps.length - 1 && <div className="mx-1 mb-4 h-px flex-1 bg-ink-300" />}
        </div>
      ))}
    </div>
  );
}
