import { useEffect, useId, useRef } from "react";
import { UiStateNotice } from "@cv/ui";
import { Button } from "@cv/ui/components/ui/button";
import { Checkbox } from "@cv/ui/components/ui/checkbox";
import { Input } from "@cv/ui/components/ui/input";
import { Label } from "@cv/ui/components/ui/label";
import { Textarea } from "@cv/ui/components/ui/textarea";
import {
  formatTimestamp,
  localDateTimeOf,
  paragraphLength,
  zonedTimestampOf,
} from "../format";
import { ParagraphCount } from "../paragraph-count";
import type { Candidate, CandidateFailure } from "./client";
import { latestConsentEnd } from "./consent";
import type { CandidateDraft } from "./draft";

export function RenewalForm({
  base,
  draft,
  onDraftChange,
  reason,
  onReasonChange,
  limit,
  busy,
  pending,
  resuming = false,
  resumeDisabled = false,
  failure,
  onSubmit,
  onResume,
  onClose,
}: {
  base: Candidate;
  draft: CandidateDraft;
  onDraftChange: (next: CandidateDraft) => void;
  reason: string;
  onReasonChange: (value: string) => void;
  limit: number;
  busy: boolean;
  pending: boolean;
  resuming?: boolean | undefined;
  resumeDisabled?: boolean | undefined;
  failure: CandidateFailure | null;
  onSubmit: () => void;
  onResume?: (() => void) | undefined;
  onClose: () => void;
}) {
  const idPrefix = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const expired = base.consent_status === "expired";

  useEffect(() => {
    if (!failure) return;
    const field =
      failure.errors?.find((item) => item.field !== null)?.field ??
      failure.field;
    if (!field) return;
    formRef.current
      ?.querySelector<HTMLElement>(`[data-field="${field}"]`)
      ?.focus();
  }, [failure]);

  const error = (field: CandidateFailure["field"]) => {
    if (!failure) return null;
    return (
      failure.errors?.find((item) => item.field === field)?.message ??
      (failure.field === field ? failure.message : null)
    );
  };

  const contactId = `${idPrefix}-contact`;
  const expiresId = `${idPrefix}-consent_expires_at`;
  const reasonId = `${idPrefix}-reason`;
  const confirmId = `${idPrefix}-consent_confirmed`;

  const contactError = expired ? error("contact") : null;
  const expiresError = error("consent_expires_at");
  const reasonError = error("reason");
  const confirmError = error("consent_confirmed");
  const reasonTooLong = paragraphLength(reason) > limit;

  const latest = latestConsentEnd(base);
  const shownFields = new Set<CandidateFailure["field"]>([
    ...(expired ? (["contact"] as const) : []),
    "consent_expires_at",
    "reason",
    "consent_confirmed",
  ]);
  const unattachedErrors =
    failure?.errors?.filter((item) => !shownFields.has(item.field)) ?? [];
  const inlineMessages = [
    contactError,
    expiresError,
    reasonError,
    confirmError,
  ];
  const showGeneralFailure =
    failure !== null &&
    (unattachedErrors.length > 0 ||
      !inlineMessages.some((msg) => msg === failure.message));

  return (
    <form
      ref={formRef}
      className="grid min-w-0 max-w-full gap-5 [&_p]:min-w-0 [&_p]:max-w-full [&_p]:whitespace-normal [&_p]:[overflow-wrap:anywhere] [&_label]:min-w-0 [&_label]:max-w-full [&_label]:whitespace-normal [&_label]:[overflow-wrap:anywhere]"
      aria-label="Gia hạn đồng ý"
      autoComplete="off"
      onSubmit={(event) => {
        event.preventDefault();
        if (resuming) {
          if (!pending && !resumeDisabled) onResume?.();
        } else if (!busy) {
          onSubmit();
        }
      }}
    >
      <p className="m-0 text-sm text-foreground">
        Chỉ gia hạn khi chính ứng viên đã đồng ý tiếp. CV, ứng tuyển, thông tin
        trong CV, đề xuất AI và điểm chấm được giữ nguyên.
      </p>

      {expired && (
        <div className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor={contactId} className="text-base">
            Email hoặc số điện thoại của ứng viên đã đồng ý
            <span aria-hidden="true" className="text-destructive">
              *
            </span>
          </Label>
          <Input
            id={contactId}
            data-field="contact"
            aria-label="Email hoặc số điện thoại của ứng viên đã đồng ý"
            aria-required="true"
            aria-invalid={contactError ? true : undefined}
            aria-describedby={[
              contactError ? `${contactId}-error` : null,
              `${contactId}-hint`,
            ]
              .filter(Boolean)
              .join(" ")}
            value={draft.renewal_contact}
            disabled={busy}
            onChange={(event) => {
              onDraftChange({ ...draft, renewal_contact: event.target.value });
            }}
            className="text-base sm:text-base"
          />
          {contactError && (
            <p
              id={`${contactId}-error`}
              role="alert"
              className="m-0 text-base font-medium leading-snug text-destructive"
            >
              {contactError}
            </p>
          )}
          <p
            id={`${contactId}-hint`}
            className="m-0 text-sm leading-snug text-muted-foreground"
          >
            Hồ sơ đang ẩn tên. Nhập đúng liên hệ đã lưu để chắc chắn gia hạn
            đúng người.
          </p>
        </div>
      )}

      <div className="flex min-w-0 flex-col gap-1.5">
        <Label htmlFor={expiresId} className="text-base">
          Đồng ý mới có hiệu lực đến
          <span aria-hidden="true" className="text-destructive">
            *
          </span>
        </Label>
        <Input
          id={expiresId}
          data-field="consent_expires_at"
          aria-label="Đồng ý mới có hiệu lực đến"
          aria-required="true"
          aria-invalid={expiresError ? true : undefined}
          aria-describedby={[
            expiresError ? `${expiresId}-error` : null,
            `${expiresId}-hint`,
          ]
            .filter(Boolean)
            .join(" ")}
          type="datetime-local"
          step={60}
          value={localDateTimeOf(draft.consent_expires_at)}
          disabled={busy}
          onChange={(event) => {
            onDraftChange({
              ...draft,
              consent_expires_at: zonedTimestampOf(event.target.value),
            });
          }}
          className="text-base sm:text-base"
        />
        {expiresError && (
          <p
            id={`${expiresId}-error`}
            role="alert"
            className="m-0 text-base font-medium leading-snug text-destructive"
          >
            {expiresError}
          </p>
        )}
        <p
          id={`${expiresId}-hint`}
          className="m-0 text-sm leading-snug text-muted-foreground"
        >
          {latest !== null
            ? `Theo giờ máy này. Muộn nhất ${formatTimestamp(new Date(latest).toISOString())}.`
            : "Theo giờ máy này."}
        </p>
      </div>

      <div className="flex min-w-0 flex-col gap-1.5">
        <Label htmlFor={reasonId} className="text-base">
          Ứng viên đã đồng ý lại bằng cách nào
          <span aria-hidden="true" className="text-destructive">
            *
          </span>
        </Label>
        <Textarea
          id={reasonId}
          data-field="reason"
          aria-label="Ứng viên đã đồng ý lại bằng cách nào"
          aria-required="true"
          aria-invalid={
            reasonError !== null || reasonTooLong ? true : undefined
          }
          aria-describedby={
            reasonError
              ? `${reasonId}-error ${reasonId}-hint`
              : `${reasonId}-hint`
          }
          placeholder="Ví dụ: trả lời email ngày 24/12"
          value={reason}
          disabled={busy}
          onChange={(event) => {
            onReasonChange(event.target.value);
          }}
          className="resize-y text-base sm:text-base"
        />
        {reasonError && (
          <p
            id={`${reasonId}-error`}
            role="alert"
            className="m-0 text-base font-medium leading-snug text-destructive"
          >
            {reasonError}
          </p>
        )}
        <ParagraphCount id={`${reasonId}-hint`} text={reason} limit={limit} />
      </div>

      <div className="flex min-w-0 flex-col gap-1.5">
        <div className="inline-flex min-h-11 items-center gap-2.5">
          <Checkbox
            id={confirmId}
            data-field="consent_confirmed"
            checked={draft.consent_confirmed}
            disabled={busy}
            aria-invalid={confirmError ? true : undefined}
            aria-describedby={confirmError ? `${confirmId}-error` : undefined}
            className="aria-invalid:border-destructive"
            onCheckedChange={(checked) => {
              onDraftChange({
                ...draft,
                consent_confirmed: checked === true,
              });
            }}
          />
          <Label
            htmlFor={confirmId}
            className="cursor-pointer text-sm font-medium leading-snug text-foreground"
          >
            Tôi xác nhận ứng viên đã đồng ý cho lưu và dùng hồ sơ để tuyển dụng
            đến thời điểm trên.
          </Label>
        </div>
        {confirmError && (
          <p
            id={`${confirmId}-error`}
            role="alert"
            className="m-0 text-base font-medium leading-snug text-destructive"
          >
            {confirmError}
          </p>
        )}
      </div>

      {showGeneralFailure && (
        <UiStateNotice kind="error" title={failure.message}>
          {unattachedErrors.map((item) => (
            <p key={`${item.code}:${item.message}`} className="m-0 mt-1">
              {item.message}
            </p>
          ))}
        </UiStateNotice>
      )}

      <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-border pt-4">
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onClick={onClose}
        >
          Đóng
        </Button>
        <Button
          variant="default"
          type="submit"
          disabled={resuming ? pending || resumeDisabled : busy}
        >
          {pending ? "Đang lưu…" : resuming ? "Kiểm tra lại" : "Gia hạn đồng ý"}
        </Button>
      </div>
    </form>
  );
}
