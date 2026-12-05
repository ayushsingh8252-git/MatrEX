import { useState } from "react";
import { Bell, Database, Lock, RotateCcw, ShieldCheck } from "lucide-react";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { useAppState } from "@/store/AppState";
import { PageHeader } from "@/components/layout/AppLayout";
import { Card, CardHeader } from "@/components/ui/Card";
import { Switch } from "@/components/ui/Form";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { Notice } from "@/components/ui/Feedback";

export default function Settings() {
  useDocumentTitle("Settings");
  const { settings, updateSettings, resetDemo, notify } = useAppState();
  const [confirm, setConfirm] = useState(false);

  return (
    <>
      <PageHeader title="Settings" description="Notifications, approvals and demo data." />
      <div className="grid max-w-3xl gap-6">
        <Card>
          <CardHeader title="Notifications" description="Preferences are saved locally — no emails are sent in Phase 1." action={<Bell className="size-4 text-ink-400" />} />
          <div className="divide-y divide-ink-100 px-5 pt-2 pb-2">
            <Row title="New matching jobs" body="Alert me when a role above my match threshold is discovered.">
              <Switch label="New matching jobs" checked={settings.emailAlerts} onChange={(v) => updateSettings({ emailAlerts: v })} />
            </Row>
            <Row title="Weekly digest" body="A Monday summary of new openings at directory companies.">
              <Switch label="Weekly digest" checked={settings.weeklyDigest} onChange={(v) => updateSettings({ weeklyDigest: v })} />
            </Row>
            <Row title="Match threshold" body={`Only alert for roles scoring ${settings.minMatchForAlerts}% or higher.`}>
              <div className="flex items-center gap-3">
                <input
                  type="range"
                  min={40}
                  max={95}
                  step={5}
                  value={settings.minMatchForAlerts}
                  onChange={(e) => updateSettings({ minMatchForAlerts: Number(e.target.value) })}
                  className="w-36 accent-[var(--color-signal-600)]"
                  aria-label="Match threshold"
                />
                <span className="w-10 text-right text-[13px] font-semibold text-ink-900 tabular-nums">{settings.minMatchForAlerts}%</span>
              </div>
            </Row>
          </div>
        </Card>

        <Card>
          <CardHeader title="Approvals" description="How MATRIX acts on your behalf." action={<ShieldCheck className="size-4 text-ink-400" />} />
          <div className="px-5 pt-2 pb-5">
            <Row title="Require my approval before any submission or outreach" body="Always on. Agents can prepare, but only you can approve.">
              <span className="inline-flex items-center gap-2 text-[12.5px] text-ink-500">
                <Lock className="size-3.5" />
                <Switch label="Require approval" checked disabled onChange={() => undefined} />
              </span>
            </Row>
          </div>
        </Card>

        <Card>
          <CardHeader title="Demo data" description="Everything you change is stored in this browser only." action={<Database className="size-4 text-ink-400" />} />
          <div className="space-y-4 px-5 pt-3 pb-5">
            <Notice tone="ink">
              Reset restores the demo candidate, demo applications and default settings. Company directory data is unaffected.
            </Notice>
            <Button variant="danger" leftIcon={<RotateCcw className="size-4" />} onClick={() => setConfirm(true)}>
              Reset demo data
            </Button>
          </div>
        </Card>
      </div>

      <Modal
        open={confirm}
        onClose={() => setConfirm(false)}
        title="Reset demo data?"
        description="Your profile edits, tracked applications and saved jobs will be replaced with the original demo data."
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirm(false)}>Cancel</Button>
            <Button
              variant="danger"
              onClick={() => {
                resetDemo();
                setConfirm(false);
                notify({ tone: "success", title: "Demo data restored" });
              }}
            >
              Reset
            </Button>
          </>
        }
      />
    </>
  );
}

function Row({ title, body, children }: { title: string; body: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <p className="text-[14px] font-medium text-ink-900">{title}</p>
        <p className="text-[12.5px] text-ink-500">{body}</p>
      </div>
      {children}
    </div>
  );
}
