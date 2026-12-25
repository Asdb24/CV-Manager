import { useId, useRef } from "react";
import { IconBuildingSkyscraper, IconSearch } from "@tabler/icons-react";
import { UiStateNotice } from "@cv/ui";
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
import type { CompanyOwner, CompanyPage } from "@cv/api-client/company";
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
import { companyTarget } from "./delete-model";

export type CompanyListQuery = CursorPage & {
  q: string;
  archived: boolean;
  serial: number;
};

export function CompanyListView({
  search,
  onSearchChange,
  query,
  onSearchSubmit,
  onToggleArchived,
  onQueryChange,
  loading = false,
  page,
  owners,
  canWrite,
  onSelect,
  selecting,
}: {
  search: string;
  onSearchChange: (value: string) => void;
  query: CompanyListQuery;
  onSearchSubmit: () => void;
  onToggleArchived: (archived: boolean) => void;
  onQueryChange: (next: CompanyListQuery) => void;
  loading?: boolean | undefined;
  page: CompanyPage | null;
  owners: CompanyOwner[];
  canWrite: boolean;
  onSelect: (id: string | null) => void;
  selecting?:
    | {
        list: ListSelection;
        disabled: boolean;
        onDelete: (targets: readonly DeleteTarget[]) => void;
      }
    | undefined;
}) {
  const searchInputId = useId();
  const archivedCheckboxId = useId();
  const selectPageRef = useRef<HTMLButtonElement>(null);
  const pageTargets: DeleteTarget[] = page?.items.map(companyTarget) ?? [];

  return (
    <Card>
      <CardContent className="space-y-4 pt-5">
        <form
          className="company-search flex flex-wrap items-end justify-between gap-3"
          aria-label="Tìm công ty"
          onSubmit={(event) => {
            event.preventDefault();
            onSearchSubmit();
          }}
        >
          <div className="flex min-w-0 flex-1 flex-wrap items-end gap-2.5 sm:max-w-lg">
            <div className="flex min-w-[12rem]! flex-1 flex-col gap-1.5">
              <Label htmlFor={searchInputId}>Tìm theo tên hoặc địa điểm</Label>
              <div className="relative flex min-w-0 items-center">
                <IconSearch
                  className="pointer-events-none absolute left-3 size-4 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  id={searchInputId}
                  aria-label="Tìm theo tên hoặc địa điểm"
                  value={search}
                  maxLength={page?.constraints.search_characters}
                  onChange={(event) => {
                    onSearchChange(event.target.value);
                  }}
                  placeholder="Tìm tên công ty hoặc địa điểm"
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
                onToggleArchived(checked === true);
              }}
            />
            <span className="text-sm font-semibold leading-snug text-foreground whitespace-nowrap">
              Gồm công ty đã lưu trữ
            </span>
          </label>
        </form>
        {selecting && (
          <SelectionBar
            list={selecting.list}
            noun="công ty"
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
        {page &&
          (page.items.length ? (
            <Table
              containerLabel="Danh sách công ty khách hàng"
              className="company-table"
            >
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
                  <TableHead>Công ty</TableHead>
                  <TableHead>Liên hệ</TableHead>
                  <TableHead>Phụ trách</TableHead>
                  <TableHead>Trạng thái</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {page.items.map((item) => (
                  <TableRow key={item.id}>
                    {selecting && (
                      <TableCell className="w-12">
                        <SelectRowCheckbox
                          item={companyTarget(item)}
                          list={selecting.list}
                        />
                      </TableCell>
                    )}
                    <TableCell className="min-w-[220px]">
                      <div className="flex items-center gap-2.5">
                        <span className="grid size-8 shrink-0 place-items-center rounded-[var(--radius)] bg-accent text-accent-foreground">
                          <IconBuildingSkyscraper
                            className="size-4"
                            aria-hidden="true"
                          />
                        </span>
                        <div className="min-w-0">
                          <a
                            href={`#companies/${encodeURIComponent(item.id)}`}
                            className="font-semibold text-[var(--brand-text)] underline-offset-4 hover:underline"
                            onClick={(event) => {
                              event.preventDefault();
                              onSelect(item.id);
                            }}
                          >
                            {item.name}
                          </a>
                          <span className="mt-0.5 block text-xs text-muted-foreground">
                            {item.office_location ?? "Chưa ghi địa điểm"}
                          </span>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="min-w-[180px]">
                      <span
                        className={
                          item.contact_email
                            ? "block font-mono text-xs text-foreground"
                            : "block text-xs text-muted-foreground"
                        }
                      >
                        {item.contact_email ?? "Chưa có email"}
                      </span>
                      <span
                        className={
                          item.contact_phone
                            ? "mt-0.5 block font-mono text-xs tabular-nums text-muted-foreground"
                            : "mt-0.5 block text-xs text-muted-foreground"
                        }
                      >
                        {item.contact_phone ?? "Chưa có điện thoại"}
                      </span>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      {owners.find(
                        (owner) => owner.id === item.recruiter_owner_id,
                      )?.login_name ??
                        (item.recruiter_owner_id
                          ? "Đã có người phụ trách"
                          : "Chưa có")}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      <Badge
                        className="whitespace-nowrap"
                        variant={item.archived_at ? "secondary" : "success"}
                      >
                        {item.archived_at ? "Đã lưu trữ" : "Đang hoạt động"}
                      </Badge>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : (
            <UiStateNotice
              kind="empty"
              title={
                query.q
                  ? "Không tìm thấy công ty phù hợp"
                  : "Chưa có công ty trong danh sách"
              }
            >
              {query.q
                ? "Đổi từ khóa hoặc kiểm tra bộ lọc “Gồm công ty đã lưu trữ”."
                : canWrite
                  ? "Chọn “Thêm công ty” để tạo thông tin công ty."
                  : "Liên hệ quản trị viên nếu cần thêm công ty."}
            </UiStateNotice>
          ))}
        {page && (
          <div className="company-pagination flex flex-wrap items-center justify-end gap-2.5 pt-1">
            <span className="mr-auto text-sm text-muted-foreground tabular-nums">
              {page.items.length} công ty trong trang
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
        )}
      </CardContent>
    </Card>
  );
}
