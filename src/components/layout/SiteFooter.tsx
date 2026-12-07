import { Link } from "react-router";
import { Logo } from "@/components/ui/Logo";

const COLUMNS = [
  {
    title: "Product",
    links: [
      { label: "Discover Jobs", to: "/jobs" },
      { label: "Company Directory", to: "/companies" },
      { label: "Application Tracker", to: "/applications" },
      { label: "AI Assistant", to: "/assistant" },
    ],
  },
  {
    title: "Candidates",
    links: [
      { label: "Create profile", to: "/login?mode=signup" },
      { label: "Upload resume", to: "/profile" },
      { label: "Dashboard", to: "/dashboard" },
      { label: "Settings", to: "/settings" },
    ],
  },
  {
    title: "MATRIX",
    links: [
      { label: "How it works", to: "/#how-it-works" },
      { label: "Agent roadmap", to: "/#agents" },
      { label: "Why MATRIX", to: "/#why" },
      { label: "Login", to: "/login" },
    ],
  },
];

export function SiteFooter() {
  return (
    <footer className="border-t border-ink-200 bg-white">
      <div className="mx-auto max-w-7xl px-5 py-14 sm:px-8">
        <div className="grid grid-cols-1 gap-10 md:grid-cols-[1.4fr_repeat(3,1fr)]">
          <div className="max-w-xs">
            <Logo />
            <p className="mt-4 text-sm leading-relaxed text-ink-500">
              Company-centric job discovery. Fresh openings from official career pages, matched to your profile.
            </p>
            <p className="mt-4 inline-flex items-center gap-2 rounded-md border border-ink-200 bg-ink-50 px-2.5 py-1 font-mono text-[11px] tracking-wide text-ink-600">
              <span className="size-1.5 rounded-full bg-signal-500 animate-pulse-dot" />
              Now covering Gujarat: Ahmedabad, Vadodara, Gandhinagar, Surat, Rajkot
            </p>
          </div>
          {COLUMNS.map((col) => (
            <div key={col.title}>
              <h4 className="font-mono text-[11px] tracking-[0.14em] text-ink-400 uppercase">{col.title}</h4>
              <ul className="mt-4 space-y-2.5">
                {col.links.map((l) => (
                  <li key={l.label}>
                    <Link to={l.to} className="text-sm text-ink-600 transition hover:text-ink-950">
                      {l.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <div className="mt-12 flex flex-col gap-3 border-t border-ink-100 pt-6 text-[12.5px] text-ink-500 md:flex-row md:items-center md:justify-between">
          <p>© {new Date().getFullYear()} MATRIX. Phase 1 preview — job listings shown are demo data.</p>
          <p>MATRIX does not guarantee employment or recruiter responses.</p>
        </div>
      </div>
    </footer>
  );
}
