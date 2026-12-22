import { IconCheck, IconLoader2, IconSearch } from "@tabler/icons-react";
import type { PositionPage } from "@cv/api-client/position";
import { cn } from "@cv/ui";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import { Card } from "@cv/ui/components/ui/card";

export function PositionMasterList({
  headingId,
  page,
  selected,
  search,
  loading,
  disabled,
  hasPreviousPage,
  onSelect,
  onClearSearch,
  onFirstPage,
  onNextPage,
}: {
  headingId: string;
  page: PositionPage | null;
  selected: string | null;
  search: string;
  loading: boolean;
  disabled: boolean;
  hasPreviousPage: boolean;
  onSelect: (id: string | null) => void;
  onClearSearch: () => void;
  onFirstPage: () => void;
  onNextPage: () => void;
}) {
  return (
    <Card>
      <section aria-labelledby={headingId} className="grid min-w-0 gap-3 p-4">
        <div className="flex items-center justify-between gap-2">
          <h2
            id={headingId}
            className="m-0 text-base font-semibold text-foreground"
          >
            Danh sách vị trí
          </h2>
          {page && !loading && (
            <Badge variant="secondary" size="sm">
              <span className="font-mono tabular-nums">
                {page.items.length}
              </span>
            </Badge>
          )}
        </div>

        {loading ? (
          <div
            className="flex flex-col items-center gap-2 rounded-[var(--radius,0.5rem)] border border-dashed border-border p-6 text-center"
            role="status"
          >
            <IconLoader2
              className="size-6 text-muted-foreground motion-safe:animate-spin"
              aria-hidden="true"
            />
            <h3 className="m-0 text-sm font-semibold text-foreground">
              Đang tải danh sách vị trí…
            </h3>
          </div>
        ) : !page ? (
          <div
            className="grid gap-1 rounded-[var(--radius,0.5rem)] border border-dashed border-border p-5 text-center"
            role="status"
          >
            <h3 className="m-0 text-sm font-semibold text-foreground">
              Chưa có dữ liệu vị trí
            </h3>
            <p className="m-0 text-xs text-muted-foreground">
              Chọn một công ty bạn được phép xem để tải danh sách vị trí.
            </p>
          </div>
        ) : page.items.length === 0 ? (
          <div
            className="grid justify-items-center gap-2 rounded-[var(--radius,0.5rem)] border border-dashed border-border p-5 text-center"
            role="status"
          >
            <IconSearch
              className="size-6 text-muted-foreground"
              aria-hidden="true"
            />
            <h3 className="m-0 text-sm font-semibold text-foreground">
              {search
                ? "Không có vị trí khớp từ khóa"
                : "Chưa có vị trí trong trang hiện tại"}
            </h3>
            <p className="m-0 text-xs text-muted-foreground">
              {search
                ? "Thử tên vị trí khác hoặc xóa từ khóa."
                : "Chọn “Tạo vị trí nhanh” hoặc “Tạo vị trí mới”, hoặc kiểm tra bộ lọc lưu trữ."}
            </p>
            {search && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={disabled}
                onClick={onClearSearch}
              >
                Xóa từ khóa vị trí
              </Button>
            )}
          </div>
        ) : (
          <div className="grid min-w-0 gap-2">
            {page.items.map((item) => {
              const isSelected = selected === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-cv-primitive=""
                  aria-pressed={isSelected}
                  disabled={disabled}
                  onClick={() => {
                    onSelect(item.id);
                  }}
                  className={cn(
                    "flex min-h-11 w-full min-w-0 cursor-pointer flex-col gap-1.5 rounded-[var(--radius,0.5rem)] border p-3 text-left transition-colors focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring motion-reduce:transition-none disabled:cursor-not-allowed disabled:opacity-50",
                    isSelected
                      ? "border-primary bg-accent/65 text-foreground ring-1 ring-primary forced-colors:outline-2 forced-colors:outline-[Highlight]"
                      : "border-border bg-card text-foreground hover:bg-accent/35",
                  )}
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <Badge
                      variant={item.archived_at ? "secondary" : "success"}
                      size="sm"
                    >
                      {item.archived_at ? "Đã lưu trữ" : "Đang hoạt động"}
                    </Badge>
                    {isSelected && (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-primary">
                        <IconCheck className="size-3.5" aria-hidden="true" />
                        Đang xem
                      </span>
                    )}
                  </div>
                  <strong className="text-sm font-semibold leading-snug text-foreground [overflow-wrap:anywhere]">
                    {item.title}
                  </strong>
                  <span className="text-xs text-muted-foreground">
                    {item.readiness.rubric_id
                      ? "Đã có bộ tiêu chí hiện hành"
                      : "Chưa có bộ tiêu chí hiện hành"}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    Phiên bản{" "}
                    <span className="font-mono tabular-nums">
                      {item.revision}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        )}

        <div
          className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3"
          aria-label="Phân trang vị trí"
        >
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled || loading || !hasPreviousPage}
            onClick={onFirstPage}
          >
            Trang đầu
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled || loading || !page?.next_after}
            onClick={onNextPage}
          >
            Trang tiếp
          </Button>
        </div>
      </section>
    </Card>
  );
}
