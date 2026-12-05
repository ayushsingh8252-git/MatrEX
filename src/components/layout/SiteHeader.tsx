import { useEffect, useState } from "react";
import { Link, NavLink } from "react-router";
import { ArrowRight, Menu, X } from "lucide-react";
import { Logo } from "@/components/ui/Logo";
import { ButtonLink } from "@/components/ui/Button";
import { cn } from "@/lib/cn";

const NAV = [
  { label: "Discover Jobs", to: "/jobs" },
  { label: "How It Works", to: "/#how-it-works" },
  { label: "Companies", to: "/companies" },
  { label: "Pricing", to: "/#pricing" },
];

export function SiteHeader() {
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <header
      className={cn(
        "sticky top-0 z-40 transition-all duration-300",
        scrolled ? "border-b border-ink-200/70 bg-paper/[0.97] backdrop-blur-xl" : "border-b border-transparent bg-transparent",
      )}
    >
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-5 sm:px-8">
        <Logo />
        <nav className="hidden items-center gap-1 md:flex" aria-label="Main">
          {NAV.map((n) => (
            <NavLink
              key={n.label}
              to={n.to}
              className="rounded-md px-3 py-2 text-[14px] text-ink-600 transition hover:bg-ink-100/70 hover:text-ink-950"
            >
              {n.label}
            </NavLink>
          ))}
        </nav>
        <div className="hidden items-center gap-2 md:flex">
          <Link to="/login" className="rounded-md px-3 py-2 text-[14px] font-medium text-ink-700 hover:text-ink-950">
            Login
          </Link>
          <ButtonLink to="/login?mode=signup" size="sm" className="h-9 px-3.5" rightIcon={<ArrowRight className="size-3.5" />}>
            Get Started
          </ButtonLink>
        </div>
        <button
          className="rounded-md p-2 text-ink-700 hover:bg-ink-100 md:hidden"
          onClick={() => setOpen((o) => !o)}
          aria-label={open ? "Close menu" : "Open menu"}
          aria-expanded={open}
        >
          {open ? <X className="size-5" /> : <Menu className="size-5" />}
        </button>
      </div>

      {open && (
        <div className="border-t border-ink-200 bg-paper px-5 pt-2 pb-5 md:hidden animate-fade-up">
          <nav className="flex flex-col" aria-label="Mobile">
            {NAV.map((n) => (
              <Link key={n.label} to={n.to} onClick={() => setOpen(false)} className="border-b border-ink-100 py-3 text-[15px] text-ink-800">
                {n.label}
              </Link>
            ))}
          </nav>
          <div className="mt-4 grid grid-cols-2 gap-2">
            <ButtonLink to="/login" variant="secondary">Login</ButtonLink>
            <ButtonLink to="/login?mode=signup">Get Started</ButtonLink>
          </div>
        </div>
      )}
    </header>
  );
}
