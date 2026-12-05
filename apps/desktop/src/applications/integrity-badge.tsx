import { Badge } from "@cv/ui/reference/components/ui/badge";
import {
  integrityBadgeText,
  integrityLabel,
  integrityTitle,
  showIntegrityBadge,
  type IntegrityCode,
} from "./integrity";

/**
 * "Cần xem lại CV (n)": a neutral outline badge naming the kinds of review hints. Nothing
 * when there are none. With `onOpen` it is a button that opens the "Kiểm tra CV" tab. The
 * kinds are in the title and, for screen readers, after the visible text.
 */
export function IntegrityBadge({
  summary,
  onOpen,
}: {
  summary:
    { count: number; codes: readonly IntegrityCode[] } | null | undefined;
  onOpen?: (() => void) | undefined;
}) {
  if (!showIntegrityBadge(summary)) return null;
  const content = (
    <>
      {integrityBadgeText(summary.count)}
      <span className="sr-only">
        : {summary.codes.map(integrityLabel).join("; ")}
      </span>
    </>
  );
  const title = integrityTitle(summary.codes);
  if (onOpen)
    return (
      <Badge variant="outline" className="integrity-badge" asChild>
        <button type="button" title={title} onClick={onOpen}>
          {content}
        </button>
      </Badge>
    );
  return (
    <Badge variant="outline" className="integrity-badge" title={title}>
      {content}
    </Badge>
  );
}
