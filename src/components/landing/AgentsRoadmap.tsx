import { useState } from "react";
import { Check, ShieldCheck } from "lucide-react";
import { AGENTS } from "@/data/agents";
import { SectionHeading, Accent } from "@/components/ui/SectionHeading";
import { Badge } from "@/components/ui/Badge";
import { cn } from "@/lib/cn";

export function AgentsRoadmap() {
  const [active, setActive] = useState(AGENTS[0].id);
  const agent = AGENTS.find((a) => a.id === active)!;

  return (
    <section className="py-20 sm:py-24">
      <div className="mx-auto max-w-7xl px-5 sm:px-8">
        <SectionHeading
          eyebrow="On the roadmap"
          title={
            <>
              Five agents. <Accent>One pipeline.</Accent>
            </>
          }
          description="Phase 1 is the foundation: directory, discovery UI, matching and tracking. These agents plug into it next — select one to see what it will do."
        />

        <div className="mt-12 grid overflow-hidden rounded-xl border border-ink-200 bg-white shadow-card lg:grid-cols-[320px_1fr]">
          <div role="tablist" aria-label="Agents" className="flex gap-1 overflow-x-auto border-b border-ink-200 bg-ink-50/60 p-2 lg:flex-col lg:border-r lg:border-b-0">
            {AGENTS.map((a) => (
              <button
                key={a.id}
                role="tab"
                aria-selected={a.id === active}
                onClick={() => setActive(a.id)}
                className={cn(
                  "flex min-w-[220px] items-center gap-3 rounded-lg px-3 py-2.5 text-left transition lg:min-w-0",
                  a.id === active ? "bg-white shadow-card ring-1 ring-ink-200" : "hover:bg-white/70",
                )}
              >
                <span
                  className={cn(
                    "grid size-8 shrink-0 place-items-center rounded-md font-mono text-[13px] font-semibold",
                    a.id === active ? "bg-ink-950 text-signal-400" : "bg-ink-100 text-ink-500",
                  )}
                >
                  {a.key}
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-[13.5px] font-semibold text-ink-900">{a.name}</span>
                  <span className="block truncate text-[12px] text-ink-500">{a.tagline}</span>
                </span>
              </button>
            ))}
          </div>

          <div key={agent.id} role="tabpanel" className="grid gap-8 p-6 sm:p-8 md:grid-cols-[1.1fr_1fr] animate-fade-up">
            <div>
              <div className="flex items-center gap-2">
                <Badge tone="outline">{agent.phase}</Badge>
                <Badge tone="amber">Not in Phase 1</Badge>
              </div>
              <h3 className="mt-4 text-2xl font-semibold tracking-tight text-ink-950">{agent.name}</h3>
              <p className="mt-2 text-[15px] leading-relaxed text-ink-500">{agent.description}</p>
              <ul className="mt-6 space-y-2.5">
                {agent.does.map((d) => (
                  <li key={d} className="flex items-start gap-2.5 text-[14px] text-ink-700">
                    <span className="mt-0.5 grid size-4 place-items-center rounded-full bg-signal-100 text-signal-700">
                      <Check className="size-3" />
                    </span>
                    {d}
                  </li>
                ))}
              </ul>
              <p className="mt-6 inline-flex items-center gap-2 rounded-lg border border-ink-200 bg-ink-50 px-3 py-2 text-[13px] text-ink-700">
                <ShieldCheck className="size-4 text-signal-600" /> {agent.guardrail}
              </p>
            </div>

            {/* pipeline diagram */}
            <div className="relative rounded-xl border border-ink-200 bg-ink-50/60 p-5">
              <div className="absolute inset-0 rounded-xl bg-dots opacity-50" />
              <ol className="relative space-y-2">
                {AGENTS.map((a, i) => (
                  <li key={a.id} className="relative">
                    <div
                      className={cn(
                        "flex items-center gap-3 rounded-lg border px-3 py-2.5 text-[13px] transition",
                        a.id === active ? "border-ink-950 bg-ink-950 text-white shadow-lift" : "border-ink-200 bg-white text-ink-600",
                      )}
                    >
                      <span className={cn("font-mono text-[11px]", a.id === active ? "text-signal-400" : "text-ink-400")}>0{i + 1}</span>
                      <span className="font-medium">{a.name.replace(" Agent", "")}</span>
                      <span className={cn("ml-auto font-mono text-[10px]", a.id === active ? "text-ink-300" : "text-ink-400")}>{a.phase}</span>
                    </div>
                    {i < AGENTS.length - 1 && <div className="mx-auto h-2 w-px bg-ink-300" />}
                  </li>
                ))}
              </ol>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
