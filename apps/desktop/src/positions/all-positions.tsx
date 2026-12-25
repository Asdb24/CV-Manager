import { useEffect, useId, useState } from "react";
import { IconPlus, IconSearch } from "@tabler/icons-react";
import {
  staffAccessMatches,
  staffAuthorityKey,
  type StaffAccess,
} from "@cv/api-client/company";
import type { MemorySessionState } from "@cv/api-client/session";
import { UiStateNotice } from "@cv/ui";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import { Card, CardContent } from "@cv/ui/components/ui/card";
import { Input } from "@cv/ui/components/ui/input";
import { Label } from "@cv/ui/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@cv/ui/components/ui/table";
import {
  listAllPositions,
  type AllPositionsPage as AllPositionsPageData,
} from "./all-positions-client";
import { QuickCreateLauncher } from "./quick-create-launcher";
import { positionStatusBadge } from "./readiness";
import type { PositionTab } from "./use-position-tab";
import { RequestFailure } from "./workspace-store";

interface ViewState {
  authority: string | null;
  search: string;
  query: string;
  cursorStack: (string | null)[];
  pageIndex: number;
  page: AllPositionsPageData | null;
  loading: boolean;
  error: string;
  denied: boolean;
  reloadSerial: number;
}

function initialViewState(
  authority: string | null,
  loading: boolean,
): ViewState {
  return {
    authority,
    search: "",
    query: "",
    cursorStack: [null],
    pageIndex: 0,
    page: null,
    loading,
    error: "",
    denied: false,
    reloadSerial: 0,
  };
}

export function AllPositionsPage({
  session,
  accessSnapshot,
  accessState,
  accessErrorMessage,
  blocked,
  onAccessRecheck,
  onOpenPosition,
  onOpenCompany,
}: {
  session: MemorySessionState;
  accessSnapshot: StaffAccess | null;
  accessState: "loading" | "ready" | "error";
  accessErrorMessage: string;
  blocked: boolean;
  onAccessRecheck: () => Promise<boolean>;
  onOpenPosition: (
    companyId: string,
    positionId: string,
    tab?: PositionTab,
  ) => void;
  onOpenCompany: (companyId: string) => void;
}) {
  const searchInputId = useId();
  const authority = staffAuthorityKey(session);
  const matchedAccess =
    accessSnapshot !== null && staffAccessMatches(session, accessSnapshot)
      ? accessSnapshot
      : null;
  const readableAccess =
    !blocked &&
    accessState === "ready" &&
    matchedAccess !== null &&
    matchedAccess.permissions.includes("position.read")
      ? matchedAccess
      : null;
  const canFetch = readableAccess !== null;

  const [rawState, setRawState] = useState<ViewState>(() =>
    initialViewState(authority, canFetch),
  );
  const state =
    rawState.authority === authority
      ? rawState
      : initialViewState(authority, canFetch);

  function updateState(updater: (current: ViewState) => ViewState) {
    setRawState((prev) =>
      updater(
        prev.authority === authority
          ? prev
          : initialViewState(authority, canFetch),
      ),
    );
  }

  const currentAfter = state.cursorStack[state.pageIndex] ?? null;

  useEffect(() => {
    const expectedAuthority = staffAuthorityKey(session);
    if (
      !canFetch ||
      expectedAuthority === null ||
      expectedAuthority !== authority
    ) {
      setRawState((prev) =>
        prev.authority === authority
          ? prev.loading
            ? { ...prev, loading: false }
            : prev
          : initialViewState(authority, false),
      );
      return;
    }

    const ticket = session.ticket();
    const controller = new AbortController();

    setRawState((prev) =>
      prev.authority === expectedAuthority
        ? { ...prev, loading: true, error: "", denied: false }
        : initialViewState(expectedAuthority, true),
    );

    async function load() {
      try {
        const result = await listAllPositions(
          session,
          { after: currentAfter, query: state.query, includeArchived: false },
          controller.signal,
        );
        if (
          controller.signal.aborted ||
          !session.isCurrent(ticket) ||
          staffAuthorityKey(session) !== expectedAuthority
        ) {
          return;
        }
        setRawState((prev) =>
          prev.authority === expectedAuthority
            ? {
                ...prev,
                page: result,
                loading: false,
                error: "",
                denied: false,
              }
            : prev,
        );
      } catch (err) {
        if (
          controller.signal.aborted ||
          !session.isCurrent(ticket) ||
          staffAuthorityKey(session) !== expectedAuthority
        ) {
          return;
        }
        if (err instanceof RequestFailure && err.status === 403) {
          setRawState((prev) =>
            prev.authority === expectedAuthority
              ? {
                  ...prev,
                  page: null,
                  loading: false,
                  error: "",
                  denied: true,
                }
              : prev,
          );
          return;
        }
        const message =
          err instanceof RequestFailure
            ? err.message
            : "Chưa tải được danh sách vị trí. Kiểm tra quyền và kết nối.";
        setRawState((prev) =>
          prev.authority === expectedAuthority
            ? {
                ...prev,
                page: null,
                loading: false,
                error: message,
                denied: false,
              }
            : prev,
        );
      }
    }

    void load();
    return () => {
      controller.abort();
    };
  }, [
    session,
    authority,
    canFetch,
    currentAfter,
    state.query,
    state.reloadSerial,
  ]);

  const page = state.page;
  const nextAfter = page?.next_after ?? null;
  const maxSearchCharacters = page?.constraints.search_characters;
  const accessErrorTitle =
    accessErrorMessage.trim() !== ""
      ? accessErrorMessage
      : "Chưa kiểm tra được quyền truy cập.";

  return (
    <section
      data-cv-screen=""
      aria-label="Tất cả vị trí tuyển dụng"
      className="min-w-0 space-y-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0 space-y-1">
          <h1 tabIndex={-1} className="m-0 text-2xl font-bold text-foreground">
            Vị trí tuyển dụng
          </h1>
          <p className="m-0 text-sm text-muted-foreground">
            Xem mọi vị trí tuyển dụng, mở vị trí để sửa mô tả công việc, bộ tiêu
            chí hoặc nạp CV.
          </p>
        </div>
        {readableAccess !== null && !state.denied && (
          <QuickCreateLauncher
            session={session}
            permissions={readableAccess.permissions}
            scope="positions"
            buttonVariant="default"
            buttonIcon={<IconPlus className="size-4" aria-hidden="true" />}
            disabled={blocked}
            onCreated={(created) => {
              onOpenPosition(created.companyId, created.positionId, "criteria");
            }}
            onOpenCreatedCompany={onOpenCompany}
          />
        )}
      </div>

      {blocked ? (
        <UiStateNotice
          kind="denied"
          className="my-0"
          title="Chưa xác nhận được quyền hiện tại"
          action={
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                void onAccessRecheck();
              }}
            >
              Kiểm tra lại
            </Button>
          }
        >
          Kiểm tra kết nối và phiên đăng nhập để tiếp tục.
        </UiStateNotice>
      ) : accessState === "loading" ? (
        <UiStateNotice
          kind="loading"
          className="my-0"
          title="Đang xác nhận quyền xem vị trí tuyển dụng…"
        />
      ) : accessState === "error" ? (
        <UiStateNotice
          kind="error"
          className="my-0"
          title={accessErrorTitle}
          action={
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                void onAccessRecheck();
              }}
            >
              Thử lại
            </Button>
          }
        />
      ) : readableAccess === null || state.denied ? (
        <UiStateNotice
          kind="denied"
          className="my-0"
          title="Chưa có quyền xem vị trí tuyển dụng"
        />
      ) : (
        <Card>
          <CardContent className="space-y-4 pt-5">
            <form
              className="flex flex-wrap items-end gap-2.5"
              aria-label="Tìm vị trí tuyển dụng"
              onSubmit={(event) => {
                event.preventDefault();
                updateState((prev) => ({
                  ...prev,
                  cursorStack: [null],
                  pageIndex: 0,
                  query: prev.search.trim(),
                  reloadSerial: prev.reloadSerial + 1,
                }));
              }}
            >
              <div className="flex min-w-[12rem] flex-1 flex-col gap-1.5 sm:max-w-lg">
                <Label htmlFor={searchInputId}>
                  Tìm theo tên vị trí hoặc tên công ty
                </Label>
                <div className="relative flex min-w-0 items-center">
                  <IconSearch
                    className="pointer-events-none absolute left-3 size-4 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <Input
                    id={searchInputId}
                    type="search"
                    aria-label="Tìm theo tên vị trí hoặc tên công ty"
                    value={state.search}
                    maxLength={maxSearchCharacters}
                    placeholder="Tìm tên vị trí hoặc tên công ty"
                    className="pl-9"
                    onChange={(event) => {
                      const value = event.target.value;
                      updateState((prev) => ({ ...prev, search: value }));
                    }}
                  />
                </div>
              </div>
              <Button type="submit" variant="outline" disabled={state.loading}>
                Tìm
              </Button>
            </form>

            {state.error !== "" && (
              <UiStateNotice
                kind="error"
                className="my-0"
                title={state.error}
                action={
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      updateState((prev) => ({
                        ...prev,
                        reloadSerial: prev.reloadSerial + 1,
                      }));
                    }}
                  >
                    Thử lại
                  </Button>
                }
              />
            )}

            {state.loading && page === null && (
              <p role="status" className="m-0 text-sm text-muted-foreground">
                Đang tải danh sách vị trí…
              </p>
            )}

            {page !== null && page.items.length > 0 && (
              <Table containerLabel="Danh sách vị trí tuyển dụng">
                <TableHeader>
                  <TableRow>
                    <TableHead>Vị trí</TableHead>
                    <TableHead>Công ty</TableHead>
                    <TableHead>Trạng thái</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {page.items.map((item) => {
                    const badge = positionStatusBadge(item);
                    return (
                      <TableRow
                        key={item.id}
                        className="cursor-pointer"
                        onClick={() => {
                          onOpenPosition(item.company_id, item.id);
                        }}
                      >
                        <TableCell className="min-w-[200px]">
                          <button
                            type="button"
                            className="text-left font-semibold text-[var(--brand-text)] underline-offset-4 hover:underline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring"
                            onClick={(event) => {
                              event.stopPropagation();
                              onOpenPosition(item.company_id, item.id);
                            }}
                          >
                            {item.title}
                          </button>
                        </TableCell>
                        <TableCell className="min-w-[160px]">
                          {item.company_name}
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          <Badge
                            className="whitespace-nowrap"
                            variant={badge.variant}
                          >
                            {badge.label}
                          </Badge>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}

            {!state.loading &&
              page !== null &&
              page.items.length === 0 &&
              (state.query !== "" ? (
                <UiStateNotice
                  kind="empty"
                  className="my-0"
                  title="Không tìm thấy vị trí phù hợp."
                  action={
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        updateState((prev) => ({
                          ...prev,
                          search: "",
                          query: "",
                          cursorStack: [null],
                          pageIndex: 0,
                        }));
                      }}
                    >
                      Xóa từ khóa
                    </Button>
                  }
                />
              ) : (
                <UiStateNotice
                  kind="empty"
                  className="my-0"
                  title="Chưa có vị trí nào. Bấm Tạo vị trí để bắt đầu."
                />
              ))}

            {page !== null && (
              <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
                <span className="mr-auto text-sm text-muted-foreground tabular-nums">
                  {page.items.length} vị trí trong trang
                </span>
                <Button
                  type="button"
                  variant="outline"
                  disabled={state.pageIndex === 0 || state.loading}
                  onClick={() => {
                    updateState((prev) => ({
                      ...prev,
                      pageIndex: Math.max(0, prev.pageIndex - 1),
                    }));
                  }}
                >
                  Trang trước
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={!nextAfter || state.loading}
                  onClick={() => {
                    if (!nextAfter) return;
                    updateState((prev) => ({
                      ...prev,
                      cursorStack: [
                        ...prev.cursorStack.slice(0, prev.pageIndex + 1),
                        nextAfter,
                      ],
                      pageIndex: prev.pageIndex + 1,
                    }));
                  }}
                >
                  Trang tiếp
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </section>
  );
}
