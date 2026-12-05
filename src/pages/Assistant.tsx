import { useNavigate } from "react-router";
import { ArrowUpRight, Bot, Lock, SendHorizontal, ShieldCheck, Sparkles } from "lucide-react";
import { AGENTS } from "@/data/agents";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { useAppState } from "@/store/AppState";
import { PageHeader } from "@/components/layout/AppLayout";
import { Card, CardHeader } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Notice } from "@/components/ui/Feedback";

const QUICK = [
  { label: "Show my best-matching roles", to: "/jobs?sort=match" },
  { label: "What's new this week?", to: "/jobs" },
  { label: "Which companies are hiring for React?", to: "/jobs?q=React" },
  { label: "Improve my profile strength", to: "/profile" },
];

export default function Assistant() {
  useDocumentTitle("AI Assistant");
  const navigate = useNavigate();
  const { candidate } = useAppState();

  return (
    <>
      <PageHeader
        title="AI Assistant"
        eyebrow={<Badge tone="amber">Coming in a later phase</Badge>}
        description="A conversational layer over MATRIX's agents — ask about roles, prepare applications and get recruiter-ready drafts, always with your approval."
      />

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1fr_380px]">
        <Card className="relative flex min-h-[460px] flex-col overflow-hidden">
          <div className="pointer-events-none absolute inset-0 bg-dots opacity-40" />
          <div className="relative flex-1 space-y-4 p-6">
            <div className="flex gap-3">
              <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-ink-950 text-signal-400">
                <Bot className="size-4" />
              </span>
              <div className="max-w-lg rounded-xl rounded-tl-sm border border-ink-200 bg-white px-4 py-3 text-[14px] leading-relaxed text-ink-700 shadow-card">
                Hi {candidate.fullName.split(" ")[0] || "there"} — I'm not live yet. In Phase 1 you can use these shortcuts to
                get the same answers from the app directly:
              </div>
            </div>
            <div className="flex flex-wrap gap-2 pl-11">
              {QUICK.map((q) => (
                <button
                  key={q.label}
                  onClick={() => navigate(q.to)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-ink-200 bg-white px-3 py-2 text-[13px] text-ink-700 shadow-card transition hover:border-ink-400 hover:text-ink-950"
                >
                  <Sparkles className="size-3.5 text-signal-600" />
                  {q.label}
                  <ArrowUpRight className="size-3.5 text-ink-400" />
                </button>
              ))}
            </div>
          </div>
          <div className="relative border-t border-ink-100 bg-white p-4">
            <div className="flex items-center gap-2 rounded-xl border border-ink-200 bg-ink-50 px-3 py-2.5">
              <Lock className="size-4 text-ink-400" />
              <input disabled placeholder="Chat is disabled in Phase 1" className="flex-1 bg-transparent text-sm text-ink-500 outline-none placeholder:text-ink-400" aria-label="Chat input (disabled)" />
              <span className="grid size-8 place-items-center rounded-lg bg-ink-200 text-ink-400">
                <SendHorizontal className="size-4" />
              </span>
            </div>
          </div>
        </Card>

        <Card>
          <CardHeader title="Agents on the roadmap" description="Not implemented in Phase 1" />
          <ul className="divide-y divide-ink-100 px-5 pb-2">
            {AGENTS.map((a) => (
              <li key={a.id} className="py-3.5">
                <div className="flex items-center gap-3">
                  <span className="grid size-8 place-items-center rounded-md bg-ink-950 font-mono text-[12px] font-semibold text-signal-400">{a.key}</span>
                  <div className="min-w-0 flex-1">
                    <p className="text-[13.5px] font-semibold text-ink-900">{a.name}</p>
                    <p className="text-[12px] text-ink-500">{a.tagline}</p>
                  </div>
                  <Badge tone="outline">{a.phase}</Badge>
                </div>
                <p className="mt-2 inline-flex items-center gap-1.5 pl-11 text-[12px] text-ink-600">
                  <ShieldCheck className="size-3.5 text-signal-600" /> {a.guardrail}
                </p>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <Notice tone="ink" className="mt-6">
        MATRIX agents will never invent experience, never submit or send anything without explicit approval, and never
        promise guaranteed interviews or offers.
      </Notice>
    </>
  );
}
