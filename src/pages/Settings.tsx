import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { Bell, Download, Lock, LogOut, MonitorX, ShieldCheck, Trash2, UserRound } from "lucide-react";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { useAppState } from "@/store/AppState";
import { PageHeader } from "@/components/layout/AppLayout";
import { Card, CardHeader } from "@/components/ui/Card";
import { Switch } from "@/components/ui/Form";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { Notice } from "@/components/ui/Feedback";
import { Field, Input } from "@/components/ui/Form";
import { api, ApiError } from "@/services/api";
import { formatDate } from "@/lib/date";
import { TelegramCard } from "@/components/settings/TelegramCard";
import { ApplicationAnswersCard } from "@/components/settings/ApplicationAnswersCard";
import { ExtensionCard } from "@/components/settings/ExtensionCard";
import { AuditCard } from "@/components/settings/AuditCard";
import { MemoryCard } from "@/components/settings/MemoryCard";
import { FeedbackCard } from "@/components/settings/FeedbackCard";

export default function Settings() {
  useDocumentTitle("Settings");
  const { settings, updateSettings, notify, user, logout, deleteAccount } = useAppState();
  const navigate = useNavigate();
  const [confirm, setConfirm] = useState(false);
  const [password, setPassword] = useState("");
  const [deleteError, setDeleteError] = useState<string>();
  const [deleting, setDeleting] = useState(false);
  const [endingAll, setEndingAll] = useState(false);
  // Google (and Telegram) accounts have no password: they type DELETE instead.
  const noPassword = user?.hasPassword === false;

  const closeDelete = () => {
    setConfirm(false);
    setPassword("");
    setDeleteError(undefined);
  };
  const doDelete = async () => {
    setDeleting(true);
    setDeleteError(undefined);
    try {
      await deleteAccount(password, () => navigate("/", { replace: true }));
      notify({ tone: "success", title: "Your account has been deleted", description: "Your profile, resume and applications were removed." });
    } catch (e) {
      setDeleteError(e instanceof ApiError ? (e.fields.password ?? e.fields.confirm ?? e.message) : "Could not delete the account.");
    } finally {
      setDeleting(false);
    }
  };

  const logoutEverywhere = async () => {
    setEndingAll(true);
    try {
      await logout(() => navigate("/login", { replace: true }), true);
      notify({ tone: "success", title: "Signed out everywhere", description: "Every browser, and the extension, now needs to sign in again." });
    } catch (e) {
      notify({ tone: "warning", title: "Couldn't sign out everywhere", description: e instanceof ApiError ? e.message : "Try again." });
    } finally {
      setEndingAll(false);
    }
  };

  return (
    <>
      <PageHeader title="Settings" description="Matches, alerts, AI help and your account." />
      <div className="grid max-w-3xl gap-6">
        <Card>
          <CardHeader title="Matches & alerts" description="Alerts appear under the bell at the top of MATRIX." action={<Bell className="size-4 text-ink-400" />} />
          <div className="divide-y divide-ink-100 px-5 pt-2 pb-2">
            <Row
              title="Good match line"
              body={`Roles scoring ${settings.minMatchForAlerts}% or more count as good matches on your overview, in Discover jobs and in alerts.`}
            >
              <div className="flex items-center gap-3">
                <input
                  type="range"
                  min={40}
                  max={95}
                  step={5}
                  value={settings.minMatchForAlerts}
                  onChange={(e) => updateSettings({ minMatchForAlerts: Number(e.target.value) })}
                  className="w-36 accent-[var(--color-signal-600)]"
                  aria-label="Good match line"
                />
                <span className="w-10 text-right text-[13px] font-semibold text-ink-900 tabular-nums">{settings.minMatchForAlerts}%</span>
              </div>
            </Row>
            <Row title="Alert me about new good matches" body="A note under the bell when a newly found role crosses your line.">
              <Switch label="Alert me about new good matches" checked={settings.emailAlerts} onChange={(v) => updateSettings({ emailAlerts: v })} />
            </Row>
          </div>
        </Card>

        <TelegramCard />

        <ApplicationAnswersCard />

        <ExtensionCard />

        <Card>
          <CardHeader title="Approvals" description="How MATRIX acts on your behalf." action={<ShieldCheck className="size-4 text-ink-400" />} />
          <div className="px-5 pt-2 pb-5">
            <Row title="Require my approval before any submission or outreach" body="Always on. Agents can prepare, but only you can approve.">
              <span className="inline-flex items-center gap-2 text-[13px] text-ink-500">
                <Lock className="size-3.5" />
                <Switch label="Require approval" checked disabled onChange={() => undefined} />
              </span>
            </Row>
            <Row
              title="AI help"
              body="Writes email openings and answers your questions. Off until you turn it on."
            >
              <Switch label="AI help" checked={settings.aiDrafts} onChange={(v) => updateSettings({ aiDrafts: v })} />
            </Row>
            <details className="group mt-1 rounded-lg bg-ink-50 px-3.5 py-2.5 text-[13px] text-ink-600">
              <summary className="cursor-pointer font-medium text-ink-800">What the AI sees</summary>
              <p className="mt-2 leading-relaxed">
                The configured text AI provider (Groq, or Anthropic on deployments configured for it) writes application email openings, matches unusual form labels to your saved answers, answers your questions in Ask MATRIX, and can extract profile details when you upload a resume. For these tasks, MATRIX sends it relevant profile facts and job details, but not your phone number, email address or resume file. During resume upload it also gets the resume text with contact details and links removed. When you ask it to reword or review your resume, it gets those resume lines too. When MATRIX's browser fills a form for you, Google Gemini reads screenshots of the page to find the Apply button, check the filled form and read the page after Submit; the filled form's screenshot shows the answers on it, including your contact details. These providers process data outside India. Off until you turn it on; you can turn it off at any time.
              </p>
            </details>
          </div>
        </Card>

        <MemoryCard />

        <AuditCard />

        <FeedbackCard />

        <Card>
          <CardHeader title="Your data & account" description={user ? `Signed in as ${user.email}${user.google ? " with Google" : ""} · member since ${formatDate(user.createdAt)}` : undefined} action={<UserRound className="size-4 text-ink-400" />} />
          <div className="space-y-4 px-5 pt-3 pb-5">
            <div className="flex flex-wrap gap-2">
              <a
                href={api.exportUrl}
                className="inline-flex h-10 items-center gap-2 rounded-lg border border-ink-200 bg-white px-4 text-sm font-medium text-ink-900 shadow-card transition hover:border-ink-300 hover:bg-ink-50"
              >
                <Download className="size-4" /> Download my data
              </a>
              <Button
                variant="secondary"
                leftIcon={<LogOut className="size-4" />}
                onClick={() => logout(() => navigate("/", { replace: true }))}
              >
                Log out
              </Button>
              <Button variant="secondary" leftIcon={<MonitorX className="size-4" />} disabled={endingAll} onClick={logoutEverywhere}>
                {endingAll ? "Signing out…" : "Sign out of all devices"}
              </Button>
            </div>
            <p className="text-[13px] text-ink-500">
              What MATRIX keeps, who sees it and for how long: <Link to="/privacy" className="underline">privacy</Link>.
            </p>
            <Notice tone="ink">
              Deleting your account permanently removes your profile, resume file, tracked applications, saved jobs and
              settings. This cannot be undone.
            </Notice>
            <Button variant="danger" leftIcon={<Trash2 className="size-4" />} onClick={() => setConfirm(true)}>
              Delete account
            </Button>
          </div>
        </Card>
      </div>

      <Modal
        open={confirm}
        onClose={closeDelete}
        title="Delete your account?"
        description={`This permanently deletes everything MATRIX stores about you. ${noPassword ? "Type DELETE to confirm." : "Enter your password to confirm."}`}
        footer={
          <>
            <Button variant="secondary" onClick={closeDelete}>Cancel</Button>
            <Button variant="danger" disabled={deleting || (noPassword ? password.trim().toUpperCase() !== "DELETE" : !password)} onClick={doDelete}>
              {deleting ? "Deleting…" : "Delete permanently"}
            </Button>
          </>
        }
      >
        {noPassword ? (
          <Field label="Type DELETE" htmlFor="del-pass" error={deleteError}>
            <Input id="del-pass" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="DELETE" />
          </Field>
        ) : (
          <Field label="Password" htmlFor="del-pass" error={deleteError}>
            <Input id="del-pass" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
        )}
      </Modal>
    </>
  );
}

function Row({ title, body, children }: { title: string; body: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <p className="text-[14px] font-medium text-ink-900">{title}</p>
        <p className="text-[13px] text-ink-500">{body}</p>
      </div>
      {children}
    </div>
  );
}
