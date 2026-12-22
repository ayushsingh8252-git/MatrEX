import { lazy, Suspense } from "react";
import { Route, Routes } from "react-router";
import { RequireAuth } from "@/components/layout/RequireAuth";
import { MarketingLayout } from "@/components/layout/MarketingLayout";
import { AppLayout } from "@/components/layout/AppLayout";
import { ScrollManager } from "@/components/layout/ScrollManager";
import { Toaster } from "@/components/ui/Toaster";
import Landing from "@/pages/Landing";

// App pages are code-split so the landing page stays light.
const Dashboard = lazy(() => import("@/pages/Dashboard"));
const Jobs = lazy(() => import("@/pages/Jobs"));
const JobDetail = lazy(() => import("@/pages/JobDetail"));
const AgentRun = lazy(() => import("@/pages/AgentRun"));
const ApplyAnywhere = lazy(() => import("@/pages/ApplyAnywhere"));
const Companies = lazy(() => import("@/pages/Companies"));
const CompanyDetail = lazy(() => import("@/pages/CompanyDetail"));
const Applications = lazy(() => import("@/pages/Applications"));
const Profile = lazy(() => import("@/pages/Profile"));
const Assistant = lazy(() => import("@/pages/Assistant"));
const Settings = lazy(() => import("@/pages/Settings"));
const Login = lazy(() => import("@/pages/Login"));
const NotFound = lazy(() => import("@/pages/NotFound"));
const RemoveContact = lazy(() => import("@/pages/RemoveContact"));
const Privacy = lazy(() => import("@/pages/Privacy"));
const ReachOut = lazy(() => import("@/pages/ReachOut"));

function PageFallback() {
  return (
    <div className="flex min-h-[40vh] items-center justify-center" role="status" aria-label="Loading">
      <span className="size-5 animate-spin rounded-full border-2 border-ink-200 border-t-ink-900" />
    </div>
  );
}

export default function App() {
  return (
    <>
      <ScrollManager />
      <Suspense fallback={<PageFallback />}>
        <Routes>
          <Route element={<MarketingLayout />}>
            <Route index element={<Landing />} />
          </Route>
          <Route element={<RequireAuth><AppLayout /></RequireAuth>}>
            <Route path="dashboard" element={<Dashboard />} />
            <Route path="jobs" element={<Jobs />} />
            <Route path="jobs/:id" element={<JobDetail />} />
            <Route path="companies" element={<Companies />} />
            <Route path="companies/:id" element={<CompanyDetail />} />
            <Route path="reach-out" element={<ReachOut />} />
            <Route path="applications" element={<Applications />} />
            <Route path="apply-anywhere" element={<ApplyAnywhere />} />
            <Route path="agent/:runId" element={<AgentRun />} />
            <Route path="profile" element={<Profile />} />
            <Route path="assistant" element={<Assistant />} />
            <Route path="settings" element={<Settings />} />
          </Route>
          <Route path="login" element={<Login />} />
          <Route path="remove-contact" element={<RemoveContact />} />
          <Route path="privacy" element={<Privacy />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </Suspense>
      <Toaster />
    </>
  );
}
