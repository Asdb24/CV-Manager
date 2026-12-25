import { useId, type ReactNode } from "react";
import { UiStateNotice } from "@cv/ui";
import { Button } from "@cv/ui/components/ui/button";
import { Checkbox } from "@cv/ui/components/ui/checkbox";
import { Input } from "@cv/ui/components/ui/input";
import { Label } from "@cv/ui/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@cv/ui/components/ui/select";
import { Textarea } from "@cv/ui/components/ui/textarea";
import type { CandidateFailure, CandidateMetadata } from "./client";
import {
  policyKinds,
  policyLabels,
  sourceLabels,
  type CandidateDraft,
} from "./draft";
import {
  formatTimestamp,
  localDateTimeOf,
  paragraphLength,
  policyOwnerRoleLabel,
  zonedTimestampOf,
} from "../format";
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
  function change<K extends keyof CandidateDraft>(
    key: K,
    value: CandidateDraft[K],
  ) {
    onChange({ ...draft, [key]: value });
  }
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

/** Source, policies and consent: the candidate form and the batch intake share
 * them. `children` goes at the end of the consent fieldset. */
export function CandidatePolicyFields({
  draft,
  onChange,
  metadata,
  syntheticAttestation,
  busy,
  failure,
  onPoliciesMore,
  policiesPending,
  children,
}: {
  draft: CandidateDraft;
  onChange: (draft: CandidateDraft) => void;
  metadata: CandidateMetadata;
  syntheticAttestation: boolean;
  busy: boolean;
  failure: CandidateFailure | null;
  onPoliciesMore: () => void;
  policiesPending: boolean;
  children?: ReactNode;
}) {
  const idPrefix = useId();
  function change<K extends keyof CandidateDraft>(
    key: K,
    value: CandidateDraft[K],
  ) {
    onChange({ ...draft, [key]: value });
  }
  const error = (field: CandidateFailure["field"]) =>
    failure?.errors?.find((item) => item.field === field)?.message ?? null;
  const selectedSource = metadata.policies.find(
    (item) => item.id === draft.source_policy_id,
  );
  const kinds = metadata.source_kinds.filter((kind) =>
    selectedSource?.source_kinds.includes(kind),
  );
  const limits = metadata.constraints;

  const sourceKindId = `${idPrefix}-source_kind`;
  const sourceDescId = `${idPrefix}-source_description`;
  const expiresId = `${idPrefix}-consent_expires_at`;
  const consentConfirmId = `${idPrefix}-consent_confirmed`;
  const syntheticId = `${idPrefix}-synthetic`;

  const sourceKindError = error("source_kind");
  const sourceDescError = error("source_description");
  const expiresError = error("consent_expires_at");
  const sourceTooLong =
    paragraphLength(draft.source_description) > limits.source_characters;

  return (
    <>
      <fieldset disabled={busy} className="m-0 grid min-w-0 gap-4 border-0 p-0">
        <legend className="mb-3 p-0 text-base leading-6 font-semibold text-foreground">
          Nguồn và chính sách áp dụng
        </legend>
        {metadata.next_after && (
          <div>
            <Button
              type="button"
              variant="outline"
              disabled={policiesPending}
              onClick={onPoliciesMore}
            >
              {policiesPending ? "Đang tải chính sách…" : "Chính sách tiếp"}
            </Button>
          </div>
        )}
        <div className="grid min-w-0 max-w-full grid-cols-1 gap-4 md:grid-cols-2">
          {policyKinds.map((kind) => {
            const field = `${kind}_policy_id` as const;
            const selectId = `${idPrefix}-${field}`;
            const fieldError = error(field);
            const choices = metadata.policies.filter(
              (item) => item.kind === kind,
            );
            const choice = choices.find((item) => item.id === draft[field]);
            const hintText = choice
              ? `${choice.description}. Vai trò phụ trách: ${policyOwnerRoleLabel(choice.owner_role)}. Hết hạn: ${formatTimestamp(choice.expires_at)}.`
              : "Chọn chính sách đang được phép sử dụng.";
            return (
              <div key={kind} className="flex min-w-0 flex-col gap-1.5">
                <Label htmlFor={selectId} className="text-base">
                  {policyLabels[kind]}
                  <span aria-hidden="true" className="text-destructive">
                    *
                  </span>
                </Label>
                <Select
                  value={draft[field]}
                  disabled={busy}
                  onValueChange={(value) => {
                    const next = { ...draft, [field]: value };
                    if (kind === "source") next.source_kind = "";
                    onChange(next);
                  }}
                >
                  <SelectTrigger
                    id={selectId}
                    aria-label={policyLabels[kind]}
                    aria-required="true"
                    aria-invalid={fieldError ? true : undefined}
                    aria-describedby={
                      [
                        fieldError ? `${selectId}-error` : null,
                        `${selectId}-hint`,
                      ]
                        .filter(Boolean)
                        .join(" ") || undefined
                    }
                    className="text-base aria-invalid:border-destructive"
                  >
                    <SelectValue placeholder="Chọn chính sách" />
                  </SelectTrigger>
                  <SelectContent data-cv-screen="" position="popper">
                    {choices.map((item) => (
                      <SelectItem key={item.id} value={item.id}>
                        {item.version} · {item.description}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {fieldError && (
                  <p
                    id={`${selectId}-error`}
                    role="alert"
                    className="m-0 text-base font-medium leading-snug text-destructive"
                  >
                    {fieldError}
                  </p>
                )}
                <p
                  id={`${selectId}-hint`}
                  className="m-0 text-sm leading-snug text-muted-foreground"
                >
                  {hintText}
                </p>
              </div>
            );
          })}
          <div className="flex min-w-0 flex-col gap-1.5">
            <Label htmlFor={sourceKindId} className="text-base">
              Loại nguồn
              <span aria-hidden="true" className="text-destructive">
                *
              </span>
            </Label>
            <Select
              value={draft.source_kind}
              disabled={busy}
              onValueChange={(value) => {
                const selected = kinds.find((kind) => kind === value);
                change("source_kind", selected ?? "");
              }}
            >
              <SelectTrigger
                id={sourceKindId}
                aria-label="Loại nguồn"
                aria-required="true"
                aria-invalid={sourceKindError ? true : undefined}
                aria-describedby={
                  sourceKindError ? `${sourceKindId}-error` : undefined
                }
                className="text-base aria-invalid:border-destructive"
              >
                <SelectValue placeholder="Chọn loại nguồn" />
              </SelectTrigger>
              <SelectContent data-cv-screen="" position="popper">
                {kinds.map((kind) => (
                  <SelectItem key={kind} value={kind}>
                    {sourceLabels[kind]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {sourceKindError && (
              <p
                id={`${sourceKindId}-error`}
                role="alert"
                className="m-0 text-base font-medium leading-snug text-destructive"
              >
                {sourceKindError}
              </p>
            )}
          </div>
          <div className="col-span-full flex min-w-0 flex-col gap-1.5">
            <Label htmlFor={sourceDescId} className="text-base">
              Nội dung ghi nhận nguồn
              <span aria-hidden="true" className="text-destructive">
                *
              </span>
            </Label>
            <Textarea
              id={sourceDescId}
              aria-label="Nội dung ghi nhận nguồn"
              aria-required="true"
              aria-invalid={
                sourceDescError !== null || sourceTooLong ? true : undefined
              }
              aria-describedby={
                sourceDescError
                  ? `${sourceDescId}-error ${sourceDescId}-hint`
                  : `${sourceDescId}-hint`
              }
              value={draft.source_description}
              onChange={(event) => {
                change("source_description", event.target.value);
              }}
              className="resize-y text-base sm:text-base"
            />
            {sourceDescError && (
              <p
                id={`${sourceDescId}-error`}
                role="alert"
                className="m-0 text-base font-medium leading-snug text-destructive"
              >
                {sourceDescError}
              </p>
            )}
            <ParagraphCount
              id={`${sourceDescId}-hint`}
              text={draft.source_description}
              limit={limits.source_characters}
            >
              Đây là lời ghi nhận có nguồn, chưa xác minh độc lập.
            </ParagraphCount>
          </div>
        </div>
      </fieldset>
      <fieldset
        disabled={busy}
        className="m-0 grid min-w-0 gap-4 border-0 border-t border-border p-0 pt-4"
      >
        <legend className="mb-3 p-0 text-base leading-6 font-semibold text-foreground">
          Đồng ý cho hoạt động tuyển dụng
        </legend>
        <div className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor={expiresId} className="text-base">
            Đồng ý có hiệu lực đến
            <span aria-hidden="true" className="text-destructive">
              *
            </span>
          </Label>
          <Input
            id={expiresId}
            aria-label="Đồng ý có hiệu lực đến"
            aria-required="true"
            aria-invalid={expiresError ? true : undefined}
            aria-describedby={
              [expiresError ? `${expiresId}-error` : null, `${expiresId}-hint`]
                .filter(Boolean)
                .join(" ") || undefined
            }
            type="datetime-local"
            step={1}
            value={localDateTimeOf(draft.consent_expires_at)}
            onChange={(event) => {
              change(
                "consent_expires_at",
                zonedTimestampOf(event.target.value),
              );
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
            Chọn ngày giờ theo giờ máy này. Tối đa 7 ngày kể từ hôm nay và không
            quá hạn của chính sách đã chọn.
          </p>
        </div>
        <div className="inline-flex min-h-11 items-center gap-2.5">
          <Checkbox
            id={consentConfirmId}
            checked={draft.consent_confirmed}
            onCheckedChange={(checked) => {
              change("consent_confirmed", checked === true);
            }}
          />
          <Label
            htmlFor={consentConfirmId}
            className="cursor-pointer text-sm font-medium leading-snug text-foreground"
          >
            Tôi ghi nhận sự đồng ý rõ ràng cho hoạt động tuyển dụng và phiên bản
            chính sách đã chọn.
          </Label>
        </div>
        {syntheticAttestation && (
          <div className="inline-flex min-h-11 items-center gap-2.5">
            <Checkbox
              id={syntheticId}
              checked={draft.synthetic}
              onCheckedChange={(checked) => {
                change("synthetic", checked === true);
              }}
            />
            <Label
              htmlFor={syntheticId}
              className="cursor-pointer text-sm font-medium leading-snug text-foreground"
            >
              Tôi xác nhận đây là dữ liệu tổng hợp dùng cho phát triển và kiểm
              tra.
            </Label>
          </div>
        )}
        {children}
      </fieldset>
    </>
  );
}
