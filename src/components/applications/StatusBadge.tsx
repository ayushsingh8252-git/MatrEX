import type { ApplicationStatus } from "@/types";
import { Badge, type BadgeTone } from "@/components/ui/Badge";

export const STATUS_TONE: Record<ApplicationStatus, BadgeTone> = {
  Prepared: "neutral",
  "Awaiting Approval": "amber",
  Submitted: "sky",
  "Under Review": "sky",
  Interview: "signal",
  Offer: "ink",
  Rejected: "red",
};

export function StatusBadge({ status }: { status: ApplicationStatus }) {
  return (
    <Badge tone={STATUS_TONE[status]} dot>
      {status}
    </Badge>
  );
}
