import { useEffect, useState } from "react";
import { Link, NavLink } from "react-router";
import { ArrowRight, Menu, X } from "lucide-react";
import { Logo } from "@/components/ui/Logo";
import { ButtonLink } from "@/components/ui/Button";
import { Eyeball } from "@/components/landing/doodles";
import { cn } from "@/lib/cn";

const NAV = [
  { label: "Discover Jobs", to: "/jobs" },
  { label: "How It Works", to: "/#how-it-works" },
  { label: "Companies", to: "/companies" },
  { label: "Roadmap", to: "/#agents" },
];

export function SiteHeader() {
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <header className="sticky top-0 z-40 px-3 pt-3 sm:px-5">
      <div
        className={cn(
          "mx-auto max-w-7xl rounded-2xl border transition-all duration-300",
          scrolled || open
            ? "border-ink-200 bg-white/90 shadow-lift backdrop-blur-xl"
            : "border-ink-200/60 bg-ink-100/60 backdrop-blur",
        )}
      >
        <div className="flex h-14 items-center justify-between pr-2 pl-4 sm:h-16 sm:pr-3 sm:pl-5">
          <Logo />
          <nav className="hidden items-center gap-0.5 md:flex" aria-label="Main">
            {NAV.map((n) => (
              <NavLink
                key={n.label}
                to={n.to}
                className="rounded-lg px-3 py-2 text-[14px] text-ink-600 transition hover:bg-white hover:text-ink-950"
              >
                {n.label}
              </NavLink>
            ))}
          </nav>
          <div className="hidden items-center gap-2 md:flex">
            <Link
              to="/login"
              className="inline-flex h-10 items-center rounded-xl border border-ink-200 bg-white px-4 text-[14px] font-medium text-ink-800 shadow-card transition hover:border-ink-300 hover:text-ink-950"
            >
              Login
            </Link>
            <Link
              to="/login?mode=signup"
              className="group inline-flex h-10 items-center gap-2 rounded-xl bg-ink-950 pr-4 pl-2 text-[14px] font-medium text-white shadow-[0_0_0_1px_#0a0d12,0_8px_18px_-6px_rgb(10_13_18/0.65),inset_0_1px_0_rgb(255_255_255/0.2)] transition hover:-translate-y-px hover:bg-ink-800"
            >
              <Eyeball size={24} blinkDelay={3} />
              Get Started
            </Link>
          </div>
          <button
            className="rounded-lg p-2 text-ink-700 hover:bg-white md:hidden"
            onClick={() => setOpen((o) => !o)}
            aria-label={open ? "Close menu" : "Open menu"}
            aria-expanded={open}
          >
            {open ? <X className="size-5" /> : <Menu className="size-5" />}
          </button>
        </div>

        {open && (
          <div className="border-t border-ink-200 px-4 pt-1 pb-4 md:hidden animate-fade-up">
            <nav className="flex flex-col" aria-label="Mobile">
              {NAV.map((n) => (
                <Link key={n.label} to={n.to} onClick={() => setOpen(false)} className="border-b border-ink-100 py-3 text-[15px] text-ink-800">
                  {n.label}
                </Link>
              ))}
            </nav>
            <div className="mt-4 grid grid-cols-2 gap-2">
              <ButtonLink to="/login" variant="secondary">
                Login
              </ButtonLink>
              <ButtonLink to="/login?mode=signup" rightIcon={<ArrowRight className="size-4" />}>
                Get Started
              </ButtonLink>
            </div>
          </div>
        )}
      </div>
    </header>
  );
}
