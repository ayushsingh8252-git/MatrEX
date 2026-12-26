import { NavLink } from "react-router";
import { FileText, KanbanSquare, LayoutGrid, Menu, Search } from "lucide-react";
import { useAppState } from "@/store/AppState";
import { cn } from "@/lib/cn";

const TABS = [
  { label: "Home", to: "/dashboard", icon: LayoutGrid },
  { label: "Jobs", to: "/jobs", icon: Search },
  { label: "Applications", to: "/applications", icon: KanbanSquare },
  { label: "Profile", to: "/profile", icon: FileText },
];

/** Phones and tablets: the four places a student goes most, one thumb away. "More" opens the full menu. */
export function MobileTabBar({ onMore }: { onMore: () => void }) {
  const { applications } = useAppState();
  const pending = applications.filter((a) => a.status === "Awaiting Approval").length;
  return (
    <nav
      aria-label="Quick navigation"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-ink-200 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl lg:hidden"
    >
      <ul className="mx-auto grid max-w-lg grid-cols-5">
        {TABS.map(({ label, to, icon: Icon }) => (
          <li key={to}>
            <NavLink
              to={to}
              className={({ isActive }) =>
                cn(
                  "relative flex h-16 flex-col items-center justify-center gap-1 text-[12px] font-medium transition",
                  isActive ? "text-ink-950" : "text-ink-500 hover:text-ink-900",
                )
              }
            >
              {({ isActive }) => (
                <>
                  {isActive && <span className="absolute top-0 h-0.5 w-8 rounded-full bg-ink-950" aria-hidden />}
                  <span className="relative">
                    <Icon className="size-5" strokeWidth={isActive ? 2.2 : 1.8} />
                    {label === "Applications" && pending > 0 && (
                      <span className="absolute -top-1.5 -right-2.5 grid min-w-[18px] place-items-center rounded-full bg-amber-500 px-1 text-[12px] leading-[18px] font-semibold text-ink-950">
                        {pending}
                      </span>
                    )}
                  </span>
                  {label}
                </>
              )}
            </NavLink>
          </li>
        ))}
        <li>
          <button
            type="button"
            onClick={onMore}
            className="flex h-16 w-full flex-col items-center justify-center gap-1 text-[12px] font-medium text-ink-500 transition hover:text-ink-900"
          >
            <Menu className="size-5" strokeWidth={1.8} />
            More
          </button>
        </li>
      </ul>
    </nav>
  );
}
