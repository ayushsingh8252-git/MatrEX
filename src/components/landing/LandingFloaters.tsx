import { useEffect, useState } from "react";
import { Link } from "react-router";
import { ArrowUp, X } from "lucide-react";
import { Eyeball } from "./doodles";

const DISMISS_KEY = "matrix.bubble.dismissed";

/**
 * Bottom-left assistant greeting (links to the assistant preview page) and
 * a bottom-right back-to-top button. Landing page only.
 */
export function LandingFloaters() {
  const [greet, setGreet] = useState(false);
  const [showTop, setShowTop] = useState(false);

  useEffect(() => {
    if (sessionStorage.getItem(DISMISS_KEY)) return;
    const show = window.setTimeout(() => setGreet(true), 2800);
    const hide = window.setTimeout(() => setGreet(false), 16000);
    return () => {
      window.clearTimeout(show);
      window.clearTimeout(hide);
    };
  }, []);

  useEffect(() => {
    const on = () => setShowTop(window.scrollY > 900);
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);

  const dismiss = () => {
    sessionStorage.setItem(DISMISS_KEY, "1");
    setGreet(false);
  };

  return (
    <>
      <div className="fixed bottom-4 left-4 z-40 flex items-end gap-2 sm:bottom-6 sm:left-6">
        <Link
          to="/assistant"
          aria-label="Open the MATRIX assistant preview"
          className="relative grid size-12 place-items-center rounded-full border-2 border-ink-950 bg-sun-300 shadow-[3px_3px_0_rgb(10_13_18)] transition hover:-translate-y-0.5 sm:size-14"
        >
          <Eyeball size={34} blinkDelay={4} />
          <span className="absolute -top-0.5 -right-0.5 size-3 rounded-full border-2 border-white bg-signal-500" />
        </Link>
        {greet && (
          <div className="relative mb-2 hidden max-w-[250px] rounded-2xl rounded-bl-sm border border-ink-200 bg-white py-3 pr-8 pl-3.5 text-[13px] shadow-lift sm:block animate-hero-in">
            <p className="font-medium text-ink-900">Hi! I'm the MATRIX assistant.</p>
            <p className="mt-0.5 text-ink-500">
              I'm still in preview —{" "}
              <Link to="/assistant" className="font-medium text-signal-700 underline-offset-2 hover:underline">
                see what I'll do
              </Link>
              .
            </p>
            <button
              onClick={dismiss}
              aria-label="Dismiss assistant greeting"
              className="absolute top-2 right-2 rounded p-0.5 text-ink-400 hover:bg-ink-100 hover:text-ink-700"
            >
              <X className="size-3.5" />
            </button>
          </div>
        )}
      </div>

      <button
        onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
        aria-label="Back to top"
        className={`fixed right-4 bottom-4 z-40 grid size-11 place-items-center rounded-full bg-ink-950 text-white shadow-float ring-1 ring-white/25 transition duration-300 hover:-translate-y-0.5 sm:right-6 sm:bottom-6 ${
          showTop ? "opacity-100" : "pointer-events-none translate-y-3 opacity-0"
        }`}
        tabIndex={showTop ? 0 : -1}
      >
        <ArrowUp className="size-4" />
      </button>
    </>
  );
}
