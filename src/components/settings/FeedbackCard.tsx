import { useEffect, useState } from "react";
import { useLocation } from "react-router";
import { MessageSquareText } from "lucide-react";
import { Card, CardHeader } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Field, Textarea } from "@/components/ui/Form";
import { api, ApiError, type BetaFeedback, type FeedbackKind } from "@/services/api";
import { formatDate } from "@/lib/date";
import { useAppState } from "@/store/AppState";

const KINDS: { value: FeedbackKind; label: string }[] = [
  { value: "problem", label: "A problem" },
  { value: "question", label: "A question" },
  { value: "idea", label: "An idea" },
  { value: "other", label: "Something else" },
];

const STATUS: Record<BetaFeedback["status"], string> = { new: "Sent", seen: "Read", resolved: "Done" };

/** Beta feedback: the student tells the operator what went wrong, straight from the app. */
export function FeedbackCard() {
  const { notify } = useAppState();
  // the page the student came from (the sidebar link passes it), so the team knows where it happened
  const from = (useLocation().state as { from?: string } | null)?.from;
  const [kind, setKind] = useState<FeedbackKind>("problem");
  const [message, setMessage] = useState("");
  const [sent, setSent] = useState<BetaFeedback[]>([]);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.myFeedback().then(setSent).catch(() => undefined);
  }, []);

  const send = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const saved = await api.sendFeedback({ kind, message, page: from });
      setSent((s) => [saved, ...s]);
      setMessage("");
      notify({ tone: "success", title: "Thanks, your message was sent", description: "The MATRIX team reads every message." });
    } catch (e) {
      setError(e instanceof ApiError ? (e.fields.message ?? e.fields.kind ?? e.message) : "Couldn't send it. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card id="feedback">
      <CardHeader
        title="Beta feedback"
        description="Tell the MATRIX team what went wrong, what confused you, or what you'd like. If it's about an application, say which company. Please don't paste passwords."
        action={<MessageSquareText className="size-4 text-ink-400" />}
      />
      <div className="space-y-4 px-5 pt-3 pb-5">
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Kind of feedback">
          {KINDS.map((k) => (
            <button
              key={k.value}
              type="button"
              role="radio"
              aria-checked={kind === k.value}
              onClick={() => setKind(k.value)}
              className={
                kind === k.value
                  ? "rounded-full border border-ink-950 bg-ink-950 px-3 py-1 text-[12.5px] text-white"
                  : "rounded-full border border-ink-200 bg-white px-3 py-1 text-[12.5px] text-ink-700 hover:border-ink-300"
              }
            >
              {k.label}
            </button>
          ))}
        </div>
        <Field label="Your message" htmlFor="fb-message" error={error}>
          <Textarea id="fb-message" rows={4} maxLength={4000} value={message} onChange={(e) => setMessage(e.target.value)} />
        </Field>
        <Button disabled={busy || !message.trim()} onClick={send}>
          {busy ? "Sending…" : "Send to the MATRIX team"}
        </Button>
        {sent.length > 0 && (
          <ul className="divide-y divide-ink-100 border-t border-ink-100 pt-1">
            {sent.slice(0, 5).map((f) => (
              <li key={f.id} className="py-2.5 text-[13px]">
                <p className="flex justify-between gap-3 text-ink-500">
                  <span>{formatDate(f.createdAt)} · {KINDS.find((k) => k.value === f.kind)?.label ?? f.kind}</span>
                  <span>{STATUS[f.status]}</span>
                </p>
                <p className="mt-0.5 line-clamp-2 text-ink-800">{f.message}</p>
                {f.reply && <p className="mt-1 rounded-md bg-signal-50 px-2.5 py-1.5 text-signal-900">Reply: {f.reply}</p>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}
