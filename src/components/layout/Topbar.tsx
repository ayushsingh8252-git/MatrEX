import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { Bell, BellRing, Briefcase, Building2, Search, Send, UserRound } from "lucide-react";
import type { Activity } from "@/types";
import { api } from "@/services/api";
import { useAsync } from "@/hooks/useAsync";
import { useCatalog } from "@/hooks/useCatalog";
import { formatRelative } from "@/lib/date";
import { cn } from "@/lib/cn";
import { useAppState } from "@/store/AppState";
import { initials } from "./Sidebar";
import { Eyeball } from "@/components/landing/doodles";
import { WhatsNew } from "./WhatsNew";

const ICONS: Record<Activity["kind"], typeof Bell> = {
  job_discovered: Briefcase,
  application: Send,
  profile_updated: UserRound,
  company_checked: Building2,
};

export function Topbar() {
  const navigate = useNavigate();
  // Discover jobs has its own search box with filters; a second one above it only confuses
  const onJobs = useLocation().pathname === "/jobs";
  const { candidate, applications } = useAppState();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  // A first visit starts with nothing unread: history isn't news.
  const [readAt, setReadAt] = useState<number>(() => {
    const saved = localStorage.getItem("matrix.notif.readAt");
    if (saved) return Number(saved);
    const now = Date.now();
    localStorage.setItem("matrix.notif.readAt", String(now));
    return now;
  });
  const { data: activities = [] } = useAsync(api.listActivities, [applications]);
  const alertsState = useAsync(api.listNotifications, [applications]);
  const alerts = alertsState.data ?? [];
  const { catalog } = useCatalog();
  const ref = useRef<HTMLDivElement>(null);
  // New roles live in Discover Jobs; the bell is for news about the student.
  const personal = activities.filter((a) => a.kind !== "job_discovered");
  // the count is for news only: alerts MATRIX raised. Your own steps are listed, not counted as unread.
  const unread = alerts.filter((n) => !n.read).length;

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    navigate(q.trim() ? `/jobs?q=${encodeURIComponent(q.trim())}` : "/jobs");
  };

  const markRead = () => {
    const now = Date.now();
    setReadAt(now);
    localStorage.setItem("matrix.notif.readAt", String(now));
    if (alerts.some((n) => !n.read)) api.markNotificationsRead().then(alertsState.reload, () => {});
  };

  return (
    <header className="sticky top-0 z-30 px-3 pt-3 sm:px-5">
      <div className="mx-auto flex h-14 max-w-[1280px] items-center gap-3 rounded-2xl border border-ink-200/80 bg-white/75 pr-2 pl-3 shadow-lift backdrop-blur-xl sm:pl-4">
      {!onJobs && (
      <form onSubmit={submit} className="relative max-w-md flex-1" role="search">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-400" />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search jobs"
          aria-label="Search jobs"
          className="h-10 w-full rounded-xl border border-ink-200 bg-ink-50/70 pr-3 pl-9 text-[14px] transition placeholder:text-ink-400 focus:border-ink-400 focus:bg-white focus:ring-4 focus:ring-signal-100 focus:outline-none"
        />
      </form>
      )}

      <div className="ml-auto flex items-center gap-1.5">
        {catalog && !catalog.hasLive && (
          <span className="hidden items-center gap-1.5 rounded-md border border-dashed border-amber-300 bg-amber-50 px-2 py-1 font-mono text-[12px] font-medium tracking-wide text-amber-800 uppercase sm:inline-flex">
            Demo mode
          </span>
        )}

        <WhatsNew />

        <div ref={ref} className="relative">
          <button
            onClick={() => setOpen((o) => !o)}
            className="relative rounded-xl p-2.5 text-ink-600 hover:bg-ink-100 hover:text-ink-950"
            aria-label={`Notifications${unread ? ` (${unread} unread)` : ""}`}
            aria-expanded={open}
          >
            <Bell className="size-[18px]" />
            {unread > 0 && (
              <span className="absolute top-1 right-1 grid min-w-4 place-items-center rounded-full bg-signal-500 px-1 text-[12px] font-bold text-ink-950">
                {unread}
              </span>
            )}
          </button>
          {open && (
            <div className="absolute right-0 mt-2 w-[min(360px,calc(100vw-2rem))] overflow-hidden rounded-xl border border-ink-200 bg-white shadow-float animate-fade-up">
              <div className="flex items-center justify-between border-b border-ink-100 px-4 py-3">
                <p className="text-sm font-semibold text-ink-950">Notifications</p>
                <button onClick={markRead} className="text-[12px] font-medium text-ink-500 hover:text-ink-900" disabled={!unread}>
                  Mark all read
                </button>
              </div>
              <ul className="max-h-96 overflow-y-auto scrollbar-thin">
                {alerts.length > 0 && (
                  <li className="bg-ink-50/70 px-4 pt-2.5 pb-1.5 font-mono text-[12px] font-semibold tracking-wider text-ink-500 uppercase">
                    Job alerts
                  </li>
                )}
                {alerts.map((n) => (
                  <li key={`n-${n.id}`}>
                    <Link
                      to={n.jobId ? `/jobs/${n.jobId}` : "/jobs"}
                      onClick={() => setOpen(false)}
                      className={cn("flex gap-3 px-4 py-3 transition hover:bg-ink-50", !n.read && "bg-signal-50/40")}
                    >
                      <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-md border border-signal-200 bg-signal-50 text-signal-700">
                        <BellRing className="size-3.5" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-[13px] font-medium text-ink-900">{n.title}</span>
                        <span className="block truncate text-[13px] text-ink-500">{n.body}</span>
                      </span>
                      <span className="shrink-0 text-[12px] text-ink-400">{formatRelative(n.createdAt)}</span>
                    </Link>
                  </li>
                ))}
                {alerts.length === 0 && personal.length === 0 && (
                  <li className="px-4 py-8 text-center text-[13px] text-ink-500">Nothing new. Job alerts and updates on your applications show up here.</li>
                )}
                {alerts.length > 0 && personal.length > 0 && (
                  <li className="bg-ink-50/70 px-4 pt-2.5 pb-1.5 font-mono text-[12px] font-semibold tracking-wider text-ink-500 uppercase">
                    Recent activity
                  </li>
                )}
                {personal.map((a) => {
                  const Icon = ICONS[a.kind];
                  const fresh = new Date(a.at).getTime() > readAt;
                  const to = a.jobId ? `/jobs/${a.jobId}` : a.companyId ? `/companies/${a.companyId}` : "/profile";
                  return (
                    <li key={a.id}>
                      <Link
                        to={to}
                        onClick={() => setOpen(false)}
                        className={cn("flex gap-3 px-4 py-3 transition hover:bg-ink-50", fresh && "bg-signal-50/40")}
                      >
                        <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-md border border-ink-200 bg-white text-ink-500">
                          <Icon className="size-3.5" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-[13px] font-medium text-ink-900">{a.title}</span>
                          <span className="block truncate text-[13px] text-ink-500">{a.description}</span>
                        </span>
                        <span className="shrink-0 text-[12px] text-ink-400">{formatRelative(a.at)}</span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>

        <Link
          to="/assistant"
          className="ml-1 hidden h-10 items-center gap-2 rounded-xl bg-ink-950 pr-3.5 pl-1.5 text-[14px] font-medium text-white shadow-[0_0_0_1px_#0a0d12,0_8px_18px_-6px_rgb(10_13_18/0.65),inset_0_1px_0_rgb(255_255_255/0.2)] transition hover:-translate-y-px hover:bg-ink-800 sm:inline-flex"
        >
          <Eyeball size={26} blinkDelay={3} />
          Ask MATRIX
        </Link>
        <Link
          to="/profile"
          className="ml-1 grid size-9 place-items-center rounded-full bg-ink-950 text-[12px] font-semibold text-white ring-2 ring-white transition hover:ring-signal-300"
          aria-label="Your profile"
        >
          {initials(candidate.fullName)}
        </Link>
      </div>
      </div>
    </header>
  );
}
