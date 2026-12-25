import { Button } from "@cv/ui/components/ui/button";

/** How many rows the page holds, and the paging buttons when there is another page. */
export function ListPager({
  count,
  noun,
  hasPrevious,
  hasNext,
  loading,
  onFirst,
  onPrevious,
  onNext,
}: {
  count: number;
  noun: string;
  hasPrevious: boolean;
  hasNext: boolean;
  loading: boolean;
  onFirst?: () => void;
  onPrevious: () => void;
  onNext: () => void;
}) {
  const paged = hasPrevious || hasNext;
  return (
    <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
      <span className="mr-auto text-sm text-muted-foreground tabular-nums">
        {count} {noun}
        {paged && " trong trang này"}
      </span>
      {paged && (
        <>
          {onFirst && (
            <Button
              variant="outline"
              disabled={!hasPrevious || loading}
              onClick={onFirst}
            >
              Về trang đầu
            </Button>
          )}
          <Button
            variant="outline"
            disabled={!hasPrevious || loading}
            onClick={onPrevious}
          >
            Trang trước
          </Button>
          <Button
            variant="outline"
            disabled={!hasNext || loading}
            onClick={onNext}
          >
            Trang tiếp
          </Button>
        </>
      )}
    </div>
  );
}
