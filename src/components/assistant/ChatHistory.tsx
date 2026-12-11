import { useEffect, useState } from "react";
import { ChevronDown, History, Trash2 } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Switch } from "@/components/ui/Form";
import { NewBadge } from "@/components/ui/NewBadge";
import { markFeatureSeen } from "@/hooks/useFeatureSeen";
import { api, ApiError, type ChatList, type ChatTurn } from "@/services/api";
import { useAppState } from "@/store/AppState";
import { formatRelative } from "@/lib/date";
import { cn } from "@/lib/cn";

/**
 * Saved chats, closed by default. Off until the candidate turns on "Keep my
 * chat history"; turning it off deletes every saved chat. Kept 90 days.
 */
export function ChatHistory({
  refresh,
  activeId,
  disabled,
  onOpen,
  onDeleted,
}: {
  refresh: number;
  activeId?: string;
  disabled: boolean;
  onOpen: (id: string, turns: ChatTurn[]) => void;
  /** id of the deleted chat, or undefined for all */
  onDeleted: (id?: string) => void;
}) {
  const { settings, saveSettings, notify } = useAppState();
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<ChatList>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    api
      .listChats()
      .then(setList)
      .catch(() => setList(undefined));
  }, [open, refresh, settings.keepChatHistory]);

  const fail = (e: unknown) => notify({ tone: "warning", title: "Couldn't do that", description: e instanceof ApiError ? e.message : undefined });

  const toggle = async (on: boolean) => {
    markFeatureSeen("chat-history");
    if (!on && list && list.chats.length > 0 && !window.confirm("Turning this off deletes your saved chats. Continue?")) return;
    setBusy(true);
    try {
      await saveSettings({ keepChatHistory: on });
      if (!on) onDeleted();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const openChat = async (id: string) => {
    setBusy(true);
    try {
      const c = await api.getChat(id);
      onOpen(id, c.messages.map(({ role, content }) => ({ role, content })));
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id?: string) => {
    setBusy(true);
    try {
      if (id) await api.deleteChat(id);
      else await api.deleteAllChats();
      onDeleted(id);
      setList((l) => l && { ...l, chats: id ? l.chats.filter((c) => c.id !== id) : [] });
      notify({ tone: "success", title: id ? "Chat deleted" : "All chats deleted" });
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <button onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-2 px-5 py-4 text-left" aria-expanded={open}>
        <History className="size-4 text-ink-500" />
        <span className="flex-1 text-[14px] font-semibold text-ink-950">
          Chat history <NewBadge feature="chat-history" />
        </span>
        <ChevronDown className={cn("size-4 text-ink-400 transition", open && "rotate-180")} />
      </button>
      {open && (
        <div className="space-y-3 border-t border-ink-100 px-5 pt-3 pb-5">
          <div className="flex items-start justify-between gap-3">
            <p className="text-[12.5px] text-ink-500">
              Keep my chats for 90 days, so I can come back to them. Off: nothing is saved. Turning it off deletes saved chats.
            </p>
            <Switch label="Keep my chat history" checked={settings.keepChatHistory} disabled={busy} onChange={(v) => void toggle(v)} />
          </div>
          {settings.keepChatHistory && list && (
            <>
              {list.chats.length === 0 ? (
                <p className="text-[12.5px] text-ink-400">No saved chats yet.</p>
              ) : (
                <ul className="divide-y divide-ink-100 text-[13px]">
                  {list.chats.map((c) => (
                    <li key={c.id} className="flex items-center gap-2 py-2">
                      <button
                        disabled={busy || disabled}
                        onClick={() => void openChat(c.id)}
                        className={cn("min-w-0 flex-1 text-left", c.id === activeId ? "font-semibold text-ink-950" : "text-ink-700 hover:text-ink-950")}
                      >
                        <span className="block truncate">{c.title}</span>
                        <span className="block text-[11.5px] font-normal text-ink-400">{formatRelative(c.updatedAt)}</span>
                      </button>
                      <button
                        disabled={busy}
                        onClick={() => void remove(c.id)}
                        className="rounded-md p-1.5 text-ink-400 transition hover:bg-red-50 hover:text-red-600"
                        aria-label={`Delete chat ${c.title}`}
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {list.chats.length > 1 && (
                <button disabled={busy} onClick={() => void remove()} className="text-[12px] font-medium text-ink-500 underline hover:text-red-600">
                  Delete all chats
                </button>
              )}
            </>
          )}
        </div>
      )}
    </Card>
  );
}
