import { Link, NavLink, useLocation, useNavigate } from "react-router";
import { Bot, Building2, FileText, KanbanSquare, LayoutGrid, Link2, LogOut, MessageSquareText, Search, Settings, Users, X } from "lucide-react";
import { Logo } from "@/components/ui/Logo";
import { ProgressBar } from "@/components/ui/Feedback";
import { useAppState } from "@/store/AppState";
import { profileCompletion } from "@/lib/matching";
import { cn } from "@/lib/cn";

export const APP_NAV = [
  { label: "Overview", to: "/dashboard", icon: LayoutGrid },
  { label: "Discover Jobs", to: "/jobs", icon: Search },
  { label: "Apply Anywhere", to: "/apply-anywhere", icon: Link2 },
  { label: "Companies", to: "/companies", icon: Building2 },
  { label: "Reach Out", to: "/reach-out", icon: Users },
  { label: "My Applications", to: "/applications", icon: KanbanSquare },
  { label: "Resume", to: "/profile", icon: FileText },
  { label: "AI Assistant", to: "/assistant", icon: Bot },
  { label: "Settings", to: "/settings", icon: Settings },
];

export function Sidebar({ onNavigate, onClose }: { onNavigate?: () => void; onClose?: () => void }) {
  const { candidate, applications, logout } = useAppState();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { percent } = profileCompletion(candidate);
  const pending = applications.filter((a) => a.status === "Awaiting Approval").length;

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-16 items-center justify-between px-5">
        <Logo />
        {onClose && (
          <button onClick={onClose} className="rounded-md p-1.5 text-ink-500 hover:bg-ink-100" aria-label="Close navigation">
            <X className="size-4" />
          </button>
        )}
      </div>

      <nav className="flex-1 space-y-1 px-3 pt-3" aria-label="App">
        <p className="px-2.5 pb-2 font-mono text-[10px] font-semibold tracking-[0.36em] text-coral-500 uppercase">Workspace</p>
        {APP_NAV.map(({ label, to, icon: Icon }) => (
          <NavLink
            key={to}
            to={to}
            onClick={onNavigate}
            className={({ isActive }) =>
              cn(
                "group flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-[13.5px] font-medium transition",
                isActive
                  ? "bg-ink-950 text-white shadow-[0_0_0_1px_#0a0d12,0_8px_18px_-8px_rgb(10_13_18/0.6),inset_0_1px_0_rgb(255_255_255/0.18)]"
                  : "text-ink-600 hover:bg-white hover:text-ink-950 hover:shadow-card",
              )
            }
          >
            {({ isActive }) => (
              <>
                <Icon className={cn("size-4", isActive ? "text-signal-400" : "text-ink-400 group-hover:text-ink-700")} />
                <span className="flex-1">{label}</span>
                {label === "My Applications" && pending > 0 && (
                  <span
                    className={cn(
                      "rounded px-1.5 text-[11px] tabular-nums",
                      isActive ? "bg-white/15 text-white" : "bg-amber-100 text-amber-800",
                    )}
                  >
                    {pending}
                  </span>
                )}
                {label === "AI Assistant" && (
                  <span className={cn("rounded px-1.5 font-mono text-[9.5px] font-semibold tracking-wide uppercase", isActive ? "bg-signal-400 text-ink-950" : "bg-signal-100 text-signal-800")}>
                    New
                  </span>
                )}
              </>
            )}
          </NavLink>
        ))}
        <Link
          to="/settings#feedback"
          state={{ from: pathname }}
          onClick={onNavigate}
          className="group flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-[13.5px] font-medium text-ink-600 transition hover:bg-white hover:text-ink-950 hover:shadow-card"
        >
          <MessageSquareText className="size-4 text-ink-400 group-hover:text-ink-700" />
          <span className="flex-1">Send feedback</span>
          <span className="rounded bg-amber-100 px-1.5 font-mono text-[9.5px] font-semibold tracking-wide text-amber-800 uppercase">Beta</span>
        </Link>
      </nav>

      <div className="m-3 rounded-2xl border-2 border-ink-950 bg-white p-3.5 shadow-[4px_4px_0_rgb(10_13_18)]">
        <div className="flex items-center gap-2.5">
          <div className="grid size-8 place-items-center rounded-full bg-ink-950 text-[11px] font-semibold text-white">
            {initials(candidate.fullName)}
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[13px] font-semibold text-ink-950">{candidate.fullName || "Your name"}</p>
            <p className="truncate text-[11.5px] text-ink-500">{candidate.currentRole || "Add your role"}</p>
          </div>
          <button
            onClick={() => logout(() => navigate("/", { replace: true }))}
            className="rounded-md p-1.5 text-ink-400 transition hover:bg-ink-100 hover:text-ink-900"
            aria-label="Log out"
            title="Log out"
          >
            <LogOut className="size-4" />
          </button>
        </div>
        <div className="mt-3 flex items-center justify-between text-[11.5px] text-ink-500">
          <span>Profile strength</span>
          <span className="font-semibold text-ink-900 tabular-nums">{percent}%</span>
        </div>
        <ProgressBar value={percent} className="mt-1.5" />
      </div>
    </div>
  );
}

export function initials(name: string) {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase())
      .join("") || "?"
  );
}
