import { useEffect, useState } from "react";
import { Outlet, useLocation, useSearchParams } from "react-router";
import { Sidebar } from "./Sidebar";
import { Topbar } from "./Topbar";
import { DisplayTitle, Kicker, PaperBackdrop } from "@/components/ui/Paper";
import { useAppState } from "@/store/AppState";

export function AppLayout() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const { pathname } = useLocation();
  useEffect(() => setMobileOpen(false), [pathname]);
  useGoogleWelcome();

  return (
    <div className="relative isolate min-h-dvh bg-paper">
      <PaperBackdrop fixed />
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-64 border-r border-ink-200/70 bg-paper/80 backdrop-blur-xl lg:block">
        <Sidebar />
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-ink-950/40" onClick={() => setMobileOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-72 border-r border-ink-200 bg-paper shadow-float animate-fade-up">
            <Sidebar onNavigate={() => setMobileOpen(false)} onClose={() => setMobileOpen(false)} />
          </aside>
        </div>
      )}

      <div className="lg:pl-64">
        <Topbar onMenu={() => setMobileOpen(true)} />
        <main className="mx-auto max-w-[1280px] px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
}

/** After Sign in with Google the server adds ?google=new (a new account)
 * or ?google=linked (an existing account now signs in with Google). */
function useGoogleWelcome() {
  const [params, setParams] = useSearchParams();
  const { notify } = useAppState();
  const flag = params.get("google");
  useEffect(() => {
    if (!flag) return;
    if (flag === "new") {
      notify({ tone: "success", title: "Welcome to MATRIX", description: "Signed up with Google. Add your resume and skills to get accurate match scores." });
    } else if (flag === "linked") {
      notify({ tone: "success", title: "Google is now linked", description: "This account now signs in with Google only; its password was removed." });
    }
    const rest = new URLSearchParams(params);
    rest.delete("google");
    setParams(rest, { replace: true });
  }, [flag, notify, params, setParams]);
}

/** The eyebrow each section shows when a page doesn't set its own. */
const KICKERS: [string, string][] = [
  ["/dashboard", "Overview"],
  ["/jobs", "Fresh from career pages"],
  ["/companies", "The directory"],
  ["/reach-out", "People to contact"],
  ["/applications", "Your pipeline"],
  ["/apply-anywhere", "Any job, any site"],
  ["/profile", "Your profile"],
  ["/assistant", "Ask MATRIX"],
  ["/settings", "Preferences"],
];

/** Standard page header: coral eyebrow, serif title, as on the landing page. */
export function PageHeader({
  title,
  description,
  actions,
  eyebrow,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  eyebrow?: React.ReactNode;
}) {
  const { pathname } = useLocation();
  const kicker = eyebrow ?? KICKERS.find(([p]) => pathname.startsWith(p))?.[1];
  return (
    <div className="mb-7 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {kicker && <div className="mb-3">{typeof kicker === "string" ? <Kicker>{kicker}</Kicker> : kicker}</div>}
        <DisplayTitle>{title}</DisplayTitle>
        {description && <p className="mt-2.5 max-w-2xl text-[15px] leading-relaxed text-pretty text-ink-500">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
