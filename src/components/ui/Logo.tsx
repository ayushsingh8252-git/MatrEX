import { Link } from "react-router";
import { cn } from "@/lib/cn";

/** MATRIX mark: a 3×3 grid with an "active" diagonal — discovery across a matrix of companies. */
export function LogoMark({ className, dark }: { className?: string; dark?: boolean }) {
  const on = "var(--color-signal-500)";
  const off = dark ? "rgb(255 255 255 / 0.18)" : "rgb(10 13 18 / 0.14)";
  const cells = [on, off, on, off, on, off, on, off, on];
  return (
    <svg viewBox="0 0 24 24" className={cn("size-6", className)} aria-hidden>
      {cells.map((fill, i) => (
        <rect key={i} x={(i % 3) * 8 + 1} y={Math.floor(i / 3) * 8 + 1} width="6" height="6" rx="1.5" fill={fill} />
      ))}
    </svg>
  );
}

export function Logo({ dark, className, to = "/" }: { dark?: boolean; className?: string; to?: string }) {
  return (
    <Link to={to} className={cn("group inline-flex items-center gap-2", className)} aria-label="MATRIX home">
      <LogoMark dark={dark} className="transition-transform duration-300 group-hover:rotate-90" />
      <span className={cn("text-[15px] font-semibold tracking-[0.18em]", dark ? "text-white" : "text-ink-950")}>
        MATRIX
      </span>
    </Link>
  );
}
