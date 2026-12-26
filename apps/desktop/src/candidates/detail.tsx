import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { IconChevronDown, IconEdit } from "@tabler/icons-react";
import { UiStateNotice } from "@cv/ui";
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
import { contactText } from "./consent";
import { ConsentBadge } from "./consent-badge";
import { policyLabels, sourceLabels } from "./form";
import { FoldButton } from "../fold-button";
import {
  candidateHistoryReason,
  formatTimestamp,
  policyOwnerRoleLabel,
} from "../format";
import { CandidateDuplicateReview } from "./duplicate-review";
import type { PdfPresence } from "./use-pdf-presence";

export const actionLabels = {
  create: "Tạo hồ sơ",
  edit: "Hiệu chỉnh",
  archive: "Gỡ khỏi danh sách",
  restore: "Đưa lại vào danh sách",
  withdraw: "Rút lại đồng ý",
  renew: "Gia hạn đồng ý",
};

/** First and last name initials, ignoring parenthetical notes and punctuation. */
export function candidateInitials(
  displayName: string | null | undefined,
): string {
  if (!displayName) return "?";
  const cleaned = displayName
    .replace(/\([^)]*(?:\)|$)/gu, " ")
    .replace(/\[[^\]]*(?:\]|$)/gu, " ")
    .trim();
  const letters = cleaned
    .split(/\s+/u)
    .map((part) => /\p{L}/u.exec(part)?.[0] ?? "")
    .filter((letter) => letter.length > 0);
  const first = letters[0];
  if (!first) return "?";
  if (letters.length === 1) return first.toLocaleUpperCase("vi");
  const last = letters[letters.length - 1];
  return `${first}${last ?? ""}`.toLocaleUpperCase("vi");
}

function isNumericTimestamp(formatted: string): boolean {
  return /^\d/u.test(formatted);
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
  pdfPresence,
  onRetryPdfCheck,
  documents,
  applications,
  erasure,
}: {
  record: Candidate;
  history: CandidateHistory | null;
  duplicates: CandidateDuplicates | null;
  onEdit: () => void;
  onAction: (action: "archive" | "restore" | "withdraw" | "renew") => void;
  onSelect: (id: string) => void;
  onHistoryMore: () => void;
  disabled: boolean;
  /** Current CV list check state; only `"empty"` enables direct profile editing. */
  pdfPresence: PdfPresence;
  onRetryPdfCheck?: (() => void) | undefined;
  documents?: ReactNode;
  applications?: ReactNode;
  erasure?: ReactNode;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const idPrefix = useId();
  const versionId = `${idPrefix}-version`;
  const moreActionsId = `${idPrefix}-more-actions`;
  const [versionOpen, setVersionOpen] = useState(false);
  const [moreActionsOpen, setMoreActionsOpen] = useState(false);
  useEffect(() => {
    heading.current?.focus();
    setVersionOpen(false);
    setMoreActionsOpen(false);
  }, [record.id]);
  const initials = candidateInitials(record.display_name);
  const consentExpiryText = formatTimestamp(record.consent_expires_at);
  const consentExpiryMono = isNumericTimestamp(consentExpiryText);

  return (
    <article
      className="candidate-detail min-w-0 space-y-5 [&_h2]:[overflow-wrap:anywhere] [&_h3]:[overflow-wrap:anywhere]"
      aria-label="Chi tiết ứng viên"
    >
      <Card className="border-[var(--brand-mark)]/25 shadow-[var(--shadow-panel)] dark:border-border">
        <CardContent className="flex flex-wrap items-center justify-between gap-4 pt-5">
          <div className="flex min-w-0 items-center gap-3.5">
            <span
              className="grid size-12 shrink-0 place-items-center rounded-[var(--radius)] bg-primary text-base font-bold text-primary-foreground shadow-[var(--shadow-xs)]"
              aria-hidden="true"
            >
              {initials}
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2
                  ref={heading}
                  tabIndex={-1}
                  className="m-0 text-2xl font-bold break-words text-foreground"
                >
                  {record.display_name ?? "Hồ sơ hạn chế truy cập"}
                </h2>
                <ConsentBadge record={record} />
                {record.archived_at && (
                  <Badge variant="secondary">Đã gỡ khỏi danh sách</Badge>
                )}
              </div>
              <p className="m-0 mt-1 text-sm text-muted-foreground">
                Đồng ý có hiệu lực đến{" "}
                <time
                  dateTime={record.consent_expires_at}
                  title={record.consent_expires_at}
                  className={
                    consentExpiryMono
                      ? "font-mono font-semibold text-foreground tabular-nums"
                      : "font-semibold text-foreground"
                  }
                >
                  {consentExpiryText}
                </time>
              </p>
              <div className="mt-1">
                <FoldButton
                  open={versionOpen}
                  onToggle={() => {
                    setVersionOpen((was) => !was);
                  }}
                  controls={versionId}
                  className="text-xs font-medium text-muted-foreground"
                >
                  Thông tin phiên bản
                </FoldButton>
                <div id={versionId} hidden={!versionOpen}>
                  {versionOpen && (
                    <p className="m-0 text-sm text-muted-foreground">
                      Phiên bản hồ sơ{" "}
                      <span className="font-mono font-semibold text-foreground tabular-nums">
                        {record.revision}
                      </span>
                    </p>
                  )}
                </div>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {record.consent_status !== "active" && (
        <UiStateNotice
          kind="denied"
          title={
            record.consent_status === "expired"
              ? "Đồng ý đã hết hạn"
              : "Đồng ý đã được rút lại"
          }
        >
          {record.consent_status === "expired"
            ? "Liên hệ, nguồn, lịch sử và gợi ý trùng không được hiển thị trong trạng thái này. Nếu ứng viên đồng ý tiếp, bấm Gia hạn đồng ý để mở lại hồ sơ cùng CV, ứng tuyển và điểm chấm."
            : "Liên hệ, nguồn, lịch sử và gợi ý trùng không được hiển thị trong trạng thái này."}
        </UiStateNotice>
      )}

      <Card>
        <section aria-label="Thông tin hồ sơ">
          <CardHeader className="pb-3">
            <CardTitle>Thông tin hồ sơ</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="candidate-facts m-0 grid grid-cols-1 gap-3 md:grid-cols-2 [&_dd]:mt-1 [&_dd]:ml-0 [&_dd]:whitespace-pre-wrap [&_dd]:[overflow-wrap:anywhere]">
              <div className="rounded-[var(--radius)] border border-border bg-muted/45 p-3">
                <dt className="text-xs font-semibold text-muted-foreground">
                  Email
                </dt>
                <dd
                  className={
                    record.email
                      ? "font-mono text-sm text-foreground"
                      : "text-sm text-muted-foreground"
                  }
                >
                  {contactText(record.email, record.consent_status, "email")}
                </dd>
              </div>
              <div className="rounded-[var(--radius)] border border-border bg-muted/45 p-3">
                <dt className="text-xs font-semibold text-muted-foreground">
                  Số điện thoại
                </dt>
                <dd
                  className={
                    record.phone
                      ? "font-mono text-sm tabular-nums text-foreground"
                      : "text-sm text-muted-foreground"
                  }
                >
                  {contactText(record.phone, record.consent_status, "phone")}
                </dd>
              </div>
              <div className="rounded-[var(--radius)] border border-border bg-muted/45 p-3">
                <dt className="text-xs font-semibold text-muted-foreground">
                  CV này từ đâu có?
                </dt>
                <dd className="text-sm font-medium text-foreground">
                  {record.source_kind
                    ? sourceLabels[record.source_kind]
                    : "Không hiển thị"}
                </dd>
              </div>
              <div className="rounded-[var(--radius)] border border-border bg-muted/45 p-3">
                <dt className="text-xs font-semibold text-muted-foreground">
                  Ghi rõ thêm về nguồn
                </dt>
                <dd className="text-sm text-foreground">
                  {record.source_description ?? "Không hiển thị"}
                </dd>
              </div>
            </dl>
          </CardContent>
        </section>
      </Card>

      {documents}

      {applications}

      <Card>
        <CardContent className="space-y-3 pt-5">
          <div className="candidate-actions flex flex-wrap items-center gap-2.5">
            {pdfPresence === "empty" && record.eligibility.can_edit && (
              <Button variant="default" disabled={disabled} onClick={onEdit}>
                <IconEdit className="size-4" aria-hidden="true" />
                Sửa hồ sơ
              </Button>
            )}
            <Button
              variant={
                record.consent_status === "expired" ? "default" : "outline"
              }
              disabled={disabled || !record.eligibility.can_renew}
              onClick={() => {
                onAction("renew");
              }}
            >
              Gia hạn đồng ý
            </Button>
          </div>
          {record.eligibility.can_edit && pdfPresence === "present" && (
            <p className="m-0 text-sm text-muted-foreground">
              Hồ sơ đã có CV nên không sửa trực tiếp được. Nếu sai tên hoặc liên
              hệ: gỡ hồ sơ này khỏi danh sách rồi nạp lại CV với thông tin đúng.
              Điểm đã chấm không chuyển sang hồ sơ mới. Nếu chỉ cần kéo dài thời
              hạn, dùng Gia hạn đồng ý.
            </p>
          )}
          {record.eligibility.can_edit && pdfPresence === "loading" && (
            <p role="status" className="m-0 text-sm text-muted-foreground">
              Đang kiểm tra danh sách CV nên tạm khóa sửa hồ sơ.
            </p>
          )}
          {record.eligibility.can_edit && pdfPresence === "failed" && (
            <div className="flex flex-wrap items-center gap-2.5 text-sm text-muted-foreground">
              <p className="m-0">
                Chưa kiểm tra được danh sách CV nên tạm khóa sửa hồ sơ. Thử lại
                hoặc bấm Tải lại ở mục Tài liệu CV.
              </p>
              {onRetryPdfCheck && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={onRetryPdfCheck}
                >
                  Thử lại
                </Button>
              )}
            </div>
          )}
          <div className="border-t border-border pt-2">
            <FoldButton
              open={moreActionsOpen}
              onToggle={() => {
                setMoreActionsOpen((was) => !was);
              }}
              controls={moreActionsId}
            >
              Thao tác khác
            </FoldButton>
            <div
              id={moreActionsId}
              hidden={!moreActionsOpen}
              className={moreActionsOpen ? "space-y-3 pt-3" : undefined}
            >
              {moreActionsOpen && (
                <>
                  <div className="flex flex-wrap items-center gap-2.5">
                    {record.archived_at ? (
                      <Button
                        variant="outline"
                        disabled={disabled || !record.eligibility.can_restore}
                        onClick={() => {
                          onAction("restore");
                        }}
                      >
                        Đưa lại vào danh sách
                      </Button>
                    ) : (
                      <Button
                        variant="outline"
                        disabled={disabled || !record.eligibility.can_archive}
                        onClick={() => {
                          onAction("archive");
                        }}
                      >
                        Gỡ khỏi danh sách
                      </Button>
                    )}
                    <Button
                      variant="destructive"
                      disabled={disabled || !record.eligibility.can_withdraw}
                      onClick={() => {
                        onAction("withdraw");
                      }}
                    >
                      Ứng viên rút lại đồng ý…
                    </Button>
                  </div>
                  <p className="m-0 text-sm text-muted-foreground">
                    Gỡ khỏi danh sách vẫn giữ lịch sử. Đưa lại vào danh sách cần
                    đồng ý và chính sách còn hiệu lực.{" "}
                    {record.eligibility.can_request_erasure
                      ? "Quản trị viên có thể xóa vĩnh viễn dữ liệu của hồ sơ này; thao tác không hoàn tác được."
                      : "Chỉ quản trị viên được xóa vĩnh viễn dữ liệu, và chỉ khi chính sách xóa của hồ sơ cho phép."}
                  </p>
                </>
              )}
            </div>
          </div>
        </CardContent>
      </Card>

      {erasure}

      {record.consent_status === "active" && (
        <CandidateDuplicateReview
          key={record.id}
          duplicates={duplicates}
          onSelect={onSelect}
        />
      )}

      <Card>
        <details className="group [overflow-wrap:anywhere]">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-[var(--radius-card)] px-5 py-3 text-base font-semibold leading-snug text-card-foreground focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
            <span>Nguồn và chính sách đã ghi nhận</span>
            <IconChevronDown
              className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180 motion-reduce:transition-none"
              aria-hidden="true"
            />
          </summary>
          <section aria-label="Nguồn và chính sách đã ghi nhận">
            <CardContent className="space-y-3 pt-1">
              <p className="m-0 text-sm text-muted-foreground">
                Nhân viên ghi nhận và chịu trách nhiệm về hiệu chỉnh. Nội dung
                chưa được xác minh độc lập.
              </p>
              <dl className="candidate-facts m-0 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 [&_dd]:mt-1 [&_dd]:ml-0 [&_dd]:whitespace-pre-wrap [&_dd]:[overflow-wrap:anywhere]">
                {record.policy_pins.map((pin) => {
                  const pinExpiryText = formatTimestamp(pin.expires_at);
                  return (
                    <div
                      key={pin.kind}
                      className="flex flex-col gap-1 rounded-[var(--radius)] border border-border bg-muted/45 p-3.5"
                    >
                      <dt className="text-xs font-semibold text-muted-foreground">
                        {policyLabels[pin.kind]}
                      </dt>
                      <dd className="m-0 text-xs leading-relaxed text-foreground">
                        Vai trò phụ trách:{" "}
                        {policyOwnerRoleLabel(pin.owner_role)}
                        <br />
                        Hết hạn:{" "}
                        <time
                          dateTime={pin.expires_at}
                          title={pin.expires_at}
                          className={
                            isNumericTimestamp(pinExpiryText)
                              ? "font-mono tabular-nums"
                              : undefined
                          }
                        >
                          {pinExpiryText}
                        </time>
                        <br />
                        Phiên bản:{" "}
                        <span className="font-mono font-semibold">
                          {pin.version}
                        </span>
                      </dd>
                    </div>
                  );
                })}
              </dl>
            </CardContent>
          </section>
        </details>
      </Card>

      {history && (
        <Card>
          <details className="group [overflow-wrap:anywhere]">
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-[var(--radius-card)] px-5 py-3 text-base font-semibold leading-snug text-card-foreground focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
              <span>Lịch sử nguồn và hiệu chỉnh</span>
              <IconChevronDown
                className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180 motion-reduce:transition-none"
                aria-hidden="true"
              />
            </summary>
            <section aria-label="Lịch sử nguồn và hiệu chỉnh">
              <CardContent className="space-y-4 pt-1">
                <ol className="candidate-history m-0 list-none space-y-3 p-0 [overflow-wrap:anywhere]">
                  {history.items.map((item) => {
                    const observedText = formatTimestamp(item.observed_at);
                    return (
                      <li
                        key={item.revision}
                        className="space-y-1.5 rounded-[var(--radius)] border border-border bg-muted/45 p-4"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <strong className="text-sm font-semibold text-foreground">
                            Phiên bản {item.revision}:{" "}
                            {actionLabels[item.action]}
                          </strong>
                          <span className="text-xs text-muted-foreground">
                            Thời điểm:{" "}
                            <time
                              dateTime={item.observed_at}
                              title={item.observed_at}
                              className={
                                isNumericTimestamp(observedText)
                                  ? "font-mono tabular-nums"
                                  : undefined
                              }
                            >
                              {observedText}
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
                            <p className="m-0">
                              Mã người ghi nhận:{" "}
                              <span className="font-mono">{item.actor_id}</span>
                            </p>
                            <p className="m-0">
                              Thời điểm gốc:{" "}
                              <span className="font-mono">
                                {item.observed_at}
                              </span>
                            </p>
                            {item.action === "create" &&
                              item.reason === "staff_entry" && (
                                <p className="m-0">
                                  Mã ghi nhận gốc:{" "}
                                  <span className="font-mono">
                                    {item.reason}
                                  </span>
                                </p>
                              )}
                          </div>
                        </details>
                        <p className="m-0 text-sm text-foreground">
                          {candidateHistoryReason(item.action, item.reason)}
                        </p>
                        {item.action === "renew" &&
                          item.record.consent_expires_at && (
                            <p className="m-0 text-sm text-foreground">
                              Đồng ý mới có hiệu lực đến{" "}
                              {formatTimestamp(item.record.consent_expires_at)}.
                            </p>
                          )}
                        <p className="m-0 text-sm text-foreground">
                          Ghi nhận nguồn:{" "}
                          {item.record.source_description ?? "Không hiển thị"}
                        </p>
                        <p className="m-0 text-xs text-muted-foreground">
                          Lời ghi nhận của nhân viên, chưa xác minh độc lập.
                        </p>
                      </li>
                    );
                  })}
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
          </details>
        </Card>
      )}
    </article>
  );
}
