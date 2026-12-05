import { Check } from "lucide-react";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { ButtonLink } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { cn } from "@/lib/cn";

const PLANS = [
  {
    name: "Early Access",
    price: "Free",
    note: "while MATRIX is in preview",
    features: ["Vadodara company directory", "Job discovery & match scores", "Application tracker", "Resume & profile"],
    cta: { label: "Get started", to: "/login?mode=signup" },
    highlight: true,
  },
  {
    name: "Pro",
    price: "Coming later",
    note: "pricing to be announced",
    features: ["Everything in Early Access", "AI-tailored resumes & cover letters", "Approval-gated application agent", "Recruiter outreach drafts"],
    cta: { label: "Explore the roadmap", to: "/assistant" },
    highlight: false,
  },
];

export function Pricing() {
  return (
    <section id="pricing" className="scroll-mt-20 border-t border-ink-200/70 bg-white py-20 sm:py-24">
      <div className="mx-auto max-w-5xl px-5 sm:px-8">
        <SectionHeading
          align="center"
          eyebrow="Pricing"
          title="Simple while we're early."
          description="Pricing is a placeholder during Phase 1. Early-access candidates keep free access to the core discovery experience."
        />
        <div className="mt-12 grid grid-cols-1 gap-4 md:grid-cols-2">
          {PLANS.map((p) => (
            <div
              key={p.name}
              className={cn(
                "flex flex-col rounded-xl border p-7",
                p.highlight ? "border-ink-950 bg-ink-950 text-white shadow-float" : "border-ink-200 bg-white shadow-card",
              )}
            >
              <div className="flex items-center justify-between">
                <h3 className="text-[15px] font-semibold">{p.name}</h3>
                {p.highlight ? <Badge tone="signal">Available now</Badge> : <Badge tone="outline">Placeholder</Badge>}
              </div>
              <p className="mt-6 text-4xl font-semibold tracking-[-0.03em]">{p.price}</p>
              <p className={cn("mt-1 text-[13px]", p.highlight ? "text-ink-300" : "text-ink-500")}>{p.note}</p>
              <ul className="mt-7 space-y-2.5">
                {p.features.map((f) => (
                  <li key={f} className={cn("flex items-center gap-2.5 text-[14px]", p.highlight ? "text-ink-100" : "text-ink-700")}>
                    <Check className={cn("size-4", p.highlight ? "text-signal-400" : "text-signal-600")} />
                    {f}
                  </li>
                ))}
              </ul>
              <ButtonLink to={p.cta.to} variant={p.highlight ? "signal" : "secondary"} className="mt-8">
                {p.cta.label}
              </ButtonLink>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
