import type { Company } from "@/types";
import { cn } from "@/lib/cn";

const sizes = {
  sm: "size-8 text-[10px] rounded-md",
  md: "size-10 text-[12px] rounded-lg",
  lg: "size-14 text-base rounded-xl",
  xl: "size-20 text-xl rounded-2xl",
};

/** Brand-initials tile. We intentionally don't hotlink third-party logos. */
export function CompanyLogo({
  company,
  size = "md",
  className,
}: {
  company: Pick<Company, "initials" | "tint" | "name">;
  size?: keyof typeof sizes;
  className?: string;
}) {
  return (
    <div
      aria-label={`${company.name} logo`}
      role="img"
      className={cn(
        "relative grid shrink-0 place-items-center overflow-hidden font-semibold tracking-tight text-white",
        sizes[size],
        className,
      )}
      style={{ backgroundColor: company.tint }}
    >
      <span className="absolute inset-0 bg-gradient-to-br from-white/20 via-transparent to-black/20" />
      <span className="relative">{company.initials}</span>
    </div>
  );
}
