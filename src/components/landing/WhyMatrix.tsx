import type { ReactNode } from "react";
import { ArrowRight, Check, CheckCheck, X } from "lucide-react";
import { SectionHeading, Accent } from "@/components/ui/SectionHeading";
import { ButtonLink } from "@/components/ui/Button";
import { cn } from "@/lib/cn";
import { Bolt, CurlyArrow, Eyeball, Sparkle, Squiggle } from "./doodles";

/**
 * "Why MATRIX": the problem with job-board applications, how MATRIX
 * differs, and a three-way comparison. All mockups are illustrative.
 */

const PILE = [
  { who: "A. S.", src: "Naukri", ago: "3d", score: 41, status: "Auto-rejected", tone: "bad" },
  { who: "R. P.", src: "LinkedIn", ago: "3d", score: 62, status: "Not reviewed", tone: "mute" },
  { who: "You", src: "Easy Apply", ago: "2d", score: 58, status: "Not reviewed", tone: "you" },
  { who: "K. M.", src: "Indeed", ago: "2d", score: 74, status: "Screening", tone: "ok" },
  { who: "D. J.", src: "LinkedIn", ago: "1d", score: 39, status: "Auto-rejected", tone: "bad" },
] as const;

const COMPARE = [
  {
    title: "Job boards & easy-apply",
    good: false,
    points: ["Reposted listings, often days late", "The same one-click application as everyone else", "You land in a pile of hundreds"],
  },
  {
    title: "ChatGPT & copy-paste",
    good: false,
    points: ["Cover letters that read like AI wrote them", "You still hunt for openings yourself", "You fill every application form by hand"],
  },
  {
    title: "MATRIX",
    good: true,
    points: [
      "Openings straight from company career pages",
      "Tailored from your real resume, never invented",
      "WhatsApp ping, one tap, and the agent fills the form",
    ],
  },
];

export function WhyMatrix() {
  return (
    <section id="why" className="relative scroll-mt-24 overflow-hidden border-t-2 border-ink-950 bg-white py-20 sm:py-28">
      <div className="pointer-events-none absolute inset-0 bg-dots opacity-40" />
      <Sparkle size={18} className="absolute top-16 left-[6%] hidden md:block" />
      <Sparkle size={12} color="#ff7a5c" className="absolute right-[7%] bottom-28" style={{ animationDelay: "1.2s" }} />

      <div className="relative mx-auto max-w-7xl px-5 sm:px-8">
        <SectionHeading
          eyebrow="Why MATRIX"
          title={
            <>
              Tired of applying and <Accent>hearing nothing?</Accent>
            </>
          }
          description="A job-board post collects hundreds of applications through the same button. MATRIX goes to the company's own career page, gets you there early, and applies where the hiring team actually looks."
          action={
            <ButtonLink to="/companies" variant="secondary" rightIcon={<ArrowRight className="size-4" />}>
              Browse the company directory
            </ButtonLink>
          }
        />

        {/* --- before / after mockups --- */}
        <div className="relative mt-14 grid grid-cols-1 items-start gap-10 lg:grid-cols-[1.15fr_1fr] lg:gap-14">
          <div className="relative md:-rotate-1">
            <p className="mb-3 font-mono text-[11px] font-semibold tracking-[0.14em] text-coral-600 uppercase">Where a job-board application goes</p>
            <PileMockup />
          </div>

          <CurlyArrow className="absolute top-1/2 left-[53%] hidden w-20 -translate-y-1/2 lg:block" />

          <div className="relative md:rotate-1">
            <p className="mb-3 font-mono text-[11px] font-semibold tracking-[0.14em] text-signal-700 uppercase">With MATRIX</p>
            <ChatMockup />
            <div className="pointer-events-none absolute -top-8 -right-3" aria-hidden>
              <Bolt size={50} rotate={16} />
            </div>
          </div>
        </div>

        {/* --- comparison --- */}
        <div className="mt-24">
          <h3 className="relative w-fit font-display text-2xl font-bold tracking-tight text-ink-950 sm:text-3xl">
            Why not auto-apply tools or ChatGPT?
            <Squiggle className="absolute -bottom-3 left-0 w-40" />
          </h3>
          <div className="mt-10 grid grid-cols-1 gap-6 md:grid-cols-3">
            {COMPARE.map((c) => (
              <article
                key={c.title}
                className={cn(
                  "relative rounded-2xl border-2 border-ink-950 p-6 transition duration-300 ease-[cubic-bezier(0.3,1.5,0.5,1)] hover:-translate-y-1.5",
                  c.good
                    ? "bg-ink-950 text-white shadow-[6px_6px_0_#32d583] hover:shadow-[8px_10px_0_#32d583] md:-rotate-1"
                    : "bg-white shadow-[5px_5px_0_rgb(10_13_18)] hover:shadow-[8px_10px_0_rgb(10_13_18)]",
                )}
              >
                {c.good && (
                  <div className="pointer-events-none absolute -top-6 -right-4" aria-hidden>
                    <Eyeball size={46} veins blinkDelay={1.4} />
                  </div>
                )}
                <h4 className={cn("text-[17px] font-semibold tracking-tight", c.good ? "text-signal-300" : "text-ink-950")}>{c.title}</h4>
                <ul className="mt-5 space-y-3">
                  {c.points.map((p) => (
                    <li key={p} className="flex gap-2.5 text-[14px] leading-snug">
                      <span
                        className={cn(
                          "mt-0.5 grid size-5 shrink-0 place-items-center rounded-full",
                          c.good ? "bg-signal-400 text-ink-950" : "bg-coral-400/15 text-coral-600",
                        )}
                      >
                        {c.good ? <Check className="size-3" strokeWidth={3} /> : <X className="size-3" strokeWidth={3} />}
                      </span>
                      <span className={c.good ? "text-white/90" : "text-ink-600"}>{p}</span>
                    </li>
                  ))}
                </ul>
              </article>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

function PileMockup() {
  return (
    <div className="overflow-hidden rounded-2xl border-2 border-ink-950 bg-white shadow-[6px_6px_0_rgb(10_13_18)]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-ink-950 bg-ink-50 px-4 py-3">
        <div>
          <p className="text-[13.5px] font-semibold text-ink-950">Software Engineer · Vadodara</p>
          <p className="text-[11.5px] text-ink-500">Posted on 6 job boards</p>
        </div>
        <span className="rounded-full border-2 border-ink-950 bg-sun-300 px-2.5 py-0.5 font-mono text-[11px] font-bold text-ink-950">1,284 applicants</span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[440px] text-left text-[12px]">
          <thead className="font-mono text-[10px] tracking-wider text-ink-400 uppercase">
            <tr>
              <th className="px-4 py-2 font-medium">Candidate</th>
              <th className="px-2 py-2 font-medium">Source</th>
              <th className="px-2 py-2 font-medium">Applied</th>
              <th className="px-2 py-2 font-medium">AI score</th>
              <th className="px-4 py-2 font-medium">Status</th>
            </tr>
          </thead>
          <tbody>
            {PILE.map((r) => (
              <tr key={r.who} className={cn("border-t border-ink-100", r.tone === "you" && "bg-coral-400/10")}>
                <td className="px-4 py-2.5">
                  <span className={cn("font-medium", r.tone === "you" ? "text-coral-600" : "text-ink-700 blur-[2px]")}>{r.who}</span>
                </td>
                <td className="px-2 py-2.5 text-ink-500">{r.src}</td>
                <td className="px-2 py-2.5 font-mono text-ink-400">{r.ago}</td>
                <td className="px-2 py-2.5 font-mono text-ink-600">{r.score}</td>
                <td className="px-4 py-2.5">
                  <span
                    className={cn(
                      "rounded px-1.5 py-0.5 text-[10.5px] font-semibold",
                      r.tone === "bad" && "bg-coral-400/15 text-coral-600",
                      (r.tone === "mute" || r.tone === "you") && "bg-ink-100 text-ink-500",
                      r.tone === "ok" && "bg-sun-200 text-sun-500",
                    )}
                  >
                    {r.status}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="border-t-2 border-dashed border-ink-200 px-4 py-2.5 text-center font-mono text-[11px] text-coral-600">
        ↑ Yours, one of 1,284
      </p>
    </div>
  );
}

function Bubble({ me, children, time }: { me?: boolean; children: ReactNode; time: string }) {
  return (
    <div className={cn("flex", me ? "justify-end" : "justify-start")}>
      <div
        className={cn(
          "max-w-[82%] rounded-xl px-3 py-2 text-[12.5px] leading-snug text-ink-800 shadow-card",
          me ? "rounded-tr-none bg-[#d9fdd3]" : "rounded-tl-none bg-white",
        )}
      >
        {children}
        <span className="mt-1 flex items-center justify-end gap-1 text-[9.5px] text-ink-400">
          {time}
          {me && <CheckCheck className="size-3 text-[#53bdeb]" />}
        </span>
      </div>
    </div>
  );
}

function ChatMockup() {
  return (
    <div className="mx-auto max-w-[400px] overflow-hidden rounded-[28px] border-2 border-ink-950 bg-[#efeae2] shadow-[6px_6px_0_#32d583]">
      <div className="flex items-center gap-2.5 bg-[#075e54] px-4 py-3">
        <span className="grid size-8 place-items-center rounded-full border-2 border-ink-950 bg-signal-400 text-[13px] font-black text-ink-950">M</span>
        <div className="leading-tight">
          <p className="text-[13px] font-semibold text-white">MATRIX</p>
          <p className="text-[10.5px] text-white/70">your job agent · online</p>
        </div>
      </div>
      <div className="space-y-2.5 p-4">
        <Bubble time="9:02">
          🟢 <b>New match, 91%</b>
          <br />
          Backend Engineer at Northwind Labs. Posted on their careers page 2h ago, so you're early.
        </Bubble>
        <Bubble me time="9:04">
          apply for me
        </Bubble>
        <Bubble time="9:06">
          Done ✓ Filled the form on careers.northwind.dev with your tailored resume. You approved it before submit.
        </Bubble>
        <div className="py-1 text-center">
          <span className="rounded-md bg-white/80 px-2 py-0.5 text-[10px] font-medium text-ink-500 shadow-card">Thursday</span>
        </div>
        <Bubble time="11:18">
          📬 Northwind replied. They'd like an intro call this week 👀
        </Bubble>
      </div>
      <p className="bg-white/60 px-4 py-2 text-center font-mono text-[10px] text-ink-400">Illustrative example</p>
    </div>
  );
}
