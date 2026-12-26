import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import {
  integrityBadgeText,
  integrityReasons,
  integrityTitle,
  showIntegrityBadge,
  type IntegrityCode,
} from "./integrity";

/**
 * Neutral outline badge naming the review hint(s): "Nên đọc kỹ: {lý do}" for one kind,
 * "Nên đọc kỹ CV ({n} chỗ)" for several. Nothing when there are none. With `onOpen` it is
 * a button that opens the "Kiểm tra CV" tab.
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
      {integrityBadgeText(summary.count, summary.codes)}
      {summary.codes.length > 1 && (
        <span className="sr-only">: {integrityReasons(summary.codes)}</span>
      )}
    </>
  );
  const title = integrityTitle(summary.codes);
  if (onOpen)
    return (
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="integrity-badge max-w-full text-start whitespace-normal"
        title={title}
        onClick={onOpen}
      >
        {content}
      </Button>
    );
  return (
    <Badge
      variant="outline"
      className="integrity-badge whitespace-normal border-[var(--control-border)] text-foreground"
      title={title}
    >
      {content}
    </Badge>
  );
}
