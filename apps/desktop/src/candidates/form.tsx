import { useEffect, useId, useRef } from "react";
import { UiStateNotice } from "@cv/ui";
import { Button } from "@cv/ui/components/ui/button";
import { Checkbox } from "@cv/ui/components/ui/checkbox";
import { Input } from "@cv/ui/components/ui/input";
import { Label } from "@cv/ui/components/ui/label";
import { Textarea } from "@cv/ui/components/ui/textarea";
import type { CandidateFailure, CandidateMetadata } from "./client";
import type { CandidateDraft } from "./draft";
import { CandidatePolicyFields } from "./policy-fields";
import { paragraphLength } from "../format";
import { ParagraphCount } from "../paragraph-count";

export {
  candidateBody,
  candidateDraft,
  missingChoices,
  policyLabels,
  sourceLabels,
  type CandidateDraft,
} from "./draft";

export function CandidateForm({
  draft,
  onChange,
  metadata,
  editing,
  syntheticAttestation,
  busy,
  pending,
  resuming = false,
  resumeDisabled = false,
  failure,
  onSubmit,
  onResume,
  onClose,
  onPoliciesMore,
  policiesPending,
}: {
  draft: CandidateDraft;
  onChange: (draft: CandidateDraft) => void;
  metadata: CandidateMetadata;
  editing: boolean;
  syntheticAttestation: boolean;
  busy: boolean;
  pending: boolean;
  resuming?: boolean | undefined;
  resumeDisabled?: boolean | undefined;
  failure: CandidateFailure | null;
  onSubmit: () => void;
  onResume?: (() => void) | undefined;
  onClose: () => void;
  onPoliciesMore: () => void;
  policiesPending: boolean;
}) {
  const idPrefix = useId();
  const formRef = useRef<HTMLFormElement>(null);
  function change<K extends keyof CandidateDraft>(
    key: K,
    value: CandidateDraft[K],
  ) {
    onChange({ ...draft, [key]: value });
  }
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
  const error = (field: CandidateFailure["field"]) =>
    failure?.errors?.find((item) => item.field === field)?.message ?? null;
  const limits = metadata.constraints;

  const nameId = `${idPrefix}-display_name`;
  const emailId = `${idPrefix}-email`;
  const phoneId = `${idPrefix}-phone`;
  const reasonId = `${idPrefix}-correction_reason`;
  const scopeConfirmId = `${idPrefix}-scope_change_confirmed`;

  const nameError = error("display_name");
  const emailError = error("email");
  const phoneError = error("phone");
  const reasonError = error("correction_reason");
  const correctionTooLong =
    paragraphLength(draft.correction_reason) > limits.reason_characters;

  return (
    <form
      ref={formRef}
      className="grid min-w-0 max-w-full gap-5 [&_fieldset]:m-0 [&_fieldset]:grid [&_fieldset]:min-w-0 [&_fieldset]:gap-4 [&_fieldset]:border-0 [&_fieldset]:p-0 [&_fieldset+fieldset]:border-t [&_fieldset+fieldset]:border-border [&_fieldset+fieldset]:pt-4 [&_legend]:mb-3 [&_legend]:p-0 [&_legend]:text-base [&_legend]:font-semibold [&_legend]:leading-6 [&_legend]:text-foreground [&_p]:min-w-0 [&_p]:max-w-full [&_p]:whitespace-normal [&_p]:[overflow-wrap:anywhere] [&_label]:min-w-0 [&_label]:max-w-full [&_label]:whitespace-normal [&_label]:[overflow-wrap:anywhere]"
      aria-label="Thông tin ứng viên"
      onSubmit={(event) => {
        event.preventDefault();
        if (resuming) {
          if (!pending && !resumeDisabled) onResume?.();
        } else if (!busy) {
          onSubmit();
        }
      }}
      autoComplete="off"
    >
      <fieldset disabled={busy}>
        <legend>Danh tính và liên hệ</legend>
        <div className="grid min-w-0 max-w-full grid-cols-1 gap-4 md:grid-cols-2">
          <div className="col-span-full flex min-w-0 flex-col gap-1.5">
            <Label htmlFor={nameId} className="text-base">
              Họ và tên
              <span aria-hidden="true" className="text-destructive">
                *
              </span>
            </Label>
            <Input
              id={nameId}
              data-field="display_name"
              aria-label="Họ và tên"
              aria-required="true"
              aria-invalid={nameError ? true : undefined}
              aria-describedby={nameError ? `${nameId}-error` : undefined}
              autoFocus
              value={draft.display_name}
              maxLength={limits.name_characters}
              onChange={(event) => {
                change("display_name", event.target.value);
              }}
              className="text-base sm:text-base"
            />
            {nameError && (
              <p
                id={`${nameId}-error`}
                role="alert"
                className="m-0 text-base font-medium leading-snug text-destructive"
              >
                {nameError}
              </p>
            )}
          </div>
          <div className="flex min-w-0 flex-col gap-1.5">
            <Label htmlFor={emailId} className="text-base">
              Email
            </Label>
            <Input
              id={emailId}
              data-field="email"
              aria-label="Email"
              aria-invalid={emailError ? true : undefined}
              aria-describedby={emailError ? `${emailId}-error` : undefined}
              value={draft.email}
              maxLength={limits.email_characters}
              onChange={(event) => {
                change("email", event.target.value);
              }}
              className="text-base sm:text-base"
            />
            {emailError && (
              <p
                id={`${emailId}-error`}
                role="alert"
                className="m-0 text-base font-medium leading-snug text-destructive"
              >
                {emailError}
              </p>
            )}
          </div>
          <div className="flex min-w-0 flex-col gap-1.5">
            <Label htmlFor={phoneId} className="text-base">
              Số điện thoại
            </Label>
            <Input
              id={phoneId}
              data-field="phone"
              aria-label="Số điện thoại"
              aria-invalid={phoneError ? true : undefined}
              aria-describedby={
                [phoneError ? `${phoneId}-error` : null, `${phoneId}-hint`]
                  .filter(Boolean)
                  .join(" ") || undefined
              }
              value={draft.phone}
              maxLength={limits.phone_characters}
              onChange={(event) => {
                change("phone", event.target.value);
              }}
              className="text-base sm:text-base"
            />
            {phoneError && (
              <p
                id={`${phoneId}-error`}
                role="alert"
                className="m-0 text-base font-medium leading-snug text-destructive"
              >
                {phoneError}
              </p>
            )}
            <p
              id={`${phoneId}-hint`}
              className="m-0 text-sm leading-snug text-muted-foreground"
            >
              Cần ít nhất email hoặc số điện thoại.
            </p>
          </div>
        </div>
      </fieldset>
      <CandidatePolicyFields
        draft={draft}
        onChange={onChange}
        metadata={metadata}
        syntheticAttestation={syntheticAttestation}
        busy={busy}
        failure={failure}
        onPoliciesMore={onPoliciesMore}
        policiesPending={policiesPending}
      >
        {editing && (
          <div className="flex min-w-0 flex-col gap-1.5">
            <Label htmlFor={reasonId} className="text-base">
              Lý do hiệu chỉnh
              <span aria-hidden="true" className="text-destructive">
                *
              </span>
            </Label>
            <Textarea
              id={reasonId}
              data-field="correction_reason"
              aria-label="Lý do hiệu chỉnh"
              aria-required="true"
              aria-invalid={
                reasonError !== null || correctionTooLong ? true : undefined
              }
              aria-describedby={
                reasonError
                  ? `${reasonId}-error ${reasonId}-hint`
                  : `${reasonId}-hint`
              }
              value={draft.correction_reason}
              onChange={(event) => {
                change("correction_reason", event.target.value);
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
            <ParagraphCount
              id={`${reasonId}-hint`}
              text={draft.correction_reason}
              limit={limits.reason_characters}
            />
          </div>
        )}
      </CandidatePolicyFields>
      {editing && (
        <UiStateNotice
          kind="conflict"
          title="Lưu hiệu chỉnh sẽ ẩn CV và hồ sơ ứng tuyển hiện có"
        >
          <p className="m-0">
            Hồ sơ được chuyển sang bản dữ liệu mới. CV đã tải lên, hồ sơ ứng
            tuyển, điểm chấm và đề xuất AI của ứng viên này sẽ không còn hiển
            thị và không mở lại được trong ứng dụng.
          </p>
          <div className="mt-2 inline-flex min-h-11 items-center gap-2.5">
            <Checkbox
              id={scopeConfirmId}
              checked={draft.scope_change_confirmed}
              disabled={busy}
              onCheckedChange={(checked) => {
                change("scope_change_confirmed", checked === true);
              }}
            />
            <Label
              htmlFor={scopeConfirmId}
              className="cursor-pointer text-sm font-medium leading-snug text-foreground"
            >
              Tôi hiểu CV, hồ sơ ứng tuyển và đề xuất AI hiện có sẽ không còn
              hiển thị.
            </Label>
          </div>
        </UiStateNotice>
      )}
      {failure && (
        <UiStateNotice kind="error" title={failure.message}>
          {failure.errors
            ?.filter((item) => !item.field)
            .map((item) => (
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
          {pending ? "Đang lưu…" : resuming ? "Kiểm tra lại" : "Lưu ứng viên"}
        </Button>
      </div>
    </form>
  );
}
