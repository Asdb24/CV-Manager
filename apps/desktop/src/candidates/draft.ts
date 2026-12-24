import type {
  Candidate,
  CandidateCreate,
  CandidateFailure,
  CandidateMetadata,
  CandidatePolicy,
} from "./client";
import {
  localDateTimeOf,
  midSentence,
  normalizeParagraph,
  paragraphLength,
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

export const policyLabels = {
  source: "Chính sách nguồn",
  consent: "Chính sách đồng ý",
  retention: "Chính sách lưu giữ",
  erasure: "Chính sách xóa dữ liệu",
  resource: "Chính sách tài nguyên",
};

export const policyKinds = [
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

/** A new consent ends six days from now, inside the seven-day retention maximum. */
function defaultConsentExpiry(): string {
  const at = new Date(Date.now() + 6 * DAY_MS);
  at.setSeconds(0, 0);
  return zonedTimestampOf(localDateTimeOf(at.toISOString()));
}

/**
 * The draft for a record, or for a new candidate when `record` is null. Given
 * `metadata`, a new draft picks each policy kind's longest-lasting choice that
 * still holds at the prefilled consent end (first listed wins on a tie), when
 * no further page of policies remains.
 */
export function candidateDraft(
  record: Candidate | null,
  metadata?: CandidateMetadata | null,
): CandidateDraft {
  const consentExpiresAt = record
    ? record.consent_expires_at
    : defaultConsentExpiry();
  const consentEnd = Date.parse(consentExpiresAt);
  const longest = (kind: CandidatePolicy["kind"]) => {
    if (!metadata || metadata.next_after !== null) return "";
    // Only a policy that still holds at the prefilled consent end, so the two agree.
    let best: CandidatePolicy | null = null;
    let bestEnd = -Infinity;
    for (const item of metadata.policies) {
      if (item.kind !== kind) continue;
      const end = Date.parse(item.expires_at);
      if (!(end > consentEnd)) continue;
      if (best === null || end > bestEnd) {
        best = item;
        bestEnd = end;
      }
    }
    return best?.id ?? "";
  };
  const pin = (kind: CandidatePolicy["kind"]) =>
    record
      ? (record.policy_pins.find((item) => item.kind === kind)?.id ?? "")
      : longest(kind);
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
    consent_expires_at: consentExpiresAt,
    consent_confirmed: false,
    synthetic: false,
    correction_reason: "",
    scope_change_confirmed: false,
  };
}

/** The chosen policies when every kind in `policyKinds` is selected and in `metadata`. */
export function chosenPolicies(
  draft: CandidateDraft,
  metadata: CandidateMetadata,
): readonly CandidatePolicy[] | null {
  const chosen: CandidatePolicy[] = [];
  for (const kind of policyKinds) {
    const id = draft[`${kind}_policy_id`];
    if (!id) return null;
    const found = metadata.policies.find(
      (item) => item.id === id && item.kind === kind,
    );
    if (!found) return null;
    chosen.push(found);
  }
  return chosen;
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
        message: `Chọn ${midSentence(policyLabels[kind])}.`,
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
    source_description: normalizeParagraph(draft.source_description),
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

export type BatchCandidateConsent =
  | {
      ok: true;
      candidate: Omit<CandidateCreate, "display_name" | "email" | "phone">;
    }
  | { ok: false; message: string; failure: CandidateFailure | null };

/** Validate the shared source, policy and consent fields of a CV batch. */
export function batchCandidateConsent(
  draft: CandidateDraft,
  metadata: CandidateMetadata,
  syntheticAttestation: boolean,
): BatchCandidateConsent {
  const missing = [...missingChoices(draft)];
  if (!draft.source_kind) {
    missing.push({
      field: "source_kind",
      code: "FIELD_REQUIRED",
      message: "Chọn loại nguồn.",
    });
  }
  const sourceLength = paragraphLength(draft.source_description);
  if (sourceLength === 0) {
    missing.push({
      field: "source_description",
      code: "FIELD_REQUIRED",
      message: "Nội dung ghi nhận nguồn còn trống.",
    });
  } else if (sourceLength > metadata.constraints.source_characters) {
    missing.push({
      field: "source_description",
      code: "VALUE_INVALID",
      message: `Nội dung ghi nhận nguồn tối đa ${String(metadata.constraints.source_characters)} ký tự.`,
    });
  }
  const shared = candidateBody(
    { ...draft, display_name: "-", email: "-", phone: "" },
    syntheticAttestation,
  );
  if (missing.length === 0 && shared) {
    return {
      ok: true,
      candidate: {
        source_kind: shared.source_kind,
        source_description: shared.source_description,
        source_policy_id: shared.source_policy_id,
        consent_policy_id: shared.consent_policy_id,
        retention_policy_id: shared.retention_policy_id,
        erasure_policy_id: shared.erasure_policy_id,
        resource_policy_id: shared.resource_policy_id,
        consent_expires_at: shared.consent_expires_at,
        consent_confirmed: shared.consent_confirmed,
        synthetic: shared.synthetic,
      },
    };
  }
  const message =
    missing[0]?.message ??
    (syntheticAttestation
      ? "Chọn loại nguồn, ghi nhận nguồn và xác nhận đồng ý, dữ liệu tổng hợp cho cả lô."
      : "Chọn loại nguồn, ghi nhận nguồn và xác nhận đồng ý cho cả lô.");
  return {
    ok: false,
    message,
    failure:
      missing.length > 0
        ? {
            code: "CANDIDATE_CONFIRMATION_REQUIRED",
            message,
            field: missing.length === 1 ? (missing[0]?.field ?? null) : null,
            action: null,
            errors: missing,
          }
        : null,
  };
}
