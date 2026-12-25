import { Badge } from "@cv/ui/components/ui/badge";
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
      <Badge
        variant="outline"
        className="integrity-badge h-auto min-h-11 max-w-full cursor-pointer rounded-[var(--radius)] border-[var(--control-border)] px-3 py-2 text-start whitespace-normal text-foreground hover:bg-accent hover:text-accent-foreground"
        asChild
      >
        <button type="button" title={title} onClick={onOpen}>
          {content}
        </button>
      </Badge>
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
