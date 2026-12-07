import { useCallback, useEffect, useState } from "react";
import { Copy, KeyRound, Puzzle, Unlink } from "lucide-react";
import { Card, CardHeader } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Notice, Skeleton } from "@/components/ui/Feedback";
import { useAppState } from "@/store/AppState";
import { api, ApiError, type ExtensionStatus } from "@/services/api";
import { formatDate } from "@/lib/date";

/**
 * Connect the MATRIX browser extension, which fills company application
 * forms with the answers approved on the agent screen. The connection code
 * is shown once; making a new one signs out the old.
 */
export function ExtensionCard() {
  const { notify } = useAppState();
  const [status, setStatus] = useState<ExtensionStatus>();
  const [loadError, setLoadError] = useState<string>();
  const [code, setCode] = useState<string>();
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setStatus(await api.getExtension());
      setLoadError(undefined);
    } catch (e) {
      setLoadError(e instanceof ApiError ? e.message : "Could not load the extension status.");
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const makeCode = async () => {
    setBusy(true);
    try {
      setCode((await api.createExtensionToken()).token);
      await load();
    } catch (e) {
      notify({ tone: "warning", title: "Could not make a connection code", description: e instanceof ApiError ? e.message : undefined });
    } finally {
      setBusy(false);
    }
  };

  const disconnect = async () => {
    setBusy(true);
    try {
      await api.disconnectExtension();
      setCode(undefined);
      await load();
      notify({ title: "Extension disconnected", description: "It can no longer read your answers." });
    } catch (e) {
      notify({ tone: "warning", title: "Could not disconnect", description: e instanceof ApiError ? e.message : undefined });
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    if (!code) return;
    await navigator.clipboard.writeText(code);
    notify({ tone: "success", title: "Code copied", description: "Paste it into the MATRIX extension." });
  };

  return (
    <Card>
      <CardHeader
        title="Browser extension"
        description="Fills a company's application form with the answers you approved. You check the page and press Submit yourself."
        action={<Puzzle className="size-4 text-ink-400" />}
      />
      <div className="space-y-4 px-5 pt-3 pb-5">
        {!status && !loadError && <Skeleton className="h-10 w-full" />}
        {loadError && <Notice tone="ink">{loadError}</Notice>}

        {status && (
          <>
            <p className="text-[13px] text-ink-600">
              {status.connected
                ? `Connected${status.lastUsedAt ? `, last used ${formatDate(status.lastUsedAt)}` : ", not used yet"}.`
                : "Not connected."}{" "}
              Install it in Chrome from the <code className="rounded bg-ink-100 px-1">extension</code> folder (chrome://extensions → Developer mode → Load
              unpacked), then paste a connection code into it.
            </p>
            {code && (
              <Notice tone="signal">
                <p className="mb-2">Your connection code. It is shown only once and works until you make a new one or disconnect.</p>
                <div className="flex items-center gap-2">
                  <code className="min-w-0 flex-1 truncate rounded bg-white px-2 py-1 text-[12px] ring-1 ring-ink-200">{code}</code>
                  <Button size="sm" variant="secondary" leftIcon={<Copy className="size-3.5" />} onClick={copy}>
                    Copy
                  </Button>
                </div>
              </Notice>
            )}
            <div className="flex flex-wrap gap-2">
              <Button leftIcon={<KeyRound className="size-4" />} disabled={busy} onClick={makeCode}>
                {status.connected ? "Make a new code" : "Make a connection code"}
              </Button>
              {status.connected && (
                <Button variant="secondary" leftIcon={<Unlink className="size-4" />} disabled={busy} onClick={disconnect}>
                  Disconnect
                </Button>
              )}
            </div>
          </>
        )}
      </div>
    </Card>
  );
}
