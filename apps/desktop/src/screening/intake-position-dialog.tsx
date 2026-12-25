import { useEffect, useId, useRef, useState } from "react";
import { staffAuthorityKey } from "@cv/api-client/company";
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
import { clientConfiguration } from "../client-configuration";
import {
  NO_READY_POSITION_MESSAGE,
  OPEN_POSITIONS_LABEL,
  isPositionReadyForIntake,
  listAllPositions,
  singleReadyPosition,
  type AllPositionRecord,
  type AllPositionsPage,
} from "../positions/all-positions-client";
import {
  positionReadinessReason,
  positionStatusBadge,
} from "../positions/readiness";
import { RequestFailure } from "../positions/workspace-store";

type SelectedPosition = Pick<AllPositionRecord, "id" | "title">;

type LoadError = {
  status: number;
  message: string;
};

function toLoadError(error: unknown): LoadError {
  if (error instanceof RequestFailure) {
    return { status: error.status, message: error.message };
  }
  return {
    status: 0,
    message: "Chưa tải được danh sách vị trí tuyển dụng. Kiểm tra kết nối.",
  };
}

export function intakeProgressIntervalMs(fallbackMs?: number): number {
  try {
    return clientConfiguration().company_ui.session_recheck_ms;
  } catch {
    return fallbackMs ?? 60_000;
  }
}

export function IntakePositionDialog({
  session,
  onClose,
  onSelect,
  onOpenPositions,
}: {
  session: MemorySessionState;
  onClose: () => void;
  onSelect: (position: Pick<AllPositionRecord, "id" | "title">) => void;
  onOpenPositions: () => void;
}) {
  const searchInputId = useId();
  const opener = useRef(
    typeof document === "undefined" ? null : document.activeElement,
  );
  const proceedingRef = useRef(false);

  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [cursorStack, setCursorStack] = useState<readonly (string | null)[]>([
    null,
  ]);
  const [pageIndex, setPageIndex] = useState(0);
  const [reloadSerial, setReloadSerial] = useState(0);
  const [page, setPage] = useState<AllPositionsPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<LoadError | null>(null);
  const [selected, setSelected] = useState<SelectedPosition | null>(null);

  const currentAfter = cursorStack[pageIndex] ?? null;

  useEffect(() => {
    const controller = new AbortController();
    const ticket = session.ticket();
    const authority = staffAuthorityKey(session);
    const isStale = () =>
      controller.signal.aborted ||
      !session.isCurrent(ticket) ||
      staffAuthorityKey(session) !== authority;

    setLoading(true);
    setError(null);

    void listAllPositions(
      session,
      { after: currentAfter, query, includeArchived: false },
      controller.signal,
    ).then(
      (result) => {
        if (isStale()) return;
        setPage(result);
        setLoading(false);
        const auto =
          query === "" && pageIndex === 0
            ? singleReadyPosition(result.items, result.next_after)
            : null;
        setSelected(auto !== null ? { id: auto.id, title: auto.title } : null);
      },
      (caught: unknown) => {
        if (isStale()) return;
        setLoading(false);
        setSelected(null);
        setError(toLoadError(caught));
      },
    );

    return () => {
      controller.abort();
    };
  }, [session, currentAfter, query, pageIndex, reloadSerial]);

  function clearSearch() {
    setSearch("");
    setQuery("");
    setCursorStack([null]);
    setPageIndex(0);
    setSelected(null);
    setReloadSerial((n) => n + 1);
  }

  const noReadyPosition =
    !loading &&
    page !== null &&
    query === "" &&
    pageIndex === 0 &&
    page.next_after === null &&
    !page.items.some(isPositionReadyForIntake);

  const emptySearch =
    !loading && page !== null && query !== "" && page.items.length === 0;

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

        <form
          aria-label="Tìm vị trí để nạp CV"
          className="grid gap-1.5"
          onSubmit={(event) => {
            event.preventDefault();
            setCursorStack([null]);
            setPageIndex(0);
            setSelected(null);
            setQuery(search.trim());
            setReloadSerial((n) => n + 1);
          }}
        >
          <Label htmlFor={searchInputId}>
            Tìm theo tên vị trí hoặc tên công ty
          </Label>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              id={searchInputId}
              type="search"
              aria-label="Tìm theo tên vị trí hoặc tên công ty"
              className="min-w-0 flex-1"
              value={search}
              maxLength={page?.constraints.search_characters}
              placeholder="Tìm tên vị trí hoặc tên công ty"
              onChange={(event) => {
                setSearch(event.target.value);
              }}
            />
            <Button type="submit" variant="outline" disabled={loading}>
              Tìm
            </Button>
          </div>
        </form>

        {error !== null ? (
          error.status === 403 ? (
            <UiStateNotice
              kind="denied"
              className="my-0"
              title="Chưa có quyền xem vị trí tuyển dụng"
            />
          ) : (
            <UiStateNotice
              kind="error"
              className="my-0"
              title={error.message}
              action={
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setReloadSerial((n) => n + 1);
                  }}
                >
                  Thử lại
                </Button>
              }
            />
          )
        ) : page === null ? (
          loading ? (
            <p role="status" className="m-0 text-sm text-muted-foreground">
              Đang tải danh sách vị trí…
            </p>
          ) : null
        ) : (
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
                    onClick={() => {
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
                    onClick={clearSearch}
                  >
                    Xóa từ khóa
                  </Button>
                }
              />
            )}

            {page.items.length > 0 && (
              <div
                role="radiogroup"
                aria-label="Chọn vị trí tuyển dụng"
                className="grid gap-2"
              >
                {page.items.map((item) => {
                  const ready = isPositionReadyForIntake(item);
                  const badge = positionStatusBadge(item);
                  const reason = ready
                    ? null
                    : item.archived_at !== null
                      ? "Vị trí đã lưu trữ nên không nhận CV."
                      : positionReadinessReason(item.readiness);
                  const isSelected = ready && selected?.id === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="radio"
                      aria-checked={isSelected}
                      disabled={!ready}
                      onClick={() => {
                        if (ready) {
                          setSelected({ id: item.id, title: item.title });
                        }
                      }}
                      className={cn(
                        "grid min-h-11 w-full min-w-0 gap-1 rounded-[var(--radius,0.5rem)] border p-3 text-left transition-colors focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring motion-reduce:transition-none",
                        ready
                          ? isSelected
                            ? "cursor-pointer border-primary bg-accent/60"
                            : "cursor-pointer border-border bg-card hover:border-input hover:bg-accent/40"
                          : "cursor-not-allowed border-border bg-muted/30 opacity-70",
                      )}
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
                        <span className="text-xs text-muted-foreground">
                          {reason}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            {(pageIndex > 0 || page.next_after !== null) && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={pageIndex === 0 || loading}
                  onClick={() => {
                    setSelected(null);
                    setPageIndex((index) => Math.max(0, index - 1));
                  }}
                >
                  Trang trước
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!page.next_after || loading}
                  onClick={() => {
                    if (!page.next_after) return;
                    const nextAfter = page.next_after;
                    setSelected(null);
                    setCursorStack((stack) => [
                      ...stack.slice(0, pageIndex + 1),
                      nextAfter,
                    ]);
                    setPageIndex((index) => index + 1);
                  }}
                >
                  Trang tiếp
                </Button>
              </div>
            )}
          </div>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Đóng
          </Button>
          <Button
            type="button"
            variant="default"
            disabled={selected === null}
            onClick={() => {
              if (!selected) return;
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
