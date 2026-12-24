import { Fragment, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { ArrowRight, ArrowUp, Info, Lock, RotateCcw, ShieldCheck, Sparkles, Square } from "lucide-react";
import { AGENTS } from "@/data/agents";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { useAsync } from "@/hooks/useAsync";
import { useCatalog } from "@/hooks/useCatalog";
import { api, ApiError, type AssistantAction, type AssistantJob, type ChatTurn } from "@/services/api";
import { ChatHistory } from "@/components/assistant/ChatHistory";
import { useAppState } from "@/store/AppState";
import { PageHeader } from "@/components/layout/AppLayout";
import { useStartAgent } from "@/components/jobs/useStartAgent";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { CompanyLogo } from "@/components/ui/CompanyLogo";
import { MatchRing } from "@/components/ui/MatchRing";
import { Notice } from "@/components/ui/Feedback";
import { Eyeball, Sparkle } from "@/components/landing/doodles";
import { cn } from "@/lib/cn";

interface Message extends ChatTurn {
  /** Jobs the reply may show as cards (assistant messages). */
  jobs?: AssistantJob[];
  /** The reply failed; the text says why. */
  failed?: boolean;
  /** Next-step links under the reply (worked out from the candidate's data). */
  actions?: AssistantAction[];
}

/** Same colours as the landing page's agent keys. */
const KEY_STYLE: Record<string, { face: string; edge: string }> = {
  discovery: { face: "#32d583", edge: "#027a48" },
  matching: { face: "#f2cf3c", edge: "#a88a0f" },
  resume: { face: "#ff7a5c", edge: "#b8321e" },
  application: { face: "#84caff", edge: "#1570ef" },
  outreach: { face: "#f6f7f8", edge: "#858c99" },
};

const MAX_CHARS = 2000;

export default function Assistant() {
  useDocumentTitle("AI Assistant");
  const location = useLocation();
  const navigate = useNavigate();
  const { candidate, settings, saveSettings, notify } = useAppState();
  const status = useAsync(api.assistantStatus, []);
  const storeKey = `matrix.assistant.${candidate.id}`;
  const [messages, setMessages] = useState<Message[]>(() => {
    try {
      return JSON.parse(sessionStorage.getItem(storeKey) ?? "[]");
    } catch {
      return [];
    }
  });
  const [chatId, setChatId] = useState<string | undefined>(() => sessionStorage.getItem(`${storeKey}.chat`) ?? undefined);
  const [historyTick, setHistoryTick] = useState(0);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [enabling, setEnabling] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  // Kept for this browser tab only: the server stores no conversations.
  useEffect(() => {
    if (candidate.id) sessionStorage.setItem(storeKey, JSON.stringify(messages.slice(-40)));
  }, [messages, storeKey, candidate.id]);
  useEffect(() => {
    if (chatId) sessionStorage.setItem(`${storeKey}.chat`, chatId);
    else sessionStorage.removeItem(`${storeKey}.chat`);
  }, [chatId, storeKey]);
  // (braces: newer browsers return a Promise from scrollIntoView, which React would take for a cleanup)
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  }, [messages]);
  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => {
    const state = location.state as { resumeQuestion?: unknown } | null;
    if (typeof state?.resumeQuestion !== "string" || !state.resumeQuestion.trim()) return;
    setDraft(state.resumeQuestion.trim().slice(0, MAX_CHARS));
    navigate(`${location.pathname}${location.search}${location.hash}`, { replace: true, state: null });
    requestAnimationFrame(() => input.current?.focus());
  }, [location, navigate]);

  const s = status.data;
  const ready = !!s?.available && !!s.consent && !s.switchedOff;
  const topSkill = candidate.skills[0];
  const suggestions = [
    "Show my best-matching roles",
    "What's new this week?",
    topSkill ? `Which companies are hiring for ${topSkill}?` : "Which companies are hiring right now?",
    "How can I improve my profile?",
    "Where are my applications?",
  ];

  const send = async (text: string, base: Message[] = messages) => {
    const content = text.trim();
    if (!content || busy || !ready) return;
    const question: Message = { role: "user", content };
    const history: ChatTurn[] = [...base.filter((m) => !m.failed), question].map(({ role, content }) => ({ role, content }));
    setMessages([...base, question, { role: "assistant", content: "" }]);
    setDraft("");
    setBusy(true);
    const ctl = new AbortController();
    abort.current = ctl;
    const patchLast = (fn: (m: Message) => Message) => setMessages((list) => list.map((m, i) => (i === list.length - 1 ? fn(m) : m)));
    try {
      await api.assistantChat(
        history,
        {
          onJobs: (jobs) => patchLast((m) => ({ ...m, jobs })),
          onText: (delta) => patchLast((m) => ({ ...m, content: m.content + delta })),
          onActions: (actions) => patchLast((m) => ({ ...m, actions })),
          onChat: (id) => setChatId(id),
        },
        ctl.signal,
        chatId,
      );
      setHistoryTick((t) => t + 1);
    } catch (e) {
      if (ctl.signal.aborted) {
        patchLast((m) => (m.content ? m : { ...m, content: "Stopped.", failed: true }));
      } else {
        const message = e instanceof ApiError ? e.message : "Something went wrong. Try again.";
        patchLast((m) => ({ ...m, content: message, failed: true }));
      }
    } finally {
      setBusy(false);
      abort.current = null;
      status.reload();
      input.current?.focus();
    }
  };

  const retry = () => {
    const lastUser = [...messages].reverse().find((m) => m.role === "user");
    if (!lastUser) return;
    // drop the failed reply and the question, then ask again
    void send(lastUser.content, messages.slice(0, messages.lastIndexOf(lastUser)));
  };

  const enable = async () => {
    setEnabling(true);
    try {
      await saveSettings({ aiDrafts: true });
      status.reload();
    } catch (e) {
      notify({ tone: "warning", title: "Could not turn on AI help", description: e instanceof ApiError ? e.message : undefined });
    } finally {
      setEnabling(false);
    }
  };

  return (
    <>
      <PageHeader
        title={
          <>
            Ask <span className="text-signal-600 italic">MATRIX.</span>
          </>
        }
        description="Your job-search assistant. It reads your profile, your applications and today's openings, recommends roles that fit, and hands them to the Application Agent when you say so."
        actions={
          messages.length > 0 && (
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<RotateCcw className="size-3.5" />}
              onClick={() => {
                setMessages([]);
                setChatId(undefined);
              }}
              disabled={busy}
            >
              New chat
            </Button>
          )
        }
      />

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1fr_340px]">
        {/* the conversation: a sticker card, like the landing's how-it-works cards */}
        <section className="relative flex min-h-[560px] flex-col overflow-hidden rounded-2xl border-2 border-ink-950 bg-white shadow-[6px_6px_0_rgb(10_13_18)]">
          <div className="pointer-events-none absolute inset-0 bg-dots opacity-35" />
          <div className="relative flex items-center gap-3 border-b-2 border-ink-950 bg-sun-200/60 px-5 py-3">
            <span className="grid size-9 place-items-center rounded-full border-2 border-ink-950 bg-sun-300 shadow-[2px_2px_0_rgb(10_13_18)]">
              <Eyeball size={24} blinkDelay={2} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[14px] font-semibold text-ink-950">MATRIX assistant</p>
              <p className="flex items-center gap-1.5 text-[12px] text-ink-600">
                <span className={cn("size-1.5 rounded-full", ready ? "bg-signal-500 animate-pulse-dot" : "bg-ink-300")} />
                {status.loading && !s ? "Connecting…" : ready ? `Online · answers with ${s?.vendor ?? "AI"}` : "Off"}
              </p>
            </div>
            {s && ready && (
              <span className="hidden font-mono text-[11px] text-ink-500 sm:block">
                {s.usedToday}/{s.dailyLimit} today
              </span>
            )}
          </div>

          <div className="relative flex-1 space-y-5 overflow-y-auto px-4 py-6 scrollbar-thin sm:px-6" aria-live="polite">
            {status.error && <Notice icon={<Info className="size-4" />}>Couldn't reach the assistant. Refresh the page to try again.</Notice>}
            {s && !s.available && (
              <Notice icon={<Info className="size-4" />}>
                The assistant isn't set up on this server yet: it needs a text AI key (GROQ_API_KEY). Everything else in MATRIX works
                without it.
              </Notice>
            )}
            {s?.available && s.switchedOff && (
              <Notice icon={<Info className="size-4" />}>
                The MATRIX team has turned AI help off for now. Everything else in MATRIX works, with templates and your own answers.
              </Notice>
            )}
            {s?.available && !s.switchedOff && !s.consent && <ConsentCard vendor={s.vendor ?? "the AI provider"} busy={enabling} onEnable={enable} />}

            {ready && messages.length === 0 && (
              <Welcome name={candidate.fullName.split(" ")[0]} suggestions={suggestions} onPick={(q) => void send(q)} />
            )}

            {messages.map((m, i) =>
              m.role === "user" ? (
                <UserBubble key={i} text={m.content} />
              ) : (
                <Fragment key={i}>
                  <AssistantBubble
                    message={m}
                    streaming={busy && i === messages.length - 1}
                    onRetry={!busy && m.failed && i === messages.length - 1 ? retry : undefined}
                  />
                  {!busy && !m.failed && i === messages.length - 1 && m.actions && m.actions.length > 0 && (
                    <div className="ml-11 flex flex-wrap gap-2">
                      {m.actions.map((a) => (
                        <Link
                          key={a.to + a.label}
                          to={a.to}
                          className="inline-flex items-center gap-1 rounded-full border border-signal-300 bg-signal-50 px-3 py-1 text-[12.5px] font-medium text-signal-800 transition hover:border-signal-500"
                        >
                          {a.label} <ArrowRight className="size-3" />
                        </Link>
                      ))}
                    </div>
                  )}
                </Fragment>
              ),
            )}
            <div ref={bottom} />
          </div>

          {ready && messages.length > 0 && !busy && (
            <div className="relative flex gap-2 overflow-x-auto px-4 pb-2 scrollbar-thin sm:px-6">
              {suggestions.slice(0, 4).map((q) => (
                <button
                  key={q}
                  onClick={() => void send(q)}
                  className="shrink-0 rounded-full border border-ink-200 bg-white px-3 py-1.5 text-[12.5px] text-ink-600 transition hover:border-ink-950 hover:text-ink-950"
                >
                  {q}
                </button>
              ))}
            </div>
          )}

          <form
            className="relative border-t-2 border-ink-950 bg-white p-3 sm:p-4"
            onSubmit={(e) => {
              e.preventDefault();
              void send(draft);
            }}
          >
            <div className={cn("flex items-end gap-2 rounded-xl border bg-ink-50/60 p-2 transition focus-within:border-ink-950 focus-within:bg-white", ready ? "border-ink-200" : "border-ink-100")}>
              {!ready && <Lock className="mb-2.5 ml-1.5 size-4 text-ink-300" />}
              <textarea
                ref={input}
                rows={1}
                value={draft}
                disabled={!ready}
                maxLength={MAX_CHARS}
                onChange={(e) => {
                  setDraft(e.target.value);
                  e.target.style.height = "auto";
                  e.target.style.height = `${Math.min(e.target.scrollHeight, 160)}px`;
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void send(draft);
                  }
                }}
                placeholder={ready ? "Ask about jobs, your profile or your applications…" : "Turn on AI help to chat"}
                aria-label="Message the assistant"
                className="max-h-40 min-h-[40px] flex-1 resize-none bg-transparent px-2 py-2 text-[14.5px] text-ink-900 outline-none placeholder:text-ink-400 disabled:cursor-not-allowed"
              />
              {busy ? (
                <button
                  type="button"
                  onClick={() => abort.current?.abort()}
                  className="grid size-10 shrink-0 place-items-center rounded-xl bg-ink-950 text-white transition hover:bg-ink-800"
                  aria-label="Stop the answer"
                >
                  <Square className="size-3.5 fill-current" />
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={!ready || !draft.trim()}
                  className="grid size-10 shrink-0 place-items-center rounded-xl bg-signal-500 text-ink-950 shadow-[inset_0_1px_0_rgb(255_255_255/0.4)] transition hover:-translate-y-px hover:bg-signal-400 disabled:pointer-events-none disabled:bg-ink-200 disabled:text-ink-400"
                  aria-label="Send"
                >
                  <ArrowUp className="size-4" />
                </button>
              )}
            </div>
            <p className="mt-2 flex items-center justify-between gap-3 px-1 text-[11.5px] text-ink-400">
              <span>Enter to send · Shift + Enter for a new line</span>
              {draft.length > MAX_CHARS - 200 && <span className="tabular-nums">{draft.length}/{MAX_CHARS}</span>}
            </p>
          </form>
        </section>

        <aside className="space-y-6">
          <ChatHistory
            refresh={historyTick}
            activeId={chatId}
            disabled={busy}
            onOpen={(id, turns) => {
              setChatId(id);
              setMessages(turns);
            }}
            onDeleted={(id) => {
              if (!id || id === chatId) setChatId(undefined);
            }}
          />
          <Card className="p-5">
            <p className="font-mono text-[10.5px] font-semibold tracking-[0.36em] text-coral-500 uppercase">Behind the chat</p>
            <h2 className="mt-2 font-serif text-[1.7rem] leading-tight text-ink-950">Five agents.</h2>
            <ul className="mt-4 space-y-3">
              {AGENTS.map((a) => {
                const k = KEY_STYLE[a.id] ?? KEY_STYLE.outreach;
                return (
                  <li key={a.id} className="flex items-start gap-3">
                    <span
                      className="keycap grid size-9 shrink-0 place-items-center rounded-lg font-display text-[15px] font-extrabold text-ink-950"
                      style={{ background: k.face, ["--edge" as string]: k.edge } as CSSProperties}
                    >
                      {a.key}
                    </span>
                    <div className="min-w-0 pt-0.5">
                      <p className="text-[13.5px] font-semibold text-ink-900">{a.name}</p>
                      <p className="text-[12.5px] leading-snug text-ink-500">{a.tagline}</p>
                    </div>
                  </li>
                );
              })}
            </ul>
          </Card>

          <Card className="p-5">
            <p className="flex items-center gap-2 text-[14px] font-semibold text-ink-950">
              <ShieldCheck className="size-4 text-signal-600" /> What it can and can't do
            </p>
            <ul className="mt-3 space-y-2 text-[13px] leading-relaxed text-ink-600">
              <li>Answers from your profile, your applications and MATRIX's open jobs. It never makes up jobs.</li>
              <li>AI help does not submit applications. <strong className="font-semibold text-ink-800">Apply with MATRIX</strong> prepares one application and waits for your approval before it is sent.</li>
              <li>
                Your phone number and email aren't sent to the AI.{" "}
                {settings.keepChatHistory
                  ? "Chats are saved for 90 days because you turned on chat history; delete them any time."
                  : "Chats aren't saved: closing this tab clears them."}
              </li>
              <li>The links under an answer only open the page; nothing happens until you act there.</li>
            </ul>
          </Card>
        </aside>
      </div>
    </>
  );
}

/* ------------------------------------------------------------- pieces */

function Welcome({ name, suggestions, onPick }: { name?: string; suggestions: string[]; onPick: (q: string) => void }) {
  return (
    <div className="relative mx-auto max-w-xl py-6 text-center">
      <Sparkle size={16} className="absolute top-2 left-6 hidden sm:block" />
      <Sparkle size={12} color="#f0563f" className="absolute top-16 right-4 hidden sm:block" style={{ animationDelay: "0.7s" }} />
      <div className="mx-auto flex w-fit -space-x-2 animate-float" style={{ ["--rot" as string]: "-6deg" }} aria-hidden>
        <Eyeball size={58} veins blinkDelay={1} />
        <Eyeball size={50} iris="#53b1fd" blinkDelay={1.15} className="mt-3" />
      </div>
      <p className="mt-6 font-serif text-[2.1rem] leading-[1.05] tracking-[-0.02em] text-ink-950 sm:text-[2.5rem]">
        Hi {name || "there"}, what are we <span className="text-signal-600 italic">hunting</span> for?
      </p>
      <p className="mt-3 text-[14.5px] text-ink-500">Ask in your own words, or start with one of these.</p>
      <div className="mt-6 flex flex-wrap justify-center gap-2">
        {suggestions.map((q) => (
          <button
            key={q}
            onClick={() => onPick(q)}
            className="group inline-flex items-center gap-1.5 rounded-xl border-2 border-ink-950 bg-white px-3.5 py-2 text-[13px] font-medium text-ink-800 shadow-[3px_3px_0_rgb(10_13_18)] transition hover:-translate-y-0.5 hover:shadow-[4px_5px_0_rgb(10_13_18)]"
          >
            <Sparkles className="size-3.5 text-signal-600" />
            {q}
          </button>
        ))}
      </div>
    </div>
  );
}

function ConsentCard({ vendor, busy, onEnable }: { vendor: string; busy: boolean; onEnable: () => void }) {
  return (
    <div className="mx-auto max-w-lg rounded-2xl border-2 border-ink-950 bg-sun-200/70 p-6 shadow-[4px_4px_0_rgb(10_13_18)]">
      <p className="font-mono text-[10.5px] font-semibold tracking-[0.36em] text-coral-600 uppercase">One switch first</p>
      <p className="mt-2 font-serif text-[1.9rem] leading-tight text-ink-950">Turn on AI help.</p>
      <p className="mt-2 text-[14px] leading-relaxed text-ink-700">
        To answer, the assistant sends {vendor} your message, your profile facts (name, role, experience, locations and skills),
        your applications and the matching jobs. Your phone number, email and resume file are never sent. You can turn it off
        any time in <Link to="/settings" className="font-medium underline underline-offset-2">Settings</Link>.
      </p>
      <Button className="mt-5" onClick={onEnable} disabled={busy} rightIcon={<ArrowRight className="size-4" />}>
        {busy ? "Turning on…" : "Turn on AI help"}
      </Button>
    </div>
  );
}

function UserBubble({ text }: { text: string }) {
  return (
    <div className="flex justify-end">
      <p className="max-w-[85%] rounded-2xl rounded-br-md bg-ink-950 px-4 py-2.5 text-[14.5px] leading-relaxed whitespace-pre-wrap text-white shadow-[0_8px_18px_-10px_rgb(10_13_18/0.6)]">
        {text}
      </p>
    </div>
  );
}

function AssistantBubble({ message, streaming, onRetry }: { message: Message; streaming: boolean; onRetry?: () => void }) {
  const waiting = streaming && !message.content;
  return (
    <div className="flex gap-3">
      <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-full border-2 border-ink-950 bg-sun-300" aria-hidden>
        <Eyeball size={20} blinkDelay={3} />
      </span>
      <div className="min-w-0 max-w-[92%] flex-1">
        {waiting ? (
          <div className="inline-flex items-center gap-2 rounded-2xl rounded-tl-md border border-ink-200 bg-white px-4 py-3 text-[13.5px] text-ink-500 shadow-card">
            <span className="flex gap-1">
              {[0, 1, 2].map((d) => (
                <span key={d} className="size-1.5 animate-bounce rounded-full bg-ink-400" style={{ animationDelay: `${d * 120}ms` }} />
              ))}
            </span>
            {message.jobs ? `Reading ${message.jobs.length} openings and your profile…` : "Thinking…"}
          </div>
        ) : message.failed ? (
          <div className="inline-flex flex-wrap items-center gap-3 rounded-2xl rounded-tl-md border border-amber-200 bg-amber-50 px-4 py-3 text-[13.5px] text-amber-900">
            {message.content}
            {onRetry && (
              <button onClick={onRetry} className="inline-flex items-center gap-1 font-medium underline underline-offset-2">
                <RotateCcw className="size-3.5" /> Try again
              </button>
            )}
          </div>
        ) : (
          <div className="rounded-2xl rounded-tl-md border border-ink-200 bg-white px-4 py-3 shadow-card">
            <RichText text={message.content} jobs={message.jobs ?? []} streaming={streaming} />
          </div>
        )}
      </div>
    </div>
  );
}

/* --------------------------------------------------- the reply's text */

const PAGES = new Set(["/profile", "/settings", "/jobs", "/applications", "/companies", "/dashboard", "/assistant"]);
const JOB_TAG = /\[\[job:([^\]\s]+)\]\]/g;

/**
 * The AI's light markdown: paragraphs, "- " and "1." lists, **bold**, links
 * to MATRIX pages, and [[job:id]] tags shown as job cards. Tags for jobs the
 * server didn't send are dropped, so the AI can't show a job that isn't real.
 */
function RichText({ text, jobs, streaming }: { text: string; jobs: AssistantJob[]; streaming: boolean }) {
  const byId = useMemo(() => new Map(jobs.map((j) => [j.id, j])), [jobs]);
  // hide a tag that is still arriving
  const shown = streaming ? text.replace(/\[\[[^\]]*\]?$/, "") : text;
  const blocks: ReactNode[] = [];
  let list: { ordered: boolean; items: ReactNode[] } | null = null;
  let para: string[] = [];
  const seen = new Set<string>();
  const flushPara = () => {
    if (para.length) blocks.push(<p key={`p${blocks.length}`}>{inline(para.join(" "))}</p>);
    para = [];
  };
  const flushList = () => {
    if (list) {
      const Tag = list.ordered ? "ol" : "ul";
      blocks.push(
        <Tag key={`l${blocks.length}`} className={cn("space-y-1 pl-5", list.ordered ? "list-decimal" : "list-disc marker:text-signal-600")}>
          {list.items.map((it, i) => (
            <li key={i}>{it}</li>
          ))}
        </Tag>,
      );
    }
    list = null;
  };
  const cards = (ids: string[], note?: string) => {
    const fresh = ids.filter((id) => byId.has(id) && !seen.has(id));
    fresh.forEach((id) => seen.add(id));
    if (fresh.length) {
      flushPara();
      flushList();
      blocks.push(
        <div key={`j${blocks.length}`} className="space-y-2">
          {fresh.map((id, i) => (
            <JobChip key={id} job={byId.get(id)!} note={i === fresh.length - 1 ? note : undefined} />
          ))}
        </div>,
      );
    }
  };

  for (const raw of shown.split("\n")) {
    const ids = [...raw.matchAll(JOB_TAG)].map((m) => m[1]);
    const line = raw.replace(JOB_TAG, "").replace(/\s+([.,;:])/g, "$1").trim();
    // "[[job:x]] – why it fits": the card, with the reason under it
    if (ids.length && /^\s*(?:[-*•]|\d+[.)])?\s*\[\[job:/.test(raw)) {
      const note = line.replace(/^(?:[-*•]|\d+[.)])\s*/, "").replace(/^[–—:-]+\s*/, "").trim();
      cards(ids, note || undefined);
      continue;
    }
    const bullet = line.match(/^(?:[-*•]|(\d+)[.)])\s+(.*)$/);
    if (!line || /^[-*•–—]+$/.test(line)) {
      flushPara();
      flushList();
    } else if (bullet) {
      flushPara();
      const ordered = !!bullet[1];
      if (!list || list.ordered !== ordered) {
        flushList();
        list = { ordered, items: [] };
      }
      list.items.push(inline(bullet[2]));
    } else {
      flushList();
      para.push(line);
    }
    if (ids.length) cards(ids);
  }
  flushPara();
  flushList();
  return <div className="space-y-3 text-[14.5px] leading-relaxed text-ink-800">{blocks}</div>;
}

/** **bold** and [text](/page) links; anything else stays plain text. */
function inline(text: string): ReactNode {
  const parts = text.split(/(\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\))/g);
  return parts.map((p, i) => {
    const bold = p.match(/^\*\*([^*]+)\*\*$/);
    if (bold) return <strong key={i} className="font-semibold text-ink-950">{bold[1]}</strong>;
    const link = p.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
    if (link) {
      const path = link[2].split(/[?#]/)[0];
      return PAGES.has(path) || /^\/(jobs|companies)\/[\w-]+$/.test(path) ? (
        <Link key={i} to={link[2]} className="font-medium text-signal-700 underline underline-offset-2 hover:text-signal-800">
          {link[1]}
        </Link>
      ) : (
        <Fragment key={i}>{link[1]}</Fragment>
      );
    }
    return <Fragment key={i}>{p}</Fragment>;
  });
}

function JobChip({ job, note }: { job: AssistantJob; note?: string }) {
  const { catalog } = useCatalog();
  const { start, starting } = useStartAgent();
  const company = catalog?.companyMap.get(job.companyId);
  const fallback = { name: job.company, initials: job.company.slice(0, 2).toUpperCase(), tint: "#3a4150" };
  return (
    <div className="rounded-xl border border-ink-200 bg-ink-50/50 p-3 transition hover:border-ink-950 hover:bg-white">
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <CompanyLogo company={company ?? fallback} size="sm" />
        <div className="min-w-0 flex-1">
          <Link to={`/jobs/${job.id}`} className="block truncate text-[14px] font-semibold text-ink-950 hover:underline">
            {job.title}
          </Link>
          <p className="truncate text-[12.5px] text-ink-500">
            {job.company} · {job.location} · {job.workMode}
            {job.demo && <Badge tone="amber" className="ml-1.5 align-middle">Demo</Badge>}
          </p>
        </div>
        <MatchRing score={job.score} size={38} />
      </div>
      <div className="flex gap-2 sm:shrink-0">
        <Link
          to={`/jobs/${job.id}`}
          className="inline-flex h-8 items-center rounded-lg border border-ink-200 bg-white px-3 text-[13px] font-medium text-ink-800 transition hover:border-ink-300"
        >
          Details
        </Link>
        <Button size="sm" variant="signal" disabled={starting} onClick={() => void start(job.id)}>
          {starting ? "Starting…" : "Apply with MATRIX"}
        </Button>
      </div>
    </div>
    {note && (
      <p className="mt-2.5 flex gap-1.5 border-t border-dashed border-ink-200 pt-2.5 text-[13px] leading-snug text-ink-600">
        <Sparkles className="mt-0.5 size-3.5 shrink-0 text-signal-600" />
        <span>{inline(note)}</span>
      </p>
    )}
    </div>
  );
}
