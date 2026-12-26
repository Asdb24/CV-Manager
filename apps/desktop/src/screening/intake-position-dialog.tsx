import { useId, useRef, useState, type KeyboardEvent } from "react";
import type { MemorySessionState } from "@cv/api-client/session";
import { UiStateNotice, cn } from "@cv/ui";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@cv/ui/components/ui/dialog";
import { Input } from "@cv/ui/components/ui/input";
import { Label } from "@cv/ui/components/ui/label";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@cv/ui/components/ui/toggle-group";
import { ListPager } from "../list-pager";
import {
  NO_READY_POSITION_MESSAGE,
  OPEN_POSITIONS_LABEL,
  isPositionReadyForIntake,
  singleReadyPosition,
  type AllPositionRecord,
} from "../positions/all-positions-client";
import {
  positionReadinessReason,
  positionStatusBadge,
} from "../positions/readiness";
import { useAllPositions } from "../positions/use-all-positions";
import { accessCheckFailedNotice } from "../refresh";

type SelectedPosition = Pick<AllPositionRecord, "id" | "title">;

export function IntakePositionDialog({
  session,
  blocked = false,
  accessFailed = false,
  onRetryAccess,
  onClose,
  onSelect,
  onOpenPositions,
}: {
  session: MemorySessionState;
  blocked?: boolean | undefined;
  accessFailed?: boolean | undefined;
  onRetryAccess?: (() => void) | undefined;
  onClose: () => void;
  onSelect: (position: Pick<AllPositionRecord, "id" | "title">) => void;
  onOpenPositions: () => void;
}) {
  const idPrefix = useId();
  const searchInputId = `${idPrefix}-search`;
  const opener = useRef(
    typeof document === "undefined" ? null : document.activeElement,
  );
  const proceedingRef = useRef(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const paused = blocked || accessFailed;

  const list = useAllPositions(session, !paused);
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [focusedId, setFocusedId] = useState<string | null>(null);

  const page = list.page;
  const autoSelected =
    !list.loading && page !== null && list.query === "" && list.pageIndex === 0
      ? singleReadyPosition(page.items, page.next_after)
      : null;
  const pickedOnPage =
    pickedId !== null && page !== null
      ? (page.items.find((item) => item.id === pickedId) ?? null)
      : null;
  const pickedItem =
    pickedOnPage !== null && isPositionReadyForIntake(pickedOnPage)
      ? pickedOnPage
      : null;
  const selected: SelectedPosition | null =
    list.loading || page === null
      ? null
      : pickedItem !== null
        ? { id: pickedItem.id, title: pickedItem.title }
        : pickedId === null && autoSelected !== null
          ? { id: autoSelected.id, title: autoSelected.title }
          : null;

  const items = page?.items ?? [];
  const tabStopId =
    focusedId !== null && items.some((item) => item.id === focusedId)
      ? focusedId
      : selected !== null && items.some((item) => item.id === selected.id)
        ? selected.id
        : (items[0]?.id ?? null);

  function handleOptionKeyDown(
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) {
    if (items.length === 0) return;
    let nextIndex: number | null = null;
    if (event.key === "ArrowDown" || event.key === "ArrowRight") {
      nextIndex = (index + 1) % items.length;
    } else if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
      nextIndex = (index - 1 + items.length) % items.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = items.length - 1;
    }
    if (nextIndex === null) return;
    const nextItem = items[nextIndex];
    if (!nextItem) return;
    event.preventDefault();
    setFocusedId(nextItem.id);
    itemRefs.current[nextIndex]?.focus();
  }

  const noReadyPosition =
    !list.loading &&
    page !== null &&
    list.query === "" &&
    list.pageIndex === 0 &&
    page.next_after === null &&
    !page.items.some(isPositionReadyForIntake);

  const emptySearch =
    !list.loading &&
    page !== null &&
    list.query !== "" &&
    page.items.length === 0;

  const pickedUnavailable =
    !paused &&
    !list.loading &&
    page !== null &&
    pickedId !== null &&
    pickedItem === null;

  const pickedMissingOnOtherPage =
    pickedUnavailable &&
    pickedOnPage === null &&
    (list.hasPrevious || list.hasNext);

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        data-cv-screen=""
        className="max-h-[calc(100dvh-2rem)] w-[min(40rem,calc(100vw-2rem))] max-w-[calc(100vw-2rem)] overflow-y-auto font-sans text-sm leading-[1.6]"
        onCloseAutoFocus={(event) => {
          if (proceedingRef.current) {
            event.preventDefault();
            return;
          }
          if (
            opener.current instanceof HTMLElement &&
            opener.current.isConnected
          ) {
            event.preventDefault();
            opener.current.focus();
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>Chọn vị trí để nạp CV</DialogTitle>
          <DialogDescription>
            Chọn một vị trí đang nhận được CV. Vị trí chưa đủ điều kiện vẫn hiển
            thị cùng lý do.
          </DialogDescription>
        </DialogHeader>

        {blocked ? (
          <UiStateNotice
            kind="info"
            className="my-0"
            title="Chưa xác nhận được phiên"
          >
            Đang giữ bộ lọc và vị trí đã chọn. Hộp thoại mở lại khi kết nối ổn
            định.
          </UiStateNotice>
        ) : accessFailed ? (
          <UiStateNotice
            kind="error"
            className="my-0"
            title={accessCheckFailedNotice}
            action={
              onRetryAccess ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={onRetryAccess}
                >
                  Kiểm tra lại quyền
                </Button>
              ) : undefined
            }
          >
            Đang giữ bộ lọc và vị trí đã chọn. Kiểm tra kết nối rồi bấm Kiểm tra
            lại quyền.
          </UiStateNotice>
        ) : null}

        <form
          aria-label="Tìm vị trí để nạp CV"
          className="grid gap-1.5"
          onSubmit={(event) => {
            event.preventDefault();
            if (paused) return;
            setPickedId(null);
            setFocusedId(null);
            list.submit();
          }}
        >
          <Label htmlFor={searchInputId}>
            Tìm theo tên vị trí hoặc tên công ty
          </Label>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              ref={searchInputRef}
              id={searchInputId}
              type="search"
              aria-label="Tìm theo tên vị trí hoặc tên công ty"
              className="min-w-0 flex-1"
              value={list.search}
              disabled={paused}
              maxLength={page?.constraints.search_characters}
              placeholder="Tìm tên vị trí hoặc tên công ty"
              onChange={(event) => {
                list.setSearch(event.target.value);
              }}
            />
            <Button
              type="submit"
              variant="outline"
              disabled={paused || list.loading}
            >
              Tìm
            </Button>
          </div>
        </form>

        {list.denied ? (
          <UiStateNotice
            kind="denied"
            className="my-0"
            title="Chưa có quyền xem vị trí tuyển dụng"
          />
        ) : list.error !== "" ? (
          <UiStateNotice
            kind="error"
            className="my-0"
            title={list.error}
            action={
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={paused}
                onClick={() => {
                  if (paused) return;
                  setPickedId(null);
                  list.retry();
                }}
              >
                Thử lại
              </Button>
            }
          />
        ) : page !== null ? (
          <div className="grid gap-3">
            {noReadyPosition && (
              <UiStateNotice
                kind="empty"
                className="my-0"
                title={NO_READY_POSITION_MESSAGE}
                action={
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={paused}
                    onClick={() => {
                      if (paused) return;
                      proceedingRef.current = true;
                      onOpenPositions();
                    }}
                  >
                    {OPEN_POSITIONS_LABEL}
                  </Button>
                }
              >
                Mở màn hình Vị trí tuyển dụng để tạo vị trí hoặc duyệt mô tả
                công việc và bộ tiêu chí.
              </UiStateNotice>
            )}

            {emptySearch && (
              <UiStateNotice
                kind="empty"
                className="my-0"
                title="Không tìm thấy vị trí phù hợp."
                action={
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={paused}
                    onClick={() => {
                      if (paused) return;
                      setPickedId(null);
                      setFocusedId(null);
                      list.clear();
                      searchInputRef.current?.focus();
                    }}
                  >
                    Xóa từ khóa
                  </Button>
                }
              />
            )}

            {pickedUnavailable && !noReadyPosition && !emptySearch && (
              <UiStateNotice
                kind="info"
                className="my-0"
                title={
                  pickedMissingOnOtherPage
                    ? "Vị trí đã chọn không còn ở trang hiện tại. Tìm theo tên hoặc chọn vị trí khác để tiếp tục."
                    : "Vị trí đã chọn không còn nhận CV. Chọn một vị trí khác để tiếp tục."
                }
              />
            )}

            {items.length > 0 && (
              <ToggleGroup
                type="single"
                rovingFocus={false}
                orientation="vertical"
                aria-label="Chọn vị trí tuyển dụng"
                disabled={paused}
                value={selected?.id ?? ""}
                onValueChange={(nextId) => {
                  if (paused) return;
                  const chosen = items.find((item) => item.id === nextId);
                  if (!chosen || !isPositionReadyForIntake(chosen)) return;
                  setPickedId(chosen.id);
                }}
                className="grid w-full gap-2 divide-x-0 border-0 bg-transparent shadow-none"
              >
                {items.map((item, index) => {
                  const ready = isPositionReadyForIntake(item);
                  const badge = positionStatusBadge(item);
                  const reason = ready
                    ? null
                    : item.archived_at !== null
                      ? "Vị trí đã lưu trữ nên không nhận CV."
                      : item.company_archived_at !== null
                        ? "Công ty đã lưu trữ nên không nhận CV."
                        : positionReadinessReason(item.readiness);
                  const reasonId =
                    reason !== null
                      ? `${idPrefix}-reason-${item.id}`
                      : undefined;
                  return (
                    <ToggleGroupItem
                      key={item.id}
                      value={item.id}
                      asChild
                      // Here, not on the button: only this className replaces the shared pill look.
                      className={cn(
                        "grid min-h-11 w-full min-w-0 justify-stretch gap-1 rounded-[var(--radius,0.5rem)] border p-3 text-left font-normal first:rounded-[var(--radius,0.5rem)] last:rounded-[var(--radius,0.5rem)] data-[state=on]:border-primary data-[state=on]:bg-accent/60 data-[state=on]:font-normal data-[state=on]:text-foreground data-[state=on]:shadow-none! data-[state=on]:hover:bg-accent/60 data-[state=on]:after:hidden",
                        ready
                          ? "cursor-pointer border-border bg-card text-foreground hover:border-input hover:bg-accent/40 hover:text-foreground"
                          : "cursor-not-allowed border-border bg-muted/30 text-muted-foreground opacity-70 hover:bg-muted/30 hover:text-muted-foreground",
                      )}
                    >
                      <button
                        ref={(node) => {
                          itemRefs.current[index] = node;
                        }}
                        type="button"
                        tabIndex={item.id === tabStopId ? 0 : -1}
                        aria-disabled={!ready || undefined}
                        aria-describedby={reasonId}
                        onFocus={() => {
                          setFocusedId(item.id);
                        }}
                        onKeyDown={(event) => {
                          handleOptionKeyDown(event, index);
                        }}
                      >
                        <span className="flex flex-wrap items-start justify-between gap-2">
                          <span className="min-w-0 font-semibold text-foreground">
                            {item.title}
                          </span>
                          <Badge
                            variant={badge.variant}
                            size="sm"
                            className="shrink-0 whitespace-nowrap"
                          >
                            {badge.label}
                          </Badge>
                        </span>
                        <span className="text-xs text-muted-foreground">
                          {item.company_name}
                        </span>
                        {reason !== null && (
                          <span
                            id={reasonId}
                            className="text-xs text-muted-foreground"
                          >
                            {reason}
                          </span>
                        )}
                      </button>
                    </ToggleGroupItem>
                  );
                })}
              </ToggleGroup>
            )}
          </div>
        ) : null}

        <ListPager
          status={list.statusText}
          hasPrevious={page !== null && list.hasPrevious}
          hasNext={page !== null && list.hasNext}
          loading={list.loading}
          disabled={paused}
          onPrevious={() => {
            if (paused) return;
            setPickedId(null);
            setFocusedId(null);
            list.previous();
          }}
          onNext={() => {
            if (paused) return;
            setPickedId(null);
            setFocusedId(null);
            list.next();
          }}
        />

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Đóng
          </Button>
          <Button
            type="button"
            variant="default"
            disabled={paused || selected === null}
            onClick={() => {
              if (paused || !selected) return;
              proceedingRef.current = true;
              onSelect(selected);
            }}
          >
            Tiếp tục
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
