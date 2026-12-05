import { BadgeCheck, Check, Clock3, FileText, Lock, Minus, ShieldCheck, Sparkles } from "lucide-react";
import { SectionHeading, Accent } from "@/components/ui/SectionHeading";
import { cn } from "@/lib/cn";

const COMPARE = [
  ["Where jobs come from", "Reposts & aggregators", "Official company career pages"],
  ["Freshness", "Often days or weeks late", "First-seen and last-checked timestamps"],
  ["Relevance", "Keyword search", "Transparent match score per role"],
  ["Applying", "Manual, form by form", "Prepared workspace, approval-gated"],
];

export function WhyMatrix() {
  return (
    <section id="why-matrix" className="relative scroll-mt-20 overflow-hidden bg-ink-950 py-20 text-white sm:py-24">
      <div className="pointer-events-none absolute inset-0 bg-grid-dark mask-fade-y" />
      <div className="pointer-events-none absolute -top-40 right-0 h-[480px] w-[640px] rounded-full bg-[radial-gradient(closest-side,rgb(50_213_131/0.12),transparent)]" />
      <div className="relative mx-auto max-w-7xl px-5 sm:px-8">
        <SectionHeading
          dark
          eyebrow="Why MATRIX"
          title={
            <>
              Not another job portal. <Accent>A discovery engine.</Accent>
            </>
          }
          description="MATRIX is company-centric: we start from the employers in your city and watch their official channels, so you see real openings sooner and spend less time searching."
        />

        <div className="mt-14 grid grid-cols-1 gap-4 lg:grid-cols-6">
          <Bento className="lg:col-span-3" icon={<BadgeCheck className="size-4" />} title="Official company career sources" body="Every company in the directory links to its official website and career page, with the source we used to verify it. Unverified pages are labelled — never invented.">
            <div className="space-y-1.5">
              {[
                ["ltts.com/careers", true],
                ["rishabhsoft.com/careers", true],
                ["civica.com/…/careers", true],
                ["arthtechnology.com", false],
              ].map(([url, ok]) => (
                <div key={String(url)} className="flex items-center gap-2 rounded-md border border-white/10 bg-white/[0.03] px-3 py-2 font-mono text-[11.5px]">
                  <span className="text-ink-300">{String(url)}</span>
                  <span className={cn("ml-auto inline-flex items-center gap-1 text-[10.5px]", ok ? "text-signal-300" : "text-amber-300")}>
                    {ok ? <Check className="size-3" /> : <Minus className="size-3" />}
                    {ok ? "verified" : "not verified"}
                  </span>
                </div>
              ))}
            </div>
          </Bento>

          <Bento className="lg:col-span-3" icon={<Clock3 className="size-4" />} title="Fresh job discovery" body="Each listing carries posted, first-discovered and last-checked timestamps — so you know exactly how fresh an opening is.">
            <div className="relative space-y-3 border-l border-white/15 pl-4">
              {[
                ["Published on career page", "09:12"],
                ["First discovered by MATRIX", "09:40"],
                ["Matched to your profile", "09:41"],
              ].map(([t, time], i) => (
                <div key={t} className="relative flex items-center justify-between text-[12.5px]">
                  <span className={cn("absolute -left-[21px] size-2.5 rounded-full border-2 border-ink-950", i === 2 ? "bg-signal-400" : "bg-ink-500")} />
                  <span className="text-ink-200">{t}</span>
                  <span className="font-mono text-[11px] text-ink-400">{time}</span>
                </div>
              ))}
            </div>
          </Bento>

          <Bento className="lg:col-span-2" icon={<Sparkles className="size-4" />} title="Personalized recommendations" body="Scores weigh skills, experience, location and role — and show exactly which skills matched.">
            <div className="flex flex-wrap gap-1.5">
              {["React", "TypeScript", "Node.js"].map((s) => (
                <span key={s} className="rounded bg-signal-400/15 px-2 py-0.5 text-[11.5px] text-signal-300">{s}</span>
              ))}
              {["Kafka"].map((s) => (
                <span key={s} className="rounded bg-white/5 px-2 py-0.5 text-[11.5px] text-ink-400 line-through decoration-ink-500">{s}</span>
              ))}
            </div>
          </Bento>

          <Bento className="lg:col-span-2" icon={<FileText className="size-4" />} title="Application assistance" body="Application workspaces today; tailored resumes, cover letters and answers next — never inventing experience.">
            <div className="flex items-center gap-2 text-[12px] text-ink-300">
              <span className="rounded border border-white/10 px-2 py-1">Resume v3</span>
              <span className="text-ink-500">→</span>
              <span className="rounded border border-signal-400/30 bg-signal-400/10 px-2 py-1 text-signal-300">Tailored</span>
            </div>
          </Bento>

          <Bento className="lg:col-span-2" icon={<Lock className="size-4" />} title="You stay in control" body="Nothing is submitted or sent on your behalf without explicit approval. No promises of guaranteed outcomes.">
            <div className="inline-flex items-center gap-2 rounded-md border border-amber-400/30 bg-amber-400/10 px-2.5 py-1 text-[12px] text-amber-200">
              <ShieldCheck className="size-3.5" /> Approval required
            </div>
          </Bento>
        </div>

        {/* comparison */}
        <div className="mt-4 overflow-hidden rounded-xl border border-white/10">
          <div className="grid grid-cols-[1.1fr_1fr_1.2fr] bg-white/[0.04] px-5 py-3 font-mono text-[10.5px] tracking-[0.14em] text-ink-400 uppercase">
            <span />
            <span>Typical job portal</span>
            <span className="text-signal-300">MATRIX</span>
          </div>
          {COMPARE.map(([k, a, b]) => (
            <div key={k} className="grid grid-cols-[1.1fr_1fr_1.2fr] gap-3 border-t border-white/10 px-5 py-3.5 text-[13px]">
              <span className="font-medium text-white">{k}</span>
              <span className="text-ink-400">{a}</span>
              <span className="text-ink-100">{b}</span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function Bento({
  icon,
  title,
  body,
  children,
  className,
}: {
  icon: React.ReactNode;
  title: string;
  body: string;
  children?: React.ReactNode;
  className?: string;
}) {
  return (
    <article className={cn("flex flex-col justify-between gap-6 rounded-xl border border-white/10 bg-white/[0.03] p-6 transition hover:border-white/20 hover:bg-white/[0.05]", className)}>
      <div>
        <span className="grid size-8 place-items-center rounded-lg border border-white/10 bg-white/5 text-signal-400">{icon}</span>
        <h3 className="mt-4 text-[17px] font-semibold tracking-tight">{title}</h3>
        <p className="mt-2 max-w-md text-[13.5px] leading-relaxed text-ink-300">{body}</p>
      </div>
      {children}
    </article>
  );
}
