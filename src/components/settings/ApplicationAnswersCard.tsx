import { useEffect, useState } from "react";
import { ClipboardList, Plus, Trash2 } from "lucide-react";
import { Card, CardHeader } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Notice, Skeleton } from "@/components/ui/Feedback";
import { Field, Input, Select, Textarea } from "@/components/ui/Form";
import { useAppState } from "@/store/AppState";
import { api, ApiError, type AnswerBank } from "@/services/api";

/**
 * The answers application forms keep asking for. MATRIX uses them to prepare
 * an application package; every answer is written by you and nothing is
 * generated or guessed.
 */
export function ApplicationAnswersCard() {
  const { notify } = useAppState();
  const [bank, setBank] = useState<AnswerBank>();
  const [loadError, setLoadError] = useState<string>();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState<string>();
  const [savedKey, setSavedKey] = useState<string>();
  const [newQuestion, setNewQuestion] = useState("");
  const [newAnswer, setNewAnswer] = useState("");
  const [addErrors, setAddErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    let live = true;
    api
      .getAnswers()
      .then((b) => live && setBank(b))
      .catch((e) => live && setLoadError(e instanceof ApiError ? e.message : "Could not load your answers."));
    return () => {
      live = false;
    };
  }, []);

  const fail = (e: unknown, fallback: string) =>
    notify({ tone: "warning", title: fallback, description: e instanceof ApiError ? e.message : undefined });

  // answers save when you leave the field (or press Enter), with a quiet "Saved" beside it
  const save = async (key: string, answer: string) => {
    setSaving(key);
    try {
      setBank(await api.setAnswer(key, answer));
      setDrafts(({ [key]: _gone, ...rest }) => rest);
      setSavedKey(key);
    } catch (e) {
      fail(e, "Could not save the answer");
    } finally {
      setSaving(undefined);
    }
  };

  const remove = async (key: string) => {
    setSaving(key);
    try {
      setBank(await api.deleteAnswer(key));
    } catch (e) {
      fail(e, "Could not remove the answer");
    } finally {
      setSaving(undefined);
    }
  };

  const add = async () => {
    setSaving("new");
    setAddErrors({});
    try {
      setBank(await api.addCustomAnswer(newQuestion, newAnswer));
      setNewQuestion("");
      setNewAnswer("");
    } catch (e) {
      if (e instanceof ApiError && Object.keys(e.fields).length) setAddErrors(e.fields);
      else fail(e, "Could not add the question");
    } finally {
      setSaving(undefined);
    }
  };

  return (
    <Card>
      <CardHeader
        title="Application answers"
        description="The questions job forms keep asking. Each answer saves when you leave the field."
        action={<ClipboardList className="size-4 text-ink-400" />}
      />
      <div className="space-y-5 px-5 pt-4 pb-5">
        {loadError && <Notice>{loadError}</Notice>}
        {!bank && !loadError && <Skeleton className="h-40 w-full" />}
        {bank && (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              {bank.standard.map((s) => {
                const value = drafts[s.key] ?? s.answer ?? "";
                const dirty = value.trim() !== (s.answer ?? "");
                return (
                  <Field
                    key={s.key}
                    label={s.required ? s.question : `${s.question} (optional)`}
                    hint={saving === s.key ? "Saving…" : savedKey === s.key && !dirty ? "Saved" : s.hint === "Optional." ? undefined : s.hint}
                    htmlFor={`ans-${s.key}`}
                  >
                    {s.key === "application_consent" ? (
                      // A clear yes or no, in one click.
                      <Select id={`ans-${s.key}`} value={/^y/i.test(s.answer ?? "") ? "Yes" : s.answer ? "No" : ""} disabled={saving === s.key} onChange={(e) => save(s.key, e.target.value)}>
                        <option value="">Ask me each time</option>
                        <option value="Yes">Yes</option>
                        <option value="No">No</option>
                      </Select>
                    ) : (
                      <Input
                        id={`ans-${s.key}`}
                        value={value}
                        maxLength={1000}
                        onChange={(e) => setDrafts((d) => ({ ...d, [s.key]: e.target.value }))}
                        onBlur={() => dirty && saving !== s.key && save(s.key, value)}
                        onKeyDown={(e) => e.key === "Enter" && dirty && save(s.key, value)}
                      />
                    )}
                  </Field>
                );
              })}
            </div>

            <div className="border-t border-ink-100 pt-4">
              <h3 className="text-[14px] font-semibold text-ink-950">Your own questions</h3>
              <p className="mt-0.5 text-[13px] text-ink-500">
                Questions you have answered before, such as "Why do you want to work here?". Reuse them when a form asks.
              </p>
              {bank.custom.length > 0 && (
                <ul className="mt-3 divide-y divide-ink-100 rounded-lg border border-ink-200/80">
                  {bank.custom.map((c) => (
                    <li key={c.key} className="flex items-start gap-3 px-3.5 py-3">
                      <div className="min-w-0 flex-1">
                        <p className="text-[13px] font-medium text-ink-900">{c.question}</p>
                        <p className="mt-0.5 text-[13px] whitespace-pre-line text-ink-600">{c.answer}</p>
                      </div>
                      <button
                        onClick={() => remove(c.key)}
                        disabled={saving === c.key}
                        aria-label={`Remove “${c.question}”`}
                        className="mt-0.5 text-ink-400 hover:text-red-600"
                      >
                        <Trash2 className="size-4" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <div className="mt-3 grid gap-3">
                <Field label="Question" error={addErrors.question} htmlFor="ans-new-q">
                  <Input id="ans-new-q" value={newQuestion} maxLength={300} onChange={(e) => setNewQuestion(e.target.value)} />
                </Field>
                <Field label="Your answer" error={addErrors.answer} htmlFor="ans-new-a">
                  <Textarea id="ans-new-a" value={newAnswer} maxLength={1000} onChange={(e) => setNewAnswer(e.target.value)} />
                </Field>
                <div>
                  <Button
                    size="sm"
                    variant="secondary"
                    leftIcon={<Plus className="size-4" />}
                    disabled={!newQuestion.trim() || !newAnswer.trim() || saving === "new"}
                    onClick={add}
                  >
                    Add question
                  </Button>
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </Card>
  );
}
