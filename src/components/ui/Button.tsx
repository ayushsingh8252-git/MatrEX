import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { Link } from "react-router";
import { cn } from "@/lib/cn";

type Variant = "primary" | "signal" | "secondary" | "ghost" | "link" | "danger";
type Size = "sm" | "md" | "lg";

const base =
  "inline-flex items-center justify-center gap-2 whitespace-nowrap font-medium transition-all duration-150 disabled:opacity-50 disabled:pointer-events-none select-none";

const variants: Record<Variant, string> = {
  primary:
    "bg-ink-950 text-white hover:bg-ink-800 shadow-[inset_0_1px_0_rgb(255_255_255/0.12),0_1px_2px_rgb(10_13_18/0.2)]",
  signal:
    "bg-signal-500 text-ink-950 hover:bg-signal-400 shadow-[inset_0_1px_0_rgb(255_255_255/0.35),0_1px_2px_rgb(10_13_18/0.15)]",
  secondary: "bg-white text-ink-900 border border-ink-200 hover:border-ink-300 hover:bg-ink-50 shadow-card",
  ghost: "text-ink-600 hover:text-ink-950 hover:bg-ink-100",
  link: "text-ink-900 underline-offset-4 hover:underline px-0! h-auto!",
  danger: "bg-white text-red-600 border border-red-200 hover:bg-red-50",
};

const sizes: Record<Size, string> = {
  sm: "h-8 px-3 text-[13px] rounded-md",
  md: "h-10 px-4 text-sm rounded-lg",
  lg: "h-12 px-5 text-[15px] rounded-lg",
};

interface CommonProps {
  variant?: Variant;
  size?: Size;
  className?: string;
  children?: ReactNode;
  leftIcon?: ReactNode;
  rightIcon?: ReactNode;
}

type ButtonProps = CommonProps & ButtonHTMLAttributes<HTMLButtonElement>;

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "primary", size = "md", className, children, leftIcon, rightIcon, type = "button", ...rest },
  ref,
) {
  return (
    <button ref={ref} type={type} className={cn(base, variants[variant], sizes[size], className)} {...rest}>
      {leftIcon}
      {children}
      {rightIcon}
    </button>
  );
});

/** Internal navigation styled as a button. */
export function ButtonLink({
  to,
  variant = "primary",
  size = "md",
  className,
  children,
  leftIcon,
  rightIcon,
}: CommonProps & { to: string }) {
  return (
    <Link to={to} className={cn(base, variants[variant], sizes[size], className)}>
      {leftIcon}
      {children}
      {rightIcon}
    </Link>
  );
}

/** External link styled as a button — always opens in a new tab. */
export function ButtonAnchor({
  href,
  variant = "secondary",
  size = "md",
  className,
  children,
  leftIcon,
  rightIcon,
}: CommonProps & { href: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={cn(base, variants[variant], sizes[size], className)}
    >
      {leftIcon}
      {children}
      {rightIcon}
    </a>
  );
}
