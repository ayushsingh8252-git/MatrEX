import { useState } from "react";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { api, ApiError } from "@/services/api";
import { Button } from "@/components/ui/Button";
import { Field, Input, Textarea } from "@/components/ui/Form";

/** Public: anyone can ask MATRIX to stop showing an email, phone number or profile link. */
export default function RemoveContact() {
  useDocumentTitle("Remove a contact");
  const [value, setValue] = useState("");
  const [reason, setReason] = useState("");
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await api.requestContactRemoval(value, reason);
      setDone(true);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Something went wrong. Try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mx-auto max-w-lg px-5 py-16">
      <h1 className="font-serif text-[2rem] leading-tight text-ink-950">Remove a contact from MATRIX</h1>
      <p className="mt-3 text-[14px] leading-relaxed text-ink-600">
        MATRIX shows job seekers the HR, careers and leadership contacts that companies publish on their own websites. If one of them is yours and you
        don't want it shown, enter it below. It's hidden at once and never collected again.
      </p>
      {done ? (
        <p className="mt-6 rounded-lg bg-signal-50 px-4 py-3 text-[14px] text-signal-800">Done. It's removed and won't be shown or collected again.</p>
      ) : (
        <div className="mt-6 space-y-4">
          <Field label="Email, phone number or LinkedIn link" htmlFor="rm-value" error={error}>
            <Input id="rm-value" value={value} onChange={(e) => setValue(e.target.value)} maxLength={300} />
          </Field>
          <Field label="Anything we should know (optional)" htmlFor="rm-reason">
            <Textarea id="rm-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={300} />
          </Field>
          <Button disabled={busy || value.trim().length < 3} onClick={submit}>
            {busy ? "Removing…" : "Remove it"}
          </Button>
        </div>
      )}
    </div>
  );
}
