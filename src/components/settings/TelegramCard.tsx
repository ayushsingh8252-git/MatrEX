import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, ExternalLink, Send, Unlink } from "lucide-react";
import { Card, CardHeader } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Notice, Skeleton } from "@/components/ui/Feedback";
import { Switch } from "@/components/ui/Form";
import { useAppState } from "@/store/AppState";
import { api, ApiError, type TelegramStatus } from "@/services/api";
import { formatDate } from "@/lib/date";

const POLL_MS = 3000;

/**
 * Connect a Telegram chat for job alerts. "Connect" issues a one-time link
 * that opens the MATRIX bot; tapping Start there links the chat, and this
 * card notices by polling until it does.
 */
export function TelegramCard() {
  const { notify, settings } = useAppState();
  const [status, setStatus] = useState<TelegramStatus>();
  const [loadError, setLoadError] = useState<string>();
  const [pending, setPending] = useState<{ url: string; expiresAt: number }>();
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);

  const load = useCallback(async () => {
    try {
      const s = await api.getTelegram();
      if (mounted.current) {
        setStatus(s);
        setLoadError(undefined);
      }
      return s;
    } catch (e) {
      if (mounted.current) setLoadError(e instanceof ApiError ? e.message : "Could not load Telegram status.");
      return undefined;
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    void load();
    return () => {
      mounted.current = false;
    };
  }, [load]);

  // While a connect link is open, poll until the chat is linked or the link expires.
  useEffect(() => {
    if (!pending) return;
    const timer = window.setInterval(async () => {
      if (Date.now() > pending.expiresAt) {
        setPending(undefined);
        return;
      }
      const s = await load();
      if (s?.connected) {
        setPending(undefined);
        notify({ tone: "success", title: "Telegram connected", description: "Job alerts will now arrive in Telegram too." });
      }
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [pending, load, notify]);

  const connect = async () => {
    // Open the tab during the click, so the browser doesn't block it as a popup.
    const tab = window.open("about:blank", "_blank");
    setBusy(true);
    try {
      const link = await api.createTelegramLink();
      if (tab) {
        tab.opener = null;
        tab.location.href = link.url;
      }
      setPending({ url: link.url, expiresAt: new Date(link.expiresAt).getTime() });
    } catch (e) {
      tab?.close();
      notify({ tone: "warning", title: "Could not create a Telegram link", description: e instanceof ApiError ? e.message : undefined });
    } finally {
      setBusy(false);
    }
  };

  const toggleAlerts = async (on: boolean) => {
    setBusy(true);
    try {
      setStatus(await api.setTelegramAlerts(on));
    } catch (e) {
      notify({ tone: "warning", title: "Could not update Telegram alerts", description: e instanceof ApiError ? e.message : undefined });
    } finally {
      setBusy(false);
    }
  };

  const disconnect = async () => {
    setBusy(true);
    try {
      await api.disconnectTelegram();
      await load();
      notify({ title: "Telegram disconnected", description: "You won't get alerts in Telegram any more." });
    } catch (e) {
      notify({ tone: "warning", title: "Could not disconnect Telegram", description: e instanceof ApiError ? e.message : undefined });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader
        title="Telegram alerts"
        description="Get new matching jobs in Telegram, with an Apply button that adds them to your tracker."
        action={<Send className="size-4 text-ink-400" />}
      />
      <div className="space-y-4 px-5 pt-3 pb-5">
        {!status && !loadError && <Skeleton className="h-10 w-full" />}
        {loadError && <Notice tone="ink">{loadError}</Notice>}

        {status && !status.available && (
          <Notice tone="ink">Telegram alerts aren't set up on this server yet.</Notice>
        )}

        {status?.available && !status.connected && (
          <>
            {pending ? (
              <Notice tone="signal">
                Waiting for you to tap <strong>Start</strong> in Telegram. This page updates on its own.{" "}
                <a href={pending.url} target="_blank" rel="noreferrer" className="font-medium underline">
                  Open Telegram again
                </a>
              </Notice>
            ) : (
              <p className="text-[13px] text-ink-600">
                Connect your Telegram account, then tap <strong>Start</strong> in the chat that opens.
                You'll be messaged when a new role scores {settings.minMatchForAlerts}% or higher.
              </p>
            )}
            <Button leftIcon={<Send className="size-4" />} disabled={busy} onClick={connect}>
              {pending ? "Get a new link" : "Connect Telegram"}
            </Button>
          </>
        )}

        {status?.available && status.connected && (
          <>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-[14px] font-medium text-ink-900">
                  Connected{status.telegramUsername ? ` as @${status.telegramUsername}` : ""}
                </p>
                <p className="text-[12.5px] text-ink-500">
                  {status.linkedAt ? `Since ${formatDate(status.linkedAt)}. ` : ""}
                  {status.botUsername && (
                    <a
                      href={`https://t.me/${status.botUsername}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 font-medium text-ink-700 underline"
                    >
                      Open @{status.botUsername} <ExternalLink className="size-3" />
                    </a>
                  )}
                </p>
              </div>
              <Switch label="Telegram alerts" checked={status.alertsEnabled} disabled={busy} onChange={toggleAlerts} />
            </div>
            {status.blocked && (
              <Notice tone="amber" icon={<AlertTriangle className="size-4" />}>
                You've blocked the bot, so alerts can't be delivered. Open the chat in Telegram and tap <strong>Restart</strong>.
              </Notice>
            )}
            {!settings.emailAlerts && (
              <Notice tone="ink">
                "New matching jobs" is off above, so there are no alerts to send. Turn it on to get them in Telegram.
              </Notice>
            )}
            <Button variant="secondary" leftIcon={<Unlink className="size-4" />} disabled={busy} onClick={disconnect}>
              Disconnect Telegram
            </Button>
          </>
        )}
      </div>
    </Card>
  );
}
