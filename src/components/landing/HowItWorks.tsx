import { Bell, Check, MessageCircle, MousePointerClick, Radar } from "lucide-react";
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
    title: "We find roles that fit you",
    body: "MATRIX watches official company career pages and scores every new opening against your resume, with matched and missing skills shown openly.",
    visual: <DiscoverVisual />,
  },
  {
    n: "02",
    icon: MessageCircle,
    title: "Get pinged on Telegram",
    body: "When a strong match goes live, you get a Telegram message with the role, the match score and how fresh it is. No app to open and no inbox to dig through.",
    visual: <TelegramVisual />,
  },
  {
    n: "03",
    icon: MousePointerClick,
    title: "One tap. Watch the agent work.",
    body: "Tap Auto apply and watch the MATRIX agent live: it checks your details, asks for anything missing and writes your email or form answers. You approve and send emails yourself; company forms can be filled for you, and are submitted only after you check a screenshot of the filled form.",
    visual: <FormFillVisual />,
  },
  {
    n: "04",
    icon: Bell,
    title: "Track it all in one place",
    body: "Every application lands in your timeline. Mark it as applied, interview or offer as things move, and see the full history for each role.",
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
              A Telegram ping, one tap, <Accent>application ready.</Accent>
            </>
          }
          description="No job boards to trawl. MATRIX finds the opening at the source, messages you on Telegram, and prepares your application once you say yes, so you can apply on the company's own site in minutes."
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

function TelegramVisual() {
  return (
    <div className="w-full max-w-[225px] overflow-hidden rounded-xl border-2 border-ink-950 bg-[#dfe8ef] shadow-[3px_3px_0_rgb(10_13_18)]">
      <div className="flex items-center gap-1.5 bg-[#517da2] px-2.5 py-1.5">
        <span className="grid size-4 place-items-center rounded-full bg-signal-400 text-[8px] font-black text-ink-950">M</span>
        <span className="text-[9.5px] font-semibold text-white">MATRIX</span>
        <span className="text-[8px] text-white/70">bot</span>
        <span className="ml-auto size-1.5 rounded-full bg-signal-300 animate-pulse-dot" />
      </div>
      <div className="p-2">
        <div className="rounded-lg rounded-tl-none bg-white px-2 py-1.5 text-[9px] leading-snug text-ink-800 shadow-card">
          <b>New match · 91%</b>
          <br />
          Backend Engineer, posted 2h ago on the company's careers page
          <span className="mt-0.5 block text-right text-[7.5px] text-ink-400">9:41</span>
        </div>
        <div className="mt-1 grid grid-cols-2 gap-1">
          <span className="rounded-md bg-[#517da2]/75 py-1 text-center text-[9px] font-semibold text-white ring-2 ring-signal-400 transition group-hover:bg-[#517da2]">
            ✅ Apply
          </span>
          <span className="rounded-md bg-[#517da2]/75 py-1 text-center text-[9px] font-semibold text-white">Skip</span>
        </div>
      </div>
    </div>
  );
}

function FormFillVisual() {
  const fields = [
    ["Full name", "88%"],
    ["Email", "70%"],
    ["Resume", "55%"],
  ];
  return (
    <div className="relative w-full max-w-[220px] overflow-hidden rounded-lg border-2 border-ink-950 bg-white shadow-[3px_3px_0_rgb(10_13_18)]">
      <div className="flex items-center gap-1 border-b border-ink-200 bg-ink-50 px-2 py-1">
        <span className="size-1.5 rounded-full bg-coral-400" />
        <span className="size-1.5 rounded-full bg-sun-400" />
        <span className="size-1.5 rounded-full bg-signal-400" />
        <span className="ml-1.5 truncate rounded bg-white px-1.5 font-mono text-[8px] text-ink-500">careers.company.com/apply</span>
      </div>
      <div className="space-y-1.5 p-2.5">
        {fields.map(([label, w]) => (
          <div key={label} className="flex items-center gap-1.5">
            <span className="w-11 text-[8.5px] text-ink-500">{label}</span>
            <div className="flex h-3.5 flex-1 items-center rounded border border-ink-200 px-1">
              <div className="h-1 rounded-full bg-ink-300" style={{ width: w }} />
            </div>
            <Check className="size-2.5 text-signal-600" strokeWidth={3} />
          </div>
        ))}
        <div className="mt-1 rounded bg-ink-950 py-1 text-center text-[8.5px] font-semibold text-signal-300">Review &amp; submit</div>
      </div>
      <MousePointerClick className="absolute right-3 bottom-2 size-4 fill-white text-ink-950 transition duration-500 group-hover:-translate-x-6 group-hover:-translate-y-1" />
    </div>
  );
}

function TrackVisual() {
  const steps = ["Applied", "Viewed", "Interview"];
  return (
    <div className="w-full max-w-[220px]">
    <div className="flex items-center">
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
      <div className="mt-2.5 ml-auto w-fit rounded-lg rounded-br-none border border-ink-200 bg-signal-50 px-2 py-1 text-[9px] text-ink-800 shadow-card">
        Moved to Interview
      </div>
    </div>
  );
}
