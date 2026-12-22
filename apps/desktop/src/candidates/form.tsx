import { useId, type ReactNode } from "react";
import { StateNotice } from "@cv/ui";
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
import type {
  Candidate,
  CandidateCreate,
  CandidateFailure,
  CandidateMetadata,
  CandidatePolicy,
} from "./client";
import {
  formatTimestamp,
  localDateTimeOf,
  policyOwnerRoleLabel,
  zonedTimestampOf,
} from "../format";

export type CandidateDraft = {
  display_name: string;
  email: string;
  phone: string;
  source_kind: CandidateCreate["source_kind"] | "";
  source_description: string;
  source_policy_id: string;
  consent_policy_id: string;
  retention_policy_id: string;
  erasure_policy_id: string;
  resource_policy_id: string;
  consent_expires_at: string;
  consent_confirmed: boolean;
  synthetic: boolean;
  correction_reason: string;
  /** Edit only: the user accepted that the current CV, applications and AI proposals stop showing. */
  scope_change_confirmed: boolean;
};
const DAY_MS = 24 * 60 * 60 * 1000;
/** A new consent ends six days from now, inside the seven-day retention maximum. */
function defaultConsentExpiry(): string {
  const at = new Date(Date.now() + 6 * DAY_MS);
  at.setSeconds(0, 0);
  return zonedTimestampOf(localDateTimeOf(at.toISOString()));
}
/**
 * The draft for a record, or for a new candidate when `record` is null. Given
 * `metadata`, a new draft picks each policy kind's only choice that still holds
 * at the prefilled consent end, when no further page of policies remains.
 */
export function candidateDraft(
  record: Candidate | null,
  metadata?: CandidateMetadata | null,
): CandidateDraft {
  const only = (kind: CandidatePolicy["kind"]) => {
    if (!metadata || metadata.next_after !== null) return "";
    // Only a policy that still holds at the prefilled consent end, so the two agree.
    const consentEnd = Date.now() + 6 * DAY_MS;
    const valid = metadata.policies.filter(
      (item) => item.kind === kind && Date.parse(item.expires_at) > consentEnd,
    );
    return valid.length === 1 ? (valid[0]?.id ?? "") : "";
  };
  const pin = (kind: CandidatePolicy["kind"]) =>
    record
      ? (record.policy_pins.find((item) => item.kind === kind)?.id ?? "")
      : only(kind);
  return {
    display_name: record?.display_name ?? "",
    email: record?.email ?? "",
    phone: record?.phone ?? "",
    source_kind: record?.source_kind ?? "",
    source_description: record?.source_description ?? "",
    source_policy_id: pin("source"),
    consent_policy_id: pin("consent"),
    retention_policy_id: pin("retention"),
    erasure_policy_id: pin("erasure"),
    resource_policy_id: pin("resource"),
    consent_expires_at: record
      ? record.consent_expires_at
      : defaultConsentExpiry(),
    consent_confirmed: false,
    synthetic: false,
    correction_reason: "",
    scope_change_confirmed: false,
  };
}

/** Field errors for policies and the consent end that are still empty. */
export function missingChoices(
  draft: CandidateDraft,
): NonNullable<CandidateFailure["errors"]> {
  const errors: NonNullable<CandidateFailure["errors"]> = [];
  for (const kind of policyKinds) {
    if (!draft[`${kind}_policy_id`])
      errors.push({
        field: `${kind}_policy_id`,
        code: "FIELD_REQUIRED",
        message: `Chọn ${policyLabels[kind].toLocaleLowerCase("vi")}.`,
      });
  }
  if (!draft.consent_expires_at)
    errors.push({
      field: "consent_expires_at",
      code: "FIELD_REQUIRED",
      message: "Chọn ngày giờ hết hạn đồng ý, tối đa 7 ngày kể từ hôm nay.",
    });
  return errors;
}

/**
 * `syntheticAttestation` is true only for development/test builds, where the
 * user must tick the synthetic-data box. The staff contract still declares
 * `synthetic` as a required constant `true`, so the wire value is unchanged
 * until the backend contract supports non-synthetic intake.
 */
export function candidateBody(
  draft: CandidateDraft,
  syntheticAttestation: boolean,
): CandidateCreate | null {
  if (
    !draft.source_kind ||
    !draft.consent_confirmed ||
    (syntheticAttestation && !draft.synthetic)
  )
    return null;
  return {
    display_name: draft.display_name,
    email: draft.email === "" ? null : draft.email,
    phone: draft.phone === "" ? null : draft.phone,
    source_kind: draft.source_kind,
    source_description: draft.source_description,
    source_policy_id: draft.source_policy_id,
    consent_policy_id: draft.consent_policy_id,
    retention_policy_id: draft.retention_policy_id,
    erasure_policy_id: draft.erasure_policy_id,
    resource_policy_id: draft.resource_policy_id,
    consent_expires_at: draft.consent_expires_at,
    consent_confirmed: true,
    synthetic: true,
  };
}

export const policyLabels = {
  source: "Chính sách nguồn",
  consent: "Chính sách đồng ý",
  retention: "Chính sách lưu giữ",
  erasure: "Chính sách xóa dữ liệu",
  resource: "Chính sách tài nguyên",
};
const policyKinds = [
  "source",
  "consent",
  "retention",
  "erasure",
  "resource",
] as const;
export const sourceLabels = {
  staff_entry: "Nhân viên ghi nhận",
  candidate_provided: "Ứng viên cung cấp",
  referral: "Được giới thiệu",
};

export function CandidateForm({
  draft,
  onChange,
  metadata,
  editing,
  syntheticAttestation,
  busy,
  failure,
  onSubmit,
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
  failure: CandidateFailure | null;
  onSubmit: () => void;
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

  return (
    <form
      className="grid min-w-0 max-w-full gap-5 [&_fieldset]:m-0 [&_fieldset]:grid [&_fieldset]:min-w-0 [&_fieldset]:gap-4 [&_fieldset]:border-0 [&_fieldset]:p-0 [&_fieldset+fieldset]:border-t [&_fieldset+fieldset]:border-border [&_fieldset+fieldset]:pt-4 [&_legend]:mb-3 [&_legend]:p-0 [&_legend]:text-base [&_legend]:font-semibold [&_legend]:leading-6 [&_legend]:text-foreground [&_p]:min-w-0 [&_p]:max-w-full [&_p]:whitespace-normal [&_p]:[overflow-wrap:anywhere] [&_label]:min-w-0 [&_label]:max-w-full [&_label]:whitespace-normal [&_label]:[overflow-wrap:anywhere]"
      aria-label="Thông tin ứng viên"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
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
              aria-invalid={reasonError ? true : undefined}
              aria-describedby={reasonError ? `${reasonId}-error` : undefined}
              value={draft.correction_reason}
              maxLength={limits.reason_characters}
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
          </div>
        )}
      </CandidatePolicyFields>
      {editing && (
        <StateNotice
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
        </StateNotice>
      )}
      {failure && (
        <StateNotice kind="error" title={failure.message}>
          {failure.errors
            ?.filter((item) => !item.field)
            .map((item) => (
              <p key={`${item.code}:${item.message}`} className="m-0 mt-1">
                {item.message}
              </p>
            ))}
        </StateNotice>
      )}
      <div className="cv-dialog-actions flex flex-wrap items-center justify-end gap-2.5 border-t border-border pt-4">
        <Button type="button" variant="outline" onClick={onClose}>
          Đóng
        </Button>
        <Button variant="default" type="submit" disabled={busy}>
          {busy ? "Đang lưu…" : "Lưu ứng viên"}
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

  return (
    <>
      <fieldset disabled={busy}>
        <legend>Nguồn và chính sách áp dụng</legend>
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
                  <SelectContent position="popper">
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
              <SelectContent position="popper">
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
              aria-invalid={sourceDescError ? true : undefined}
              aria-describedby={
                [
                  sourceDescError ? `${sourceDescId}-error` : null,
                  `${sourceDescId}-hint`,
                ]
                  .filter(Boolean)
                  .join(" ") || undefined
              }
              value={draft.source_description}
              maxLength={limits.source_characters}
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
            <p
              id={`${sourceDescId}-hint`}
              className="m-0 text-sm leading-snug text-muted-foreground"
            >
              Đây là lời ghi nhận có nguồn, chưa xác minh độc lập.
            </p>
          </div>
        </div>
      </fieldset>
      <fieldset disabled={busy}>
        <legend>Đồng ý cho hoạt động tuyển dụng</legend>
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
