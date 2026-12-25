import { Badge } from "@cv/ui/components/ui/badge";
import { consentLeft } from "../format";
import { consentLabels, type ConsentState } from "./consent";

export function ConsentBadge({ record }: { record: ConsentState }) {
  const left =
    record.consent_status === "active"
      ? consentLeft(record.consent_expires_at, Date.now())
      : null;
  const variant =
    record.consent_status === "active"
      ? left?.ending
        ? "warning"
        : "success"
      : record.consent_status === "expired"
        ? "warning"
        : "destructive";

  return (
    <span className="inline-flex flex-col items-start gap-0.5">
      <Badge className="whitespace-nowrap" variant={variant}>
        {consentLabels[record.consent_status]}
      </Badge>
      {left && (
        <span className="text-xs text-muted-foreground tabular-nums">
          Đồng ý {left.text}
        </span>
      )}
    </span>
  );
}
