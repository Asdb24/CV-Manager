import { useEffect, useRef, useState, type RefObject } from "react";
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
  const [deleteCheck, setDeleteCheck] = useState<
    "idle" | "checking" | "failed"
  >("idle");
  const deleteAttemptRef = useRef(0);
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;
  const onDeleteRef = useRef(onDelete);
  onDeleteRef.current = onDelete;

  useEffect(() => {
    return () => {
      deleteAttemptRef.current += 1;
    };
  }, []);

  useEffect(() => {
    if (pageSelected && hasMorePages && all.kind === "idle") {
      void countAll();
    }
  }, [pageSelected, hasMorePages, all.kind, countAll]);

  useEffect(() => {
    if (
      (deleteCheck === "checking" && all.kind === "idle") ||
      (deleteCheck === "failed" && all.kind !== "failed")
    ) {
      deleteAttemptRef.current += 1;
      setDeleteCheck("idle");
    }
  }, [deleteCheck, all.kind]);

  const count = list.selection.size;
  const allSelected =
    all.kind === "ready" &&
    all.items.length > 0 &&
    list.selection.size === all.items.length &&
    all.items.every((item) => list.selection.has(item.id));
  const checkingDelete = deleteCheck === "checking" && count > 0;
  const showDeleteError =
    deleteCheck === "failed" &&
    count > 0 &&
    list.hasOffPage &&
    all.kind === "failed";

  async function handleDeleteClick() {
    if (disabled || checkingDelete) return;
    if (!list.hasOffPage || all.kind === "ready") {
      const targets = list.targets();
      if (targets.length > 0) onDeleteRef.current(targets);
      return;
    }
    const attempt = deleteAttemptRef.current + 1;
    deleteAttemptRef.current = attempt;
    setDeleteCheck("checking");
    const result = await countAll();
    if (deleteAttemptRef.current !== attempt) return;
    if (result.status === "aborted") {
      setDeleteCheck("idle");
      return;
    }
    if (result.status === "failed") {
      setDeleteCheck("failed");
      return;
    }
    setDeleteCheck("idle");
    if (!disabledRef.current && result.targets.length > 0) {
      onDeleteRef.current(result.targets);
    }
  }

  let statusText = "";
  if (count > 0) {
    if (checkingDelete) {
      statusText = `Đã chọn ${String(count)}. Đang kiểm tra các mục đã chọn…`;
    } else if (showDeleteError) {
      statusText = `Đã chọn ${String(count)}. Chưa kiểm tra được các mục đã chọn.`;
    } else if (pageSelected && hasMorePages && all.kind === "counting") {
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
            {!checkingDelete &&
              pageSelected &&
              hasMorePages &&
              all.kind === "counting" && (
                <span className="text-muted-foreground">
                  Đang đếm toàn bộ kết quả…
                </span>
              )}
            {showDeleteError ? (
              <span className="inline-flex flex-wrap items-center gap-2 text-destructive-soft-fg">
                <span>Chưa kiểm tra được các mục đã chọn.</span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={disabled}
                  onClick={() => {
                    void handleDeleteClick();
                  }}
                >
                  Thử lại
                </Button>
              </span>
            ) : (
              pageSelected &&
              hasMorePages &&
              all.kind === "failed" && (
                <span className="inline-flex flex-wrap items-center gap-2 text-destructive-soft-fg">
                  <span>Chưa đếm được toàn bộ kết quả.</span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      void countAll();
                    }}
                  >
                    Thử lại
                  </Button>
                </span>
              )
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
                deleteAttemptRef.current += 1;
                setDeleteCheck("idle");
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
              disabled={disabled || checkingDelete}
              onClick={() => {
                void handleDeleteClick();
              }}
            >
              {checkingDelete
                ? "Đang kiểm tra…"
                : `Xóa ${String(count)} ${noun}`}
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
