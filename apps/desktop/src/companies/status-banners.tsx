import type { RefObject } from "react";
import { IconEye, IconPlus } from "@tabler/icons-react";
import { UiStateNotice } from "@cv/ui";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import { InfoHint } from "@cv/ui/components/ui/info-hint";
import type {
  Company,
  CompanyCommand,
  CompanyFailure,
} from "@cv/api-client/company";
import { staleRefreshNotice } from "../refresh";
import type {
  CompanyActionButtonProps,
  CompanyActionKind,
} from "./detail-card";

export function CompanyBlockedNotice({ onRecheck }: { onRecheck: () => void }) {
  return (
    <div data-cv-screen="">
      <UiStateNotice kind="error" title="Kết nối gián đoạn">
        <p className="m-0">
          Kiểm tra kết nối rồi chọn “Kiểm tra lại” để xác nhận quyền truy cập.
        </p>
        <div className="mt-3">
          <Button variant="outline" onClick={onRecheck}>
            Kiểm tra lại
          </Button>
        </div>
      </UiStateNotice>
    </div>
  );
}

type CompanyWorkspaceBannersProps = (
  | {
      presentation: "companies";
      selectedId: string | null;
    }
  | {
      presentation: "positions";
      selectedId: string;
    }
) & {
  company: Company | null;
  headerRef: RefObject<HTMLHeadingElement | null>;
  hideHeading?: boolean | undefined;
  canRead: boolean;
  canWrite: boolean;
  accessLoading: boolean;
  actionProps: (kind: CompanyActionKind) => CompanyActionButtonProps;
  onOpenCreate: () => void;
  showPendingNotice: boolean;
  pendingNoticeId: string;
  resumeWaiting: boolean;
  onResumePending: () => void;
  successMessage: string;
  stale: boolean;
  suggestions: CompanyCommand["duplicate_suggestions"];
  failure: CompanyFailure | null;
  onReloadAll: () => void;
  onReloadAccess: () => void;
};

export function CompanyWorkspaceBanners(props: CompanyWorkspaceBannersProps) {
  const {
    company,
    headerRef,
    hideHeading = false,
    canRead,
    canWrite,
    accessLoading,
    actionProps,
    onOpenCreate,
    showPendingNotice,
    pendingNoticeId,
    resumeWaiting,
    onResumePending,
    successMessage,
    stale,
    suggestions,
    failure,
    onReloadAll,
    onReloadAccess,
  } = props;
  const isPositions = props.presentation === "positions";
  const HeadingTag = isPositions ? "h2" : "h1";
  const headingTitle = isPositions
    ? (company?.name ?? "Vị trí tuyển dụng của công ty")
    : props.selectedId
      ? "Chi tiết công ty"
      : "Công ty";
  const headingHint = isPositions
    ? canWrite
      ? "Quản lý vị trí, mô tả công việc và bộ tiêu chí của công ty này."
      : "Tra cứu vị trí, mô tả công việc và bộ tiêu chí đã duyệt của công ty này."
    : canWrite
      ? "Thông tin doanh nghiệp khách hàng và nhân viên phụ trách tuyển dụng."
      : "Tra cứu thông tin doanh nghiệp khách hàng khi đối chiếu hồ sơ (chế độ chỉ đọc).";

  return (
    <>
      {!hideHeading && (
        <section className="company-heading flex flex-wrap items-center justify-between gap-4 [&>h1]:outline-offset-[6px] [&>h2]:outline-offset-[6px]">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <HeadingTag
              ref={headerRef}
              tabIndex={-1}
              className="text-2xl font-bold text-foreground"
            >
              {headingTitle}
            </HeadingTag>
            <InfoHint label={`Thông tin mục ${headingTitle}`}>
              {headingHint}
            </InfoHint>
            {canRead && !canWrite && (
              <Badge variant="secondary" size="sm">
                <IconEye className="size-3.5" aria-hidden="true" />
                Chỉ đọc
              </Badge>
            )}
          </div>
          {props.presentation === "companies" &&
            !props.selectedId &&
            canWrite && (
              <Button
                variant="default"
                {...actionProps("create")}
                onClick={onOpenCreate}
              >
                <IconPlus className="size-4" aria-hidden="true" />
                Thêm công ty
              </Button>
            )}
        </section>
      )}
      {showPendingNotice && (
        <UiStateNotice kind="info" title="Chưa xác nhận kết quả lưu">
          <p id={pendingNoticeId} className="m-0">
            Xác nhận lần lưu trước để mở các thao tác còn lại.
          </p>
          <div className="mt-3">
            <Button
              variant="outline"
              aria-disabled={resumeWaiting || undefined}
              onClick={(event) => {
                if (resumeWaiting) {
                  event.preventDefault();
                  return;
                }
                onResumePending();
              }}
            >
              Tiếp tục thao tác
            </Button>
          </div>
        </UiStateNotice>
      )}
      {successMessage && (
        <UiStateNotice kind="success" title={successMessage} />
      )}
      {stale && canRead && (
        <UiStateNotice kind="info" title={staleRefreshNotice} />
      )}
      {suggestions.length > 0 && (
        <UiStateNotice kind="info" title="Có công ty trùng tên">
          <p className="m-0">
            Các công ty vẫn được lưu riêng. Mở từng công ty để kiểm tra thông
            tin:
          </p>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            {suggestions.map((item) => (
              <li key={item.id}>
                <a
                  href={`#companies/${encodeURIComponent(item.id)}`}
                  className="font-semibold text-[var(--brand-text)] underline underline-offset-4"
                >
                  {item.name}
                </a>
              </li>
            ))}
          </ul>
        </UiStateNotice>
      )}
      {failure && (
        <UiStateNotice
          kind={failure.code === "DUPLICATE_SUGGESTIONS" ? "info" : "error"}
          title={failure.message}
        >
          <div className="mt-3">
            <Button variant="outline" onClick={onReloadAll}>
              Tải lại
            </Button>
          </div>
        </UiStateNotice>
      )}
      {!canRead && (
        <UiStateNotice
          kind={accessLoading ? "loading" : "denied"}
          title={
            accessLoading
              ? "Đang kiểm tra quyền xem công ty…"
              : "Chưa có quyền xem công ty"
          }
        >
          <div className="mt-3">
            <Button
              variant="outline"
              disabled={accessLoading}
              onClick={onReloadAccess}
            >
              Kiểm tra lại quyền
            </Button>
          </div>
        </UiStateNotice>
      )}
    </>
  );
}

export function CompanyLoadingNotice() {
  return (
    <UiStateNotice kind="loading" title="Đang tải công ty…">
      <div
        className="grid gap-3 pt-3 [&>i]:block [&>i]:h-4 [&>i]:w-full [&>i]:rounded-[var(--radius)] [&>i]:bg-muted"
        aria-hidden="true"
      >
        <i />
        <i />
        <i />
      </div>
    </UiStateNotice>
  );
}
