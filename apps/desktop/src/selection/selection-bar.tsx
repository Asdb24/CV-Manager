import { useEffect, useRef, type RefObject } from "react";
import { Button } from "@cv/ui/components/ui/button";
import { Checkbox } from "@cv/ui/components/ui/checkbox";
import type { DeleteTarget } from "../deletion/run";
import { focusScreenHeading } from "../focus";
import { pageState } from "./selection";
import type { ListSelection } from "./use-selection";

export function SelectionBar({
  list,
  noun,
  pageSelected,
  hasMorePages,
  disabled,
  onDelete,
  selectPageRef,
}: {
  list: ListSelection;
  noun: "công ty" | "ứng viên";
  pageSelected: boolean;
  hasMorePages: boolean;
  disabled: boolean;
  onDelete: (targets: readonly DeleteTarget[]) => void;
  selectPageRef?: RefObject<HTMLButtonElement | null> | undefined;
}) {
  const { countAll, all } = list;
  const clearButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (pageSelected && hasMorePages && all.kind === "idle") {
      countAll();
    }
  }, [pageSelected, hasMorePages, all.kind, countAll]);

  const count = list.selection.size;
  const allSelected =
    all.kind === "ready" &&
    all.items.length > 0 &&
    all.items.every((item) => list.selection.has(item.id));

  let statusText = "";
  if (count > 0) {
    if (pageSelected && hasMorePages && all.kind === "counting") {
      statusText = `Đã chọn ${String(count)}. Đang đếm toàn bộ kết quả…`;
    } else if (pageSelected && hasMorePages && all.kind === "failed") {
      statusText = `Đã chọn ${String(count)}. Chưa đếm được toàn bộ kết quả.`;
    } else if (
      pageSelected &&
      hasMorePages &&
      all.kind === "ready" &&
      !allSelected
    ) {
      statusText = `Đã chọn ${String(count)}. Có thể chọn tất cả ${String(all.items.length)} kết quả.`;
    } else {
      statusText = `Đã chọn ${String(count)}`;
    }
  }

  return (
    <>
      <p role="status" className="sr-only">
        {statusText}
      </p>
      {count > 0 && (
        <div
          role="region"
          aria-label="Các mục đã chọn"
          className="sticky top-[var(--shell-sticky-top)] z-20 flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius)] border border-primary/30 bg-accent/95 px-4 py-2.5 text-sm shadow-[var(--shadow-xs)] backdrop-blur-xs"
        >
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-semibold text-foreground tabular-nums">
              Đã chọn {String(count)}
            </span>
            {pageSelected && hasMorePages && all.kind === "counting" && (
              <span className="text-muted-foreground">
                Đang đếm toàn bộ kết quả…
              </span>
            )}
            {pageSelected && hasMorePages && all.kind === "failed" && (
              <span className="inline-flex flex-wrap items-center gap-2 text-destructive-soft-fg">
                <span>Chưa đếm được toàn bộ kết quả.</span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    countAll();
                  }}
                >
                  Thử lại
                </Button>
              </span>
            )}
            {pageSelected &&
              hasMorePages &&
              all.kind === "ready" &&
              !allSelected && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    list.selectAll();
                    clearButtonRef.current?.focus();
                  }}
                >
                  Chọn tất cả {String(all.items.length)} kết quả
                </Button>
              )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              ref={clearButtonRef}
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                list.clear();
                const target =
                  selectPageRef?.current ??
                  (typeof document === "undefined"
                    ? null
                    : document.querySelector<HTMLElement>(
                        '[role="checkbox"][aria-label="Chọn cả trang"]',
                      ));
                if (
                  target?.isConnected &&
                  !("disabled" in target && target.disabled === true)
                ) {
                  target.focus();
                } else {
                  focusScreenHeading();
                }
              }}
            >
              Bỏ chọn
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={disabled}
              onClick={() => {
                onDelete(list.targets());
              }}
            >
              Xóa {String(count)} {noun}
            </Button>
          </div>
        </div>
      )}
    </>
  );
}

export function SelectPageCheckbox({
  items,
  list,
  checkboxRef,
}: {
  items: readonly DeleteTarget[];
  list: ListSelection;
  checkboxRef?: RefObject<HTMLButtonElement | null> | undefined;
}) {
  const state = pageState(list.selection, items);
  return (
    <span className="inline-flex items-center gap-2">
      <Checkbox
        ref={checkboxRef ?? null}
        aria-label="Chọn cả trang"
        checked={state}
        disabled={items.length === 0}
        onCheckedChange={() => {
          list.toggle(items, state !== true);
        }}
      />
      <span className="text-xs font-semibold text-muted-foreground sm:hidden">
        Chọn cả trang
      </span>
    </span>
  );
}

export function SelectRowCheckbox({
  item,
  list,
}: {
  item: DeleteTarget;
  list: ListSelection;
}) {
  return (
    <Checkbox
      aria-label={`Chọn ${item.label}`}
      checked={list.selection.has(item.id)}
      onCheckedChange={(checked) => {
        list.toggle([item], checked === true);
      }}
    />
  );
}
