import type { ReactNode } from "react";
import {
  Button,
  Checkbox,
  Field,
  Input,
  Select,
  Textarea,
  StateNotice,
} from "@cv/ui";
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
  function change<K extends keyof CandidateDraft>(
    key: K,
    value: CandidateDraft[K],
  ) {
    onChange({ ...draft, [key]: value });
  }
  const error = (field: CandidateFailure["field"]) =>
    failure?.errors?.find((item) => item.field === field)?.message ?? null;
  const limits = metadata.constraints;
  return (
    <form
      className="candidate-form"
      aria-label="Thông tin ứng viên"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
      autoComplete="off"
    >
      <fieldset disabled={busy}>
        <legend>Danh tính và liên hệ</legend>
        <div className="candidate-form-fields">
          <Field
            className="candidate-form-wide"
            label="Họ và tên"
            required
            validationState={error("display_name") ? "error" : "none"}
            validationMessage={error("display_name")}
          >
            <Input
              aria-label="Họ và tên"
              autoFocus
              value={draft.display_name}
              maxLength={limits.name_characters}
              onChange={(_, data) => {
                change("display_name", data.value);
              }}
            />
          </Field>
          <Field
            label="Email"
            validationState={error("email") ? "error" : "none"}
            validationMessage={error("email")}
          >
            <Input
              aria-label="Email"
              value={draft.email}
              maxLength={limits.email_characters}
              onChange={(_, data) => {
                change("email", data.value);
              }}
            />
          </Field>
          <Field
            label="Số điện thoại"
            hint="Cần ít nhất email hoặc số điện thoại."
            validationState={error("phone") ? "error" : "none"}
            validationMessage={error("phone")}
          >
            <Input
              aria-label="Số điện thoại"
              value={draft.phone}
              maxLength={limits.phone_characters}
              onChange={(_, data) => {
                change("phone", data.value);
              }}
            />
          </Field>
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
          <Field
            label="Lý do hiệu chỉnh"
            required
            validationState={error("correction_reason") ? "error" : "none"}
            validationMessage={error("correction_reason")}
          >
            <Textarea
              aria-label="Lý do hiệu chỉnh"
              resize="vertical"
              value={draft.correction_reason}
              maxLength={limits.reason_characters}
              onChange={(_, data) => {
                change("correction_reason", data.value);
              }}
            />
          </Field>
        )}
      </CandidatePolicyFields>
      {editing && (
        <StateNotice
          kind="conflict"
          title="Lưu hiệu chỉnh sẽ ẩn CV và hồ sơ ứng tuyển hiện có"
        >
          <p>
            Hồ sơ được chuyển sang bản dữ liệu mới. CV đã tải lên, hồ sơ ứng
            tuyển, điểm chấm và đề xuất AI của ứng viên này sẽ không còn hiển
            thị và không mở lại được trong ứng dụng.
          </p>
          <Checkbox
            checked={draft.scope_change_confirmed}
            disabled={busy}
            label="Tôi hiểu CV, hồ sơ ứng tuyển và đề xuất AI hiện có sẽ không còn hiển thị."
            onChange={(_, data) => {
              change("scope_change_confirmed", data.checked === true);
            }}
          />
        </StateNotice>
      )}
      {failure && (
        <StateNotice kind="error" title={failure.message}>
          {failure.errors
            ?.filter((item) => !item.field)
            .map((item) => (
              <p key={`${item.code}:${item.message}`}>{item.message}</p>
            ))}
        </StateNotice>
      )}
      <div className="cv-dialog-actions">
        <Button onClick={onClose}>Đóng</Button>
        <Button appearance="primary" type="submit" disabled={busy}>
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
  return (
    <>
      <fieldset disabled={busy}>
        <legend>Nguồn và chính sách áp dụng</legend>
        {metadata.next_after && (
          <Button disabled={policiesPending} onClick={onPoliciesMore}>
            {policiesPending ? "Đang tải chính sách…" : "Chính sách tiếp"}
          </Button>
        )}
        <div className="candidate-form-fields">
          {policyKinds.map((kind) => {
            const field = `${kind}_policy_id` as const;
            const choices = metadata.policies.filter(
              (item) => item.kind === kind,
            );
            const choice = choices.find((item) => item.id === draft[field]);
            return (
              <Field
                key={kind}
                label={policyLabels[kind]}
                required
                validationState={error(field) ? "error" : "none"}
                validationMessage={error(field)}
                hint={
                  choice
                    ? `${choice.description}. Vai trò phụ trách: ${policyOwnerRoleLabel(choice.owner_role)}. Hết hạn: ${formatTimestamp(choice.expires_at)}.`
                    : "Chọn chính sách đang được phép sử dụng."
                }
              >
                <Select
                  aria-label={policyLabels[kind]}
                  value={draft[field]}
                  onChange={(_, data) => {
                    const next = { ...draft, [field]: data.value };
                    if (kind === "source") next.source_kind = "";
                    onChange(next);
                  }}
                >
                  <option value="">Chọn chính sách</option>
                  {choices.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.version} · {item.description}
                    </option>
                  ))}
                </Select>
              </Field>
            );
          })}
          <Field
            label="Loại nguồn"
            required
            validationState={error("source_kind") ? "error" : "none"}
            validationMessage={error("source_kind")}
          >
            <Select
              aria-label="Loại nguồn"
              value={draft.source_kind}
              onChange={(_, data) => {
                const selected = kinds.find((kind) => kind === data.value);
                change("source_kind", selected ?? "");
              }}
            >
              <option value="">Chọn loại nguồn</option>
              {kinds.map((kind) => (
                <option key={kind} value={kind}>
                  {sourceLabels[kind]}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            className="candidate-form-wide"
            label="Nội dung ghi nhận nguồn"
            required
            hint="Đây là lời ghi nhận có nguồn, chưa xác minh độc lập."
            validationState={error("source_description") ? "error" : "none"}
            validationMessage={error("source_description")}
          >
            <Textarea
              aria-label="Nội dung ghi nhận nguồn"
              resize="vertical"
              value={draft.source_description}
              maxLength={limits.source_characters}
              onChange={(_, data) => {
                change("source_description", data.value);
              }}
            />
          </Field>
        </div>
      </fieldset>
      <fieldset disabled={busy}>
        <legend>Đồng ý cho hoạt động tuyển dụng</legend>
        <Field
          label="Đồng ý có hiệu lực đến"
          required
          hint="Chọn ngày giờ theo giờ máy này. Tối đa 7 ngày kể từ hôm nay và không quá hạn của chính sách đã chọn."
          validationState={error("consent_expires_at") ? "error" : "none"}
          validationMessage={error("consent_expires_at")}
        >
          <Input
            aria-label="Đồng ý có hiệu lực đến"
            type="datetime-local"
            step={1}
            value={localDateTimeOf(draft.consent_expires_at)}
            onChange={(_, data) => {
              change("consent_expires_at", zonedTimestampOf(data.value));
            }}
          />
        </Field>
        <Checkbox
          checked={draft.consent_confirmed}
          label="Tôi ghi nhận sự đồng ý rõ ràng cho hoạt động tuyển dụng và phiên bản chính sách đã chọn."
          onChange={(_, data) => {
            change("consent_confirmed", data.checked === true);
          }}
        />
        {syntheticAttestation && (
          <Checkbox
            checked={draft.synthetic}
            label="Tôi xác nhận đây là dữ liệu tổng hợp dùng cho phát triển và kiểm tra."
            onChange={(_, data) => {
              change("synthetic", data.checked === true);
            }}
          />
        )}
        {children}
      </fieldset>
    </>
  );
}
