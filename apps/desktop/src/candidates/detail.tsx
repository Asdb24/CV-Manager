import { useEffect, useRef, type ReactNode } from "react";
import { IconEdit } from "@tabler/icons-react";
import { StateNotice } from "@cv/ui";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@cv/ui/components/ui/card";
import type {
  Candidate,
  CandidateDuplicates,
  CandidateHistory,
} from "./client";
import { policyLabels, sourceLabels } from "./form";
import {
  candidateHistoryReason,
  formatTimestamp,
  policyOwnerRoleLabel,
} from "../format";
import { CandidateDuplicateReview } from "./duplicate-review";

export const consentLabels = {
  active: "Đang có hiệu lực",
  expired: "Đã hết hạn",
  withdrawn: "Đã rút lại",
};
export const actionLabels = {
  create: "Tạo hồ sơ",
  edit: "Hiệu chỉnh",
  archive: "Gỡ khỏi danh sách",
  restore: "Đưa lại vào danh sách",
  withdraw: "Rút lại đồng ý",
};

function consentBadgeVariant(status: Candidate["consent_status"]) {
  if (status === "active") return "success" as const;
  if (status === "expired") return "warning" as const;
  return "destructive" as const;
}

export function CandidateDetail({
  record,
  history,
  duplicates,
  onEdit,
  onAction,
  onSelect,
  onHistoryMore,
  disabled,
  editLocked = false,
  children,
}: {
  record: Candidate;
  history: CandidateHistory | null;
  duplicates: CandidateDuplicates | null;
  onEdit: () => void;
  onAction: (action: "archive" | "restore" | "withdraw") => void;
  onSelect: (id: string) => void;
  onHistoryMore: () => void;
  disabled: boolean;
  /** The record already has a CV: an edit would move it to a new data scope and hide the CV. */
  editLocked?: boolean;
  children?: ReactNode;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, [record.id]);
  const initials =
    record.display_name
      ?.trim()
      .split(/\s+/u)
      .slice(-2)
      .map((part) => part[0])
      .join("")
      .toLocaleUpperCase("vi") ?? "?";

  return (
    <article
      className="candidate-detail min-w-0 sketch-panel-switch space-y-5 [&_h2]:[overflow-wrap:anywhere] [&_h3]:[overflow-wrap:anywhere]"
      aria-label="Chi tiết ứng viên"
    >
      <Card className="border-[var(--brand-mark)]/25 shadow-[var(--shadow-panel)] dark:border-border">
        <CardContent className="candidate-detail-heading profile-banner flex flex-wrap items-center justify-between gap-4 pt-5">
          <div className="flex min-w-0 items-center gap-3.5">
            <span
              className="initial-circle grid size-12 shrink-0 place-items-center rounded-[var(--radius)] bg-primary font-mono text-base font-bold text-primary-foreground shadow-[var(--shadow-xs)]"
              aria-hidden="true"
            >
              {initials}
            </span>
            <div className="live-profile-title min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2
                  ref={heading}
                  tabIndex={-1}
                  className="m-0 text-2xl font-bold break-words text-foreground"
                >
                  {record.display_name ?? "Hồ sơ hạn chế truy cập"}
                </h2>
                <Badge variant={consentBadgeVariant(record.consent_status)}>
                  {consentLabels[record.consent_status]}
                </Badge>
                <Badge variant={record.archived_at ? "secondary" : "accent"}>
                  {record.archived_at
                    ? "Đã gỡ khỏi danh sách"
                    : "Trong danh sách"}
                </Badge>
              </div>
              <p className="m-0 mt-1 text-sm text-muted-foreground">
                Phiên bản hồ sơ{" "}
                <span className="font-mono font-semibold text-foreground tabular-nums">
                  {record.revision}
                </span>{" "}
                · Đồng ý có hiệu lực đến{" "}
                <time
                  dateTime={record.consent_expires_at}
                  className="font-mono font-semibold text-foreground"
                >
                  {formatTimestamp(record.consent_expires_at)}
                </time>
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      <div className="grid min-w-0 grid-cols-1 gap-5 lg:grid-cols-2">
        <Card>
          <section aria-label="Thông tin hồ sơ">
            <CardHeader className="pb-3">
              <CardTitle>Thông tin hồ sơ</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="candidate-facts m-0 grid gap-3 [&_dd]:mt-1 [&_dd]:ml-0 [&_dd]:whitespace-pre-wrap [&_dd]:[overflow-wrap:anywhere]">
                <div className="rounded-[var(--radius)] border border-border bg-muted/45 p-3">
                  <dt className="text-xs font-semibold text-muted-foreground">
                    Email
                  </dt>
                  <dd className="font-mono text-sm text-foreground">
                    {record.email ?? "Không hiển thị"}
                  </dd>
                </div>
                <div className="rounded-[var(--radius)] border border-border bg-muted/45 p-3">
                  <dt className="text-xs font-semibold text-muted-foreground">
                    Số điện thoại
                  </dt>
                  <dd className="font-mono text-sm tabular-nums text-foreground">
                    {record.phone ?? "Không hiển thị"}
                  </dd>
                </div>
                <div className="rounded-[var(--radius)] border border-border bg-muted/45 p-3">
                  <dt className="text-xs font-semibold text-muted-foreground">
                    Loại nguồn
                  </dt>
                  <dd className="text-sm font-medium text-foreground">
                    {record.source_kind
                      ? sourceLabels[record.source_kind]
                      : "Không hiển thị"}
                  </dd>
                </div>
                <div className="rounded-[var(--radius)] border border-border bg-muted/45 p-3">
                  <dt className="text-xs font-semibold text-muted-foreground">
                    Ghi nhận nguồn
                  </dt>
                  <dd className="text-sm text-foreground">
                    {record.source_description ?? "Không hiển thị"}
                  </dd>
                </div>
              </dl>
            </CardContent>
          </section>
        </Card>
        <Card>
          <section aria-label="Theo dõi xử lý">
            <CardHeader className="pb-3">
              <CardTitle>Theo dõi xử lý</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="candidate-facts m-0 grid gap-3 [&_dd]:mt-1 [&_dd]:ml-0 [&_dd]:whitespace-pre-wrap [&_dd]:[overflow-wrap:anywhere]">
                <div className="rounded-[var(--radius)] border border-border bg-muted/45 p-3">
                  <dt className="text-xs font-semibold text-muted-foreground">
                    Phiên bản hồ sơ
                  </dt>
                  <dd className="font-mono text-sm font-semibold tabular-nums text-foreground">
                    {record.revision}
                  </dd>
                </div>
                <div className="rounded-[var(--radius)] border border-border bg-muted/45 p-3">
                  <dt className="text-xs font-semibold text-muted-foreground">
                    Đồng ý tuyển dụng
                  </dt>
                  <dd className="text-sm font-semibold text-foreground">
                    {consentLabels[record.consent_status]}
                  </dd>
                </div>
                <div className="rounded-[var(--radius)] border border-border bg-muted/45 p-3">
                  <dt className="text-xs font-semibold text-muted-foreground">
                    Có hiệu lực đến
                  </dt>
                  <dd className="font-mono text-sm text-foreground">
                    <time dateTime={record.consent_expires_at}>
                      {formatTimestamp(record.consent_expires_at)}
                    </time>
                  </dd>
                </div>
                <div className="rounded-[var(--radius)] border border-border bg-muted/45 p-3">
                  <dt className="text-xs font-semibold text-muted-foreground">
                    Đánh giá theo vị trí
                  </dt>
                  <dd className="text-sm text-foreground">
                    Chấm trong mục Ứng tuyển, riêng cho từng vị trí
                  </dd>
                </div>
                <div className="rounded-[var(--radius)] border border-border bg-muted/45 p-3">
                  <dt className="text-xs font-semibold text-muted-foreground">
                    Người phụ trách tuyển dụng
                  </dt>
                  <dd className="text-sm text-muted-foreground">
                    Chưa có dữ liệu phân công
                  </dd>
                </div>
              </dl>
            </CardContent>
          </section>
        </Card>
      </div>

      {children}

      {record.consent_status !== "active" && (
        <StateNotice
          kind="denied"
          title={
            record.consent_status === "expired"
              ? "Đồng ý đã hết hạn"
              : "Đồng ý đã được rút lại"
          }
        >
          Liên hệ, nguồn, lịch sử và gợi ý trùng không được hiển thị trong trạng
          thái này.
        </StateNotice>
      )}

      <Card>
        <CardContent className="space-y-3 pt-5">
          <div className="candidate-actions flex flex-wrap items-center gap-2.5">
            <Button
              variant="default"
              disabled={disabled || editLocked || !record.eligibility.can_edit}
              onClick={onEdit}
            >
              <IconEdit className="size-4" aria-hidden="true" />
              Sửa hồ sơ
            </Button>
            <Button
              variant="outline"
              disabled={disabled || !record.eligibility.can_archive}
              onClick={() => {
                onAction("archive");
              }}
            >
              Gỡ khỏi danh sách
            </Button>
            <Button
              variant="outline"
              disabled={disabled || !record.eligibility.can_restore}
              onClick={() => {
                onAction("restore");
              }}
            >
              Đưa lại vào danh sách
            </Button>
            <Button
              variant="destructive"
              disabled={disabled || !record.eligibility.can_withdraw}
              onClick={() => {
                onAction("withdraw");
              }}
            >
              Rút lại đồng ý
            </Button>
          </div>
          {editLocked && record.eligibility.can_edit && (
            <p className="cv-muted m-0 text-sm text-muted-foreground">
              Hồ sơ đã có CV nên không sửa được trong ứng dụng. Lưu hiệu chỉnh
              sẽ chuyển hồ sơ sang bản dữ liệu mới, khi đó CV, hồ sơ ứng tuyển
              và đề xuất AI hiện có sẽ không còn hiển thị.
            </p>
          )}
          <p className="cv-muted m-0 text-sm text-muted-foreground">
            Gỡ khỏi danh sách vẫn giữ lịch sử. Đưa lại vào danh sách cần đồng ý
            và chính sách còn hiệu lực.{" "}
            {record.eligibility.can_request_erasure
              ? "Quản trị viên có thể xóa vĩnh viễn dữ liệu của hồ sơ này; thao tác không hoàn tác được."
              : "Chỉ quản trị viên được xóa vĩnh viễn dữ liệu, và chỉ khi chính sách xóa của hồ sơ cho phép."}
          </p>
        </CardContent>
      </Card>

      <Card>
        <section aria-label="Nguồn và chính sách đã ghi nhận">
          <CardHeader className="pb-3">
            <CardTitle>Nguồn và phiên bản chính sách</CardTitle>
            <p className="cv-muted m-0 text-sm text-muted-foreground">
              Nhân viên ghi nhận và chịu trách nhiệm về hiệu chỉnh. Nội dung
              chưa được xác minh độc lập.
            </p>
          </CardHeader>
          <CardContent>
            <dl className="candidate-facts m-0 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 [&_dd]:mt-1 [&_dd]:ml-0 [&_dd]:whitespace-pre-wrap [&_dd]:[overflow-wrap:anywhere]">
              {record.policy_pins.map((pin) => (
                <div
                  key={pin.kind}
                  className="flex flex-col gap-1 rounded-[var(--radius)] border border-border bg-muted/45 p-3.5"
                >
                  <dt className="text-xs font-semibold text-muted-foreground">
                    {policyLabels[pin.kind]}
                  </dt>
                  <dd className="m-0 text-xs leading-relaxed text-foreground">
                    Vai trò phụ trách: {policyOwnerRoleLabel(pin.owner_role)}
                    <br />
                    Hết hạn:{" "}
                    <time dateTime={pin.expires_at} className="font-mono">
                      {formatTimestamp(pin.expires_at)}
                    </time>
                    <br />
                    Phiên bản:{" "}
                    <span className="font-mono font-semibold">
                      {pin.version}
                    </span>
                  </dd>
                </div>
              ))}
            </dl>
          </CardContent>
        </section>
      </Card>

      {record.consent_status === "active" && (
        <CandidateDuplicateReview
          key={record.id}
          duplicates={duplicates}
          onSelect={onSelect}
        />
      )}

      {history && (
        <Card>
          <section aria-label="Lịch sử nguồn và hiệu chỉnh">
            <CardHeader className="pb-3">
              <CardTitle>Lịch sử nguồn và hiệu chỉnh</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <ol className="candidate-history m-0 list-none space-y-3 p-0 [overflow-wrap:anywhere]">
                {history.items.map((item) => (
                  <li
                    key={item.revision}
                    className="space-y-1.5 rounded-[var(--radius)] border border-border bg-muted/45 p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <strong className="text-sm font-semibold text-foreground">
                        Phiên bản {item.revision}: {actionLabels[item.action]}
                      </strong>
                      <span className="font-mono text-xs text-muted-foreground">
                        Thời điểm:{" "}
                        <time dateTime={item.observed_at}>
                          {formatTimestamp(item.observed_at)}
                        </time>
                      </span>
                    </div>
                    <details className="my-2 [overflow-wrap:anywhere] [&>summary]:cursor-pointer [&>summary:focus-visible]:outline-[3px] [&>summary:focus-visible]:outline-[var(--ring)] [&>summary:focus-visible]:outline-offset-2">
                      <summary className="text-xs font-medium text-muted-foreground">
                        Thông tin người ghi nhận
                      </summary>
                      <div className="mt-1.5 space-y-1 text-xs text-muted-foreground">
                        <p className="m-0">
                          Chưa có tên hiển thị của người ghi nhận.
                        </p>
                        <p className="m-0 font-mono">
                          Mã người ghi nhận: {item.actor_id}
                        </p>
                        <p className="m-0 font-mono">
                          Thời điểm gốc: {item.observed_at}
                        </p>
                        {item.action === "create" &&
                          item.reason === "staff_entry" && (
                            <p className="m-0 font-mono">
                              Mã ghi nhận gốc: {item.reason}
                            </p>
                          )}
                      </div>
                    </details>
                    <p className="m-0 text-sm text-foreground">
                      {candidateHistoryReason(item.action, item.reason)}
                    </p>
                    <p className="m-0 text-sm text-foreground">
                      Ghi nhận nguồn:{" "}
                      {item.record.source_description ?? "Không hiển thị"}
                    </p>
                    <p className="cv-muted m-0 text-xs text-muted-foreground">
                      Lời ghi nhận của nhân viên, chưa xác minh độc lập.
                    </p>
                  </li>
                ))}
              </ol>
              {history.next_after_revision !== null && (
                <Button
                  variant="outline"
                  onClick={onHistoryMore}
                  disabled={disabled}
                >
                  Xem thêm lịch sử
                </Button>
              )}
            </CardContent>
          </section>
        </Card>
      )}
    </article>
  );
}
