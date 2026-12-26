import { useEffect, useState } from "react";
import { Outlet, useLocation, useSearchParams } from "react-router";
import { MobileTabBar } from "./MobileTabBar";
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
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[60] focus:rounded-lg focus:bg-ink-950 focus:px-4 focus:py-2 focus:text-white">
        Skip to content
      </a>
      <PaperBackdrop fixed />
      <aside aria-label="Main navigation" className="fixed inset-y-0 left-0 z-40 hidden w-64 border-r border-ink-200/70 bg-paper/80 backdrop-blur-xl lg:block">
        <Sidebar />
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-ink-950/40" onClick={() => setMobileOpen(false)} />
          <aside aria-label="Menu" className="absolute inset-y-0 left-0 w-72 border-r border-ink-200 bg-paper shadow-float animate-fade-up">
            <Sidebar onNavigate={() => setMobileOpen(false)} onClose={() => setMobileOpen(false)} />
          </aside>
        </div>
      )}

      <div className="lg:pl-64">
        <Topbar />
        <main id="main" className="mx-auto max-w-[1280px] px-4 pt-5 pb-28 sm:px-6 lg:px-8 lg:py-8">
          <Outlet />
        </main>
      </div>
      <MobileTabBar onMore={() => setMobileOpen(true)} />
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

/** Standard page header: a serif title, one line of description, actions on the right. */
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
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {eyebrow && <div className="mb-2">{typeof eyebrow === "string" ? <Kicker>{eyebrow}</Kicker> : eyebrow}</div>}
        <DisplayTitle className="text-[2rem] sm:text-[2.4rem]">{title}</DisplayTitle>
        {description && <p className="mt-1.5 max-w-2xl text-[15px] leading-relaxed text-pretty text-ink-500">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
