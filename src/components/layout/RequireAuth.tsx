import type { ReactNode } from "react";
import { Navigate, useLocation } from "react-router";
import { useAppState } from "@/store/AppState";

/** Gates the app workspace: waits for the session check, then redirects to /login if signed out. */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { authStatus } = useAppState();
  const location = useLocation();

  if (authStatus === "loading") {
    return (
      <div className="flex min-h-dvh items-center justify-center" role="status" aria-label="Loading your workspace">
        <span className="size-5 animate-spin rounded-full border-2 border-ink-200 border-t-ink-900" />
      </div>
    );
  }
  if (authStatus === "anonymous") {
    const next = location.pathname + location.search;
    return <Navigate to={`/login?next=${encodeURIComponent(next)}`} replace />;
  }
  return <>{children}</>;
}
