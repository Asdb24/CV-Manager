import { useId, useRef } from "react";
import { IconSearch } from "@tabler/icons-react";
import { UiStateNotice } from "@cv/ui";
import { Button } from "@cv/ui/components/ui/button";
import { Card, CardContent } from "@cv/ui/components/ui/card";
import { Checkbox } from "@cv/ui/components/ui/checkbox";
import { Input } from "@cv/ui/components/ui/input";
import { Label } from "@cv/ui/components/ui/label";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@cv/ui/components/ui/table";
import {
  firstPage,
  nextPage,
  previousPage,
  type CursorPage,
} from "../cursor-pages";
import type { DeleteTarget } from "../deletion/run";
import { pageState } from "../selection/selection";
import {
  SelectionBar,
  SelectPageCheckbox,
  SelectRowCheckbox,
} from "../selection/selection-bar";
import type { ListSelection } from "../selection/use-selection";
import type { CandidateMetadata, CandidatePage } from "./client";
import { contactText } from "./consent";
import { ConsentBadge } from "./consent-badge";
import { candidateTarget, shortCandidateId } from "./erasure-model";

export type CandidateListQuery = CursorPage & {
  text: string;
  archived: boolean;
};

export function CandidateListView({
  search,
  onSearchChange,
  query,
  onQueryChange,
  metadata,
  loading,
  page,
  selectedId,
  syntheticAttestation,
  onSelect,
  onDelete,
  eraseDisabled = false,
  selecting,
}: {
  search: string;
  onSearchChange: (value: string) => void;
  query: CandidateListQuery;
  onQueryChange: (next: CandidateListQuery) => void;
  metadata: CandidateMetadata | null;
  loading: boolean;
  page: CandidatePage | null;
  selectedId: string | null;
  syntheticAttestation: boolean;
  onSelect: (id: string | null) => void;
  onDelete?: ((target: DeleteTarget) => void) | undefined;
  eraseDisabled?: boolean | undefined;
  selecting?:
    | {
        list: ListSelection;
        disabled: boolean;
        onDelete: (targets: readonly DeleteTarget[]) => void;
      }
    | undefined;
}) {
  const idPrefix = useId();
  const searchInputId = `${idPrefix}-search`;
  const searchHintId = `${idPrefix}-search-hint`;
  const archivedCheckboxId = `${idPrefix}-archived`;
  const selectPageRef = useRef<HTMLButtonElement>(null);
  const pageTargets = page ? page.items.map(candidateTarget) : [];

  return (
    <Card>
      <CardContent className="space-y-4 pt-5">
        <form
          className="candidate-search space-y-1.5"
          onSubmit={(event) => {
            event.preventDefault();
            onQueryChange(firstPage({ ...query, text: search }));
          }}
        >
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="flex min-w-0 flex-1 flex-wrap items-end gap-2.5 sm:max-w-lg">
              <div className="flex min-w-[12rem]! flex-1 flex-col gap-1.5">
                <Label htmlFor={searchInputId}>Tìm theo tên hoặc liên hệ</Label>
                <div className="relative flex min-w-0 items-center">
                  <IconSearch
                    className="pointer-events-none absolute left-3 size-4 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <Input
                    id={searchInputId}
                    aria-label="Tìm theo tên hoặc liên hệ"
                    aria-describedby={searchHintId}
                    autoComplete="off"
                    value={search}
                    maxLength={metadata?.constraints.search_characters}
                    onChange={(event) => {
                      onSearchChange(event.target.value);
                    }}
                    placeholder="Tìm theo tên, email hoặc số điện thoại"
                    className="pl-9"
                  />
                </div>
              </div>
              <Button type="submit" variant="outline">
                Tìm
              </Button>
            </div>
            <label
              htmlFor={archivedCheckboxId}
              className="inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-2.5 rounded-[var(--radius)] border border-border bg-muted/50 px-3"
            >
              <Checkbox
                id={archivedCheckboxId}
                checked={query.archived}
                onCheckedChange={(checked) => {
                  onQueryChange(
                    firstPage({ ...query, archived: checked === true }),
                  );
                }}
              />
              <span className="text-sm font-semibold leading-snug text-foreground whitespace-nowrap">
                Gồm hồ sơ đã gỡ
              </span>
            </label>
          </div>
          <p id={searchHintId} className="m-0 text-xs text-muted-foreground">
            Hồ sơ đã hết hạn đồng ý chỉ tìm được khi nhập đúng toàn bộ email
            hoặc số điện thoại để gia hạn; hồ sơ vẫn ẩn thông tin cho tới khi
            gia hạn xong.
          </p>
        </form>
        {loading && (
          <div
            className="grid gap-3 py-3 [&>span]:block [&>span]:h-11 [&>span]:rounded-[var(--radius)] [&>span]:bg-muted"
            role="status"
            aria-label="Đang tải hồ sơ ứng viên"
          >
            <span />
            <span />
            <span />
          </div>
        )}
        {selecting && (
          <SelectionBar
            list={selecting.list}
            noun="ứng viên"
            pageSelected={
              pageTargets.length > 0 &&
              pageState(selecting.list.selection, pageTargets) === true
            }
            hasMorePages={
              (page?.next_after ?? null) !== null || query.after !== null
            }
            disabled={selecting.disabled}
            onDelete={selecting.onDelete}
            selectPageRef={selectPageRef}
          />
        )}
        {page && (
          <>
            <Table
              containerLabel="Danh sách ứng viên, có thể cuộn ngang"
              className="candidate-table"
            >
              <TableCaption className="bg-muted/40 px-4 py-3 text-left text-sm text-muted-foreground">
                Ứng viên trong phạm vi quyền hiện tại
              </TableCaption>
              <TableHeader>
                <TableRow>
                  {selecting && (
                    <TableHead className="w-12">
                      <SelectPageCheckbox
                        items={pageTargets}
                        list={selecting.list}
                        checkboxRef={selectPageRef}
                      />
                    </TableHead>
                  )}
                  <TableHead>Ứng viên</TableHead>
                  <TableHead>Liên hệ</TableHead>
                  <TableHead>Đồng ý</TableHead>
                  <TableHead className="text-right">Thao tác</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {page.items.map((item) => {
                  const target = candidateTarget(item);
                  return (
                    <TableRow
                      key={item.id}
                      data-state={
                        selectedId === item.id ? "selected" : undefined
                      }
                    >
                      {selecting && (
                        <TableCell className="w-12">
                          <SelectRowCheckbox
                            item={target}
                            list={selecting.list}
                          />
                        </TableCell>
                      )}
                      <TableCell className="min-w-[8.5rem] whitespace-normal">
                        <strong className="block font-semibold text-foreground">
                          {item.display_name ?? "Hồ sơ hạn chế truy cập"}
                        </strong>
                        {item.display_name === null && (
                          <span className="mt-0.5 block text-xs tabular-nums text-muted-foreground">
                            {shortCandidateId(item.id)}
                          </span>
                        )}
                        {item.archived_at && (
                          <span className="mt-0.5 block text-xs whitespace-nowrap text-muted-foreground">
                            Đã gỡ khỏi danh sách
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="min-w-[180px]">
                        <span
                          className={
                            item.email
                              ? "block font-mono text-xs text-foreground"
                              : "block text-xs text-muted-foreground"
                          }
                        >
                          {contactText(
                            item.email,
                            item.consent_status,
                            "email",
                          )}
                        </span>
                        <span
                          className={
                            item.phone
                              ? "mt-0.5 block font-mono text-xs tabular-nums text-muted-foreground"
                              : "mt-0.5 block text-xs text-muted-foreground"
                          }
                        >
                          {contactText(
                            item.phone,
                            item.consent_status,
                            "phone",
                          )}
                        </span>
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        <ConsentBadge record={item} />
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-right">
                        <div className="inline-flex items-center justify-end gap-2">
                          <Button
                            variant="outline"
                            size="sm"
                            data-candidate-id={item.id}
                            aria-label={`Xem ${item.display_name ?? `hồ sơ hạn chế truy cập ${shortCandidateId(item.id)}`}`}
                            onClick={() => {
                              onSelect(item.id);
                            }}
                          >
                            Xem
                          </Button>
                          {onDelete && item.eligibility.can_request_erasure && (
                            <Button
                              variant="destructive"
                              size="sm"
                              disabled={eraseDisabled}
                              aria-label={`Xóa ${target.label}`}
                              onClick={() => {
                                onDelete(target);
                              }}
                            >
                              Xóa
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            {!page.items.length && (
              <UiStateNotice
                kind="empty"
                title="Không có hồ sơ trong kết quả hiện tại"
              >
                {syntheticAttestation
                  ? "Đổi từ khóa hoặc thêm hồ sơ tổng hợp với nguồn và đồng ý hợp lệ."
                  : "Đổi từ khóa hoặc thêm hồ sơ với nguồn và đồng ý hợp lệ."}
              </UiStateNotice>
            )}
            <div className="candidate-pagination flex flex-wrap items-center justify-end gap-2.5 pt-1">
              <span className="mr-auto text-sm text-muted-foreground tabular-nums">
                Hiển thị {page.items.length} hồ sơ trong trang này
              </span>
              <Button
                variant="outline"
                disabled={query.after === null || loading}
                onClick={() => {
                  onQueryChange(firstPage(query));
                }}
              >
                Về trang đầu
              </Button>
              <Button
                variant="outline"
                disabled={query.before.length === 0 || loading}
                onClick={() => {
                  onQueryChange(previousPage(query));
                }}
              >
                Trang trước
              </Button>
              <Button
                variant="outline"
                disabled={!page.next_after || loading}
                onClick={() => {
                  if (page.next_after)
                    onQueryChange(nextPage(query, page.next_after));
                }}
              >
                Trang tiếp
              </Button>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
