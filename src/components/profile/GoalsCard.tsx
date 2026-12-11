import { useEffect, useState } from "react";
import { Target } from "lucide-react";
import { Card, CardHeader } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Field, Input, Select } from "@/components/ui/Form";
import { NewBadge } from "@/components/ui/NewBadge";
import { markFeatureSeen } from "@/hooks/useFeatureSeen";
import { api, ApiError, type GoalTimeline, type Goals } from "@/services/api";
import { useAppState } from "@/store/AppState";

const EMPTY: Goals = { targetRole: null, targetSalaryLpa: null, timeline: null, openToRelocate: null };

/**
 * Career goals: what the candidate is aiming for. The target role counts
 * like a preferred role in matching; the assistant knows all of it. Shown
 * (and deletable) in Settings → What MATRIX remembers.
 */
export function GoalsCard() {
  const { notify } = useAppState();
  const [saved, setSaved] = useState<Goals>();
  const [role, setRole] = useState("");
  const [salary, setSalary] = useState("");
  const [timeline, setTimeline] = useState<GoalTimeline | "">("");
  const [relocate, setRelocate] = useState<"" | "yes" | "no">("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Record<string, string>>({});

  const load = (g: Goals) => {
    setSaved(g);
    setRole(g.targetRole ?? "");
    setSalary(g.targetSalaryLpa != null ? String(g.targetSalaryLpa) : "");
    setTimeline(g.timeline ?? "");
    setRelocate(g.openToRelocate == null ? "" : g.openToRelocate ? "yes" : "no");
  };

  useEffect(() => {
    api
      .getGoals()
      .then(load)
      .catch(() => load(EMPTY));
  }, []);

  if (!saved) return null;

  const next: Goals = {
    targetRole: role.trim() || null,
    targetSalaryLpa: salary.trim() ? Number(salary) : null,
    timeline: timeline || null,
    openToRelocate: relocate === "" ? null : relocate === "yes",
  };
  const changed = JSON.stringify(next) !== JSON.stringify({ ...EMPTY, ...saved });

  const save = async () => {
    markFeatureSeen("goals");
    setBusy(true);
    setError({});
    try {
      load(await api.saveGoals(next));
      notify({ tone: "success", title: "Goals saved", description: "Matches and the assistant now use them." });
    } catch (e) {
      if (e instanceof ApiError && Object.keys(e.fields).length) setError(e.fields);
      else notify({ tone: "warning", title: "Couldn't save your goals", description: e instanceof ApiError ? e.message : undefined });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader
        title={
          <span className="inline-flex items-center gap-2">
            Goals <NewBadge feature="goals" />
          </span>
        }
        description="Where you want to go next. Your target role counts in your matches."
        action={<Target className="size-4 text-ink-400" />}
      />
      <div className="grid gap-4 p-5 pt-4 sm:grid-cols-2">
        <Field label="Target role" htmlFor="goal-role" error={error.targetRole}>
          <Input id="goal-role" value={role} maxLength={80} placeholder="e.g. Backend Engineer" onChange={(e) => setRole(e.target.value)} />
        </Field>
        <Field label="Target salary (LPA)" htmlFor="goal-salary" error={error.targetSalaryLpa}>
          <Input id="goal-salary" type="number" min={0} max={500} step={0.5} value={salary} onChange={(e) => setSalary(e.target.value)} />
        </Field>
        <Field label="When do you want to move?" htmlFor="goal-timeline" error={error.timeline}>
          <Select id="goal-timeline" value={timeline} onChange={(e) => setTimeline(e.target.value as GoalTimeline | "")}>
            <option value="">Not set</option>
            <option value="now">Now</option>
            <option value="3_months">Within 3 months</option>
            <option value="6_months">Within 6 months</option>
            <option value="exploring">Just exploring</option>
          </Select>
        </Field>
        <Field label="Open to relocating?" htmlFor="goal-relocate">
          <Select id="goal-relocate" value={relocate} onChange={(e) => setRelocate(e.target.value as "" | "yes" | "no")}>
            <option value="">Not set</option>
            <option value="yes">Yes</option>
            <option value="no">No</option>
          </Select>
        </Field>
        <div className="sm:col-span-2">
          <Button size="sm" disabled={busy || !changed} onClick={save}>
            {busy ? "Saving…" : "Save goals"}
          </Button>
        </div>
      </div>
    </Card>
  );
}
