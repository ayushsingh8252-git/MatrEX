import { Link, NavLink, useLocation, useNavigate } from "react-router";
import { Bot, Building2, FileText, KanbanSquare, LayoutGrid, Link2, LogOut, MessageSquareText, Search, Settings, Users, X } from "lucide-react";
import { Logo } from "@/components/ui/Logo";
import { ProgressBar } from "@/components/ui/Feedback";
import { useAppState } from "@/store/AppState";
import { profileCompletion } from "@/lib/matching";
import { cn } from "@/lib/cn";

/** In the order a student uses them: find, apply, track, then the tools. */
export const APP_NAV = [
  { label: "Overview", to: "/dashboard", icon: LayoutGrid },
  { label: "Discover Jobs", to: "/jobs", icon: Search },
  { label: "My Applications", to: "/applications", icon: KanbanSquare },
  { label: "Resume & Profile", to: "/profile", icon: FileText },
  { label: "Apply Anywhere", to: "/apply-anywhere", icon: Link2, tools: true },
  { label: "Companies", to: "/companies", icon: Building2, tools: true },
  { label: "Reach Out", to: "/reach-out", icon: Users, tools: true },
  { label: "AI Assistant", to: "/assistant", icon: Bot, tools: true },
  { label: "Settings", to: "/settings", icon: Settings, tools: true },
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
        {APP_NAV.map(({ label, to, icon: Icon, tools }, i) => (
          <div key={to}>
          {tools && !APP_NAV[i - 1]?.tools && <p className="px-3 pt-4 pb-1.5 text-[12px] font-medium text-ink-500">Tools</p>}
          <NavLink
            key={to}
            to={to}
            onClick={onNavigate}
            className={({ isActive }) =>
              cn(
                "group flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-[14px] font-medium transition",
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
                      "rounded px-1.5 text-[12px] tabular-nums",
                      isActive ? "bg-white/15 text-white" : "bg-amber-100 text-amber-800",
                    )}
                  >
                    {pending}
                  </span>
                )}
              </>
            )}
          </NavLink>
          </div>
        ))}
        <Link
          to="/settings#feedback"
          state={{ from: pathname }}
          onClick={onNavigate}
          className="group flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-[14px] font-medium text-ink-600 transition hover:bg-white hover:text-ink-950 hover:shadow-card"
        >
          <MessageSquareText className="size-4 text-ink-400 group-hover:text-ink-700" />
          <span className="flex-1">Send feedback</span>
          <span className="rounded bg-amber-100 px-1.5 font-mono text-[12px] font-semibold tracking-wide text-amber-800 uppercase">Beta</span>
        </Link>
      </nav>

      <div className="m-3 rounded-2xl border border-ink-200 bg-white p-3.5 shadow-card">
        <div className="flex items-center gap-2.5">
          <div className="grid size-8 place-items-center rounded-full bg-ink-950 text-[12px] font-semibold text-white">
            {initials(candidate.fullName)}
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[13px] font-semibold text-ink-950">{candidate.fullName || "Your name"}</p>
            <p className="truncate text-[12px] text-ink-500">{candidate.currentRole || "Add your role"}</p>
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
        {percent < 100 && (
          <Link to="/profile" onClick={onNavigate} className="mt-3 block rounded-lg focus-visible:ring-2 focus-visible:ring-ink-950">
            <span className="flex items-center justify-between text-[12px] text-ink-500">
              <span>Profile {percent}% complete</span>
              <span className="font-medium text-ink-900">Finish</span>
            </span>
            <ProgressBar value={percent} className="mt-1.5" />
          </Link>
        )}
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
