import type { RefObject } from "react";
import { IconArrowLeft, IconPlus, IconUpload } from "@tabler/icons-react";
import { UiStateNotice } from "@cv/ui";
import { Button } from "@cv/ui/components/ui/button";
import { InfoHint } from "@cv/ui/components/ui/info-hint";
import { accessCheckFailedNotice, staleRefreshNotice } from "../refresh";
import type { CandidateFailure } from "./client";
import type { CandidateCommand } from "./commands";

export function CandidateWorkspaceBanners({
  selectedId,
  pending,
  command,
  blocked,
  canWrite,
  canRead,
  canIntake,
  hasMetadata,
  busy,
  accessLoading,
  accessFailed = false,
  failure,
  success,
  stale,
  formFailure,
  hasEditor,
  conflict,
  intakeButtonRef,
  onSelectList,
  onIntake,
  onCreate,
  onReloadAll,
  onResume,
  onReloadAccess,
  onReloadConflict,
}: {
  selectedId: string | null;
  pending: boolean;
  command: CandidateCommand | null;
  blocked: boolean;
  canWrite: boolean;
  canRead: boolean;
  canIntake: boolean;
  hasMetadata: boolean;
  busy: boolean;
  accessLoading: boolean;
  accessFailed?: boolean | undefined;
  failure: CandidateFailure | null;
  success: string;
  stale: boolean;
  formFailure: CandidateFailure | null;
  hasEditor: boolean;
  conflict: boolean;
  intakeButtonRef: RefObject<HTMLButtonElement | null>;
  onSelectList: () => void;
  onIntake: () => void;
  onCreate: () => void;
  onReloadAll: () => void;
  onResume: () => void;
  onReloadAccess: () => void;
  onReloadConflict?: (() => void) | undefined;
}) {
  return (
    <>
      <div className="candidate-heading flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h1 tabIndex={-1} className="m-0 text-2xl font-bold text-foreground">
            {selectedId ? "Hồ sơ ứng viên" : "Ứng viên"}
          </h1>
          <InfoHint
            label={`Thông tin mục ${selectedId ? "Hồ sơ ứng viên" : "Ứng viên"}`}
          >
            Quản lý hồ sơ cá nhân, nguồn và sự đồng ý đã ghi nhận.
          </InfoHint>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {selectedId !== null ? (
            <Button
              variant="outline"
              disabled={pending || !!command || blocked}
              onClick={onSelectList}
            >
              <IconArrowLeft className="size-4" aria-hidden="true" />
              Danh sách ứng viên
            </Button>
          ) : (
            <>
              <Button
                ref={intakeButtonRef}
                variant="default"
                disabled={!canIntake || busy}
                onClick={onIntake}
              >
                <IconUpload className="size-4" aria-hidden="true" />
                Nạp CV
              </Button>
              <Button
                variant="outline"
                disabled={!canWrite || !hasMetadata || busy}
                onClick={onCreate}
              >
                <IconPlus className="size-4" aria-hidden="true" />
                Thêm ứng viên không có CV
              </Button>
            </>
          )}
        </div>
      </div>
      {blocked && (
        <UiStateNotice kind="denied" title="Chưa xác nhận được quyền hiện tại">
          Kiểm tra kết nối và phiên đăng nhập để tiếp tục.
        </UiStateNotice>
      )}
      {failure && !accessFailed && (
        <UiStateNotice
          kind="error"
          title={
            failure.code === "CANDIDATE_CONFIGURATION_INVALID"
              ? "Chưa mở được danh sách ứng viên. Nhờ quản trị viên kiểm tra cấu hình, sau đó tải lại."
              : failure.message
          }
        >
          <div className="mt-3">
            <Button variant="outline" onClick={onReloadAll}>
              Tải lại
            </Button>
          </div>
        </UiStateNotice>
      )}
      {success && <UiStateNotice kind="success" title={success} />}
      {stale && canRead && (
        <UiStateNotice kind="info" title={staleRefreshNotice} />
      )}
      {command && (
        <UiStateNotice
          kind="conflict"
          title={
            pending ? "Đang chờ kết quả lưu" : "Chưa biết đã lưu được chưa"
          }
        >
          <p className="m-0">
            Bấm “Kiểm tra lại” để xác nhận lần lưu trước. Chưa tạo thêm hồ sơ
            mới khi kết quả chưa rõ.
          </p>
          <div className="mt-3">
            <Button
              variant="outline"
              disabled={pending || blocked || !canWrite}
              onClick={onResume}
            >
              {command.active ? "Đang chờ kết quả…" : "Kiểm tra lại"}
            </Button>
          </div>
        </UiStateNotice>
      )}
      {formFailure && !hasEditor && (
        <UiStateNotice
          kind={conflict ? "conflict" : "error"}
          title={formFailure.message}
        >
          {conflict && onReloadConflict && (
            <div className="mt-3">
              <Button variant="outline" onClick={onReloadConflict}>
                Tải lại
              </Button>
            </div>
          )}
        </UiStateNotice>
      )}
      {!canRead && !blocked && (
        <UiStateNotice
          kind={accessLoading ? "loading" : accessFailed ? "error" : "denied"}
          title={
            accessLoading
              ? "Đang xác nhận quyền xem hồ sơ…"
              : accessFailed
                ? accessCheckFailedNotice
                : "Chưa có quyền xem hồ sơ ứng viên"
          }
        >
          {accessFailed && (
            <p className="m-0">
              {failure?.message ??
                "Kiểm tra kết nối rồi bấm Kiểm tra lại quyền."}
            </p>
          )}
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
