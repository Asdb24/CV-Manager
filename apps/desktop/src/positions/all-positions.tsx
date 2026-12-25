import { useId, useRef } from "react";
import { IconPlus, IconSearch } from "@tabler/icons-react";
import { staffAccessMatches, type StaffAccess } from "@cv/api-client/company";
import type { MemorySessionState } from "@cv/api-client/session";
import { UiStateNotice, cn } from "@cv/ui";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import { Card, CardContent } from "@cv/ui/components/ui/card";
import { Checkbox } from "@cv/ui/components/ui/checkbox";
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
import { canOpenQuickPosition } from "./quick-create-handoff";
import { QuickCreateLauncher } from "./quick-create-launcher";
import { positionStatusBadge } from "./readiness";
import { useAllPositions } from "./use-all-positions";
import type { PositionTab } from "./use-position-tab";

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
  const archivedCheckboxId = useId();
  const searchInputRef = useRef<HTMLInputElement>(null);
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
  const canCreate =
    readableAccess !== null && canOpenQuickPosition(readableAccess.permissions);

  const list = useAllPositions(session, canFetch, {
    memoryKey: "positions.list",
  });

  const page = list.page;
  const prevBusy = list.hasPrevious && list.loading;
  const nextBusy = list.hasNext && list.loading;
  const maxSearchCharacters = page?.constraints.search_characters;
  const accessErrorTitle =
    accessErrorMessage.trim() !== ""
      ? accessErrorMessage
      : "Chưa kiểm tra được quyền truy cập.";
  const emptyBase = list.includeArchived
    ? "Chưa có vị trí nào."
    : "Chưa có vị trí nào đang hoạt động.";
  const emptyTitle = canCreate
    ? `${emptyBase} Bấm Tạo vị trí để bắt đầu.`
    : emptyBase;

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
        {readableAccess !== null && !list.denied && (
          <QuickCreateLauncher
            session={session}
            permissions={readableAccess.permissions}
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
      ) : readableAccess === null || list.denied ? (
        <UiStateNotice
          kind="denied"
          className="my-0"
          title="Chưa có quyền xem vị trí tuyển dụng"
        />
      ) : (
        <Card>
          <CardContent className="space-y-4 pt-5">
            <form
              className="flex flex-wrap items-end justify-between gap-3"
              aria-label="Tìm vị trí tuyển dụng"
              onSubmit={(event) => {
                event.preventDefault();
                list.submit();
              }}
            >
              <div className="flex min-w-0 flex-1 flex-wrap items-end gap-2.5 sm:max-w-lg">
                <div className="flex min-w-[12rem] flex-1 flex-col gap-1.5">
                  <Label htmlFor={searchInputId}>
                    Tìm theo tên vị trí hoặc tên công ty
                  </Label>
                  <div className="relative flex min-w-0 items-center">
                    <IconSearch
                      className="pointer-events-none absolute left-3 size-4 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <Input
                      ref={searchInputRef}
                      id={searchInputId}
                      type="search"
                      aria-label="Tìm theo tên vị trí hoặc tên công ty"
                      value={list.search}
                      maxLength={maxSearchCharacters}
                      placeholder="Tìm tên vị trí hoặc tên công ty"
                      className="pl-9"
                      onChange={(event) => {
                        list.setSearch(event.target.value);
                      }}
                    />
                  </div>
                </div>
                <Button type="submit" variant="outline" disabled={list.loading}>
                  Tìm
                </Button>
              </div>
              <label
                htmlFor={archivedCheckboxId}
                className="inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-2.5 rounded-[var(--radius)] border border-border bg-muted/50 px-3"
              >
                <Checkbox
                  id={archivedCheckboxId}
                  checked={list.includeArchived}
                  onCheckedChange={(checked) => {
                    list.setIncludeArchived(checked === true);
                  }}
                />
                <span className="text-sm font-semibold leading-snug text-foreground whitespace-nowrap">
                  Gồm vị trí đã lưu trữ
                </span>
              </label>
            </form>

            {list.error !== "" && (
              <UiStateNotice
                kind="error"
                className="my-0"
                title={list.error}
                action={
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={list.retry}
                  >
                    Thử lại
                  </Button>
                }
              />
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

            {!list.loading &&
              page !== null &&
              page.items.length === 0 &&
              (list.query !== "" ? (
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
                        list.clear();
                        searchInputRef.current?.focus();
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
                  title={emptyTitle}
                />
              ))}

            <div
              className={cn(
                "flex flex-wrap items-center justify-end gap-2.5 pt-1",
                list.statusText === "" && page === null && "sr-only",
              )}
            >
              <p
                role="status"
                className="m-0 mr-auto text-sm text-muted-foreground tabular-nums"
              >
                {list.statusText}
              </p>
              {page !== null && (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={!list.hasPrevious}
                    aria-disabled={prevBusy || undefined}
                    onClick={list.previous}
                  >
                    Trang trước
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={!list.hasNext}
                    aria-disabled={nextBusy || undefined}
                    onClick={list.next}
                  >
                    Trang tiếp
                  </Button>
                </>
              )}
            </div>
          </CardContent>
        </Card>
      )}
    </section>
  );
}
