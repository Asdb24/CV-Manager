import {
  IconArchive,
  IconBriefcase2,
  IconCheck,
  IconEye,
  IconTrash,
} from "@tabler/icons-react";
import { UiStateNotice } from "@cv/ui";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import type { Company, CompanyOwner } from "@cv/api-client/company";
import type { PendingCompanyCommand } from "./commands";

export type CompanyActionKind = PendingCompanyCommand["kind"] | "delete";

export type CompanyActionButtonProps = {
  disabled: boolean;
  "aria-describedby": string | undefined;
};

export function CompanyDetailCard({
  company,
  owners,
  canWrite = true,
  actionProps,
  onOpen,
  onDelete,
}: {
  company: Company;
  owners: CompanyOwner[];
  canWrite?: boolean;
  actionProps: (kind: CompanyActionKind) => CompanyActionButtonProps;
  onOpen: (kind: PendingCompanyCommand["kind"]) => void;
  /** Only for someone who may delete a company. */
  onDelete?: (() => void) | undefined;
}) {
  const deleteButton = onDelete && (
    <Button
      type="button"
      variant="destructive"
      {...actionProps("delete")}
      onClick={onDelete}
    >
      <IconTrash className="size-4" aria-hidden="true" />
      Xóa vĩnh viễn công ty
    </Button>
  );
  return (
    <div className="grid min-w-0 grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] [&_dd]:min-w-0 [&_dd]:[overflow-wrap:anywhere]">
      <article
        className="company-detail flex flex-col gap-5 rounded-[var(--radius-card)] border border-[var(--brand-mark)]/25 bg-card p-6 text-card-foreground shadow-[var(--shadow-panel)] dark:border-border"
        aria-label="Thông tin công ty đã lưu"
      >
        <div className="company-detail-heading flex flex-wrap items-center justify-between gap-3">
          <h2 className="m-0 text-xl font-bold break-words text-foreground">
            {company.name}
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            {!canWrite && (
              <Badge variant="secondary" size="sm">
                <IconEye className="size-3.5" aria-hidden="true" />
                Chỉ đọc
              </Badge>
            )}
            <Badge
              variant={company.archived_at ? "secondary" : "success"}
              className="company-state"
            >
              {company.archived_at ? (
                <>
                  <IconArchive aria-hidden="true" />
                  Đã lưu trữ
                </>
              ) : (
                <>
                  <IconCheck aria-hidden="true" />
                  Đang hoạt động
                </>
              )}
            </Badge>
          </div>
        </div>
        <dl className="m-0 grid grid-cols-1 gap-3.5 sm:grid-cols-2">
          <div className="rounded-[var(--radius)] border border-border bg-muted/50 p-3.5">
            <dt className="text-xs font-semibold text-muted-foreground">
              Văn phòng / địa điểm
            </dt>
            <dd className="m-0 mt-1 text-sm font-semibold break-words text-foreground">
              {company.office_location ?? "Chưa có"}
            </dd>
          </div>
          <div className="rounded-[var(--radius)] border border-border bg-muted/50 p-3.5">
            <dt className="text-xs font-semibold text-muted-foreground">
              Nhân viên phụ trách
            </dt>
            <dd className="m-0 mt-1 text-sm font-semibold break-words text-foreground">
              {owners.find((owner) => owner.id === company.recruiter_owner_id)
                ?.login_name ??
                (company.recruiter_owner_id
                  ? "Người phụ trách đã ghi nhận"
                  : "Chưa có")}
            </dd>
          </div>
          <div className="rounded-[var(--radius)] border border-border bg-muted/50 p-3.5">
            <dt className="text-xs font-semibold text-muted-foreground">
              Email liên hệ
            </dt>
            <dd
              className={
                company.contact_email
                  ? "m-0 mt-1 font-mono text-sm font-medium break-words text-foreground"
                  : "m-0 mt-1 text-sm font-medium break-words text-muted-foreground"
              }
            >
              {company.contact_email ?? "Chưa có"}
            </dd>
          </div>
          <div className="rounded-[var(--radius)] border border-border bg-muted/50 p-3.5">
            <dt className="text-xs font-semibold text-muted-foreground">
              Điện thoại liên hệ
            </dt>
            <dd
              className={
                company.contact_phone
                  ? "m-0 mt-1 font-mono text-sm font-medium tabular-nums break-words text-foreground"
                  : "m-0 mt-1 text-sm font-medium break-words text-muted-foreground"
              }
            >
              {company.contact_phone ?? "Chưa có"}
            </dd>
          </div>
        </dl>
        {company.archived_at ? (
          <UiStateNotice kind="info" title="Công ty đã lưu trữ">
            <p className="m-0">
              Bạn vẫn có thể xem chi tiết nếu có quyền. Lịch sử được giữ nguyên.
            </p>
            {(canWrite || deleteButton) && (
              <div className="mt-3 flex flex-wrap items-center gap-2.5">
                {canWrite && (
                  <Button
                    variant="default"
                    {...actionProps("restore")}
                    onClick={() => {
                      onOpen("restore");
                    }}
                  >
                    Khôi phục công ty
                  </Button>
                )}
                {deleteButton}
              </div>
            )}
          </UiStateNotice>
        ) : (
          (canWrite || deleteButton) && (
            <div className="company-actions flex flex-wrap items-center gap-2.5">
              {canWrite && (
                <>
                  <Button
                    variant="outline"
                    {...actionProps("edit")}
                    onClick={() => {
                      onOpen("edit");
                    }}
                  >
                    Sửa công ty
                  </Button>
                  <Button
                    variant="outline"
                    {...actionProps("archive")}
                    onClick={() => {
                      onOpen("archive");
                    }}
                  >
                    Lưu trữ công ty
                  </Button>
                </>
              )}
              {deleteButton}
            </div>
          )
        )}
      </article>
      <section
        className="flex flex-col gap-4 rounded-[var(--radius-card)] border border-border bg-card p-6 text-card-foreground shadow-[var(--shadow-card)]"
        aria-label="Nhu cầu tuyển dụng"
      >
        <div className="flex items-center gap-2.5">
          <span className="grid size-9 shrink-0 place-items-center rounded-[var(--radius)] bg-accent text-accent-foreground">
            <IconBriefcase2 className="size-4" aria-hidden="true" />
          </span>
          <h2 className="m-0 text-base font-semibold text-foreground">
            Nhu cầu tuyển dụng
          </h2>
        </div>
        <p className="m-0 text-sm text-muted-foreground">
          Xem vị trí, mô tả công việc và bộ tiêu chí của công ty này.
        </p>
        <div className="flex flex-wrap items-center gap-2.5">
          <a
            href={`#positions/${encodeURIComponent(company.id)}`}
            className="inline-flex min-h-11 items-center gap-2 rounded-[var(--radius)] border border-[var(--control-border)] bg-card px-4 py-2 text-sm font-semibold text-[var(--brand-text)] shadow-[var(--shadow-xs)] transition-colors hover:border-input hover:bg-accent hover:text-accent-foreground"
          >
            Xem vị trí tuyển dụng
          </a>
        </div>
      </section>
    </div>
  );
}
