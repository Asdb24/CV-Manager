import { outcomeUnknown } from "@cv/api-client/retry";
import type { MemorySessionState } from "@cv/api-client/session";
import {
  formatTimestamp,
  normalizeParagraph,
  paragraphLength,
} from "../format";
import { describeRestore } from "../restore-summary";
import {
  hasRestoreSummary,
  type Candidate,
  type CandidateClient,
  type CandidateConstraints,
  type CandidateFailure,
  type CandidateMetadata,
  type CandidateMutationResult,
  type CandidateRequestError,
} from "./client";
import type { CandidateCommand } from "./commands";
import { renewalEndProblem } from "./consent";
import { candidateBody, missingChoices, type CandidateDraft } from "./form";

/** Recorded when staff archive or restore a candidate without typing a reason. */
const DEFAULT_LIFECYCLE_REASON = "Nhân viên không ghi lý do.";

export type CandidateEditor = {
  kind: CandidateCommand["kind"];
  base: Candidate | null;
};

function executeCandidateCommand(
  client: CandidateClient,
  operation: CandidateCommand,
) {
  switch (operation.kind) {
    case "create":
      return client.create(
        operation.body,
        operation.key,
        new AbortController().signal,
      );
    case "edit":
      return client.edit(
        operation.id,
        operation.body,
        operation.key,
        new AbortController().signal,
      );
    case "archive":
      return client.archive(
        operation.id,
        operation.body,
        operation.key,
        new AbortController().signal,
      );
    case "restore":
      return client.restore(
        operation.id,
        operation.body,
        operation.key,
        new AbortController().signal,
      );
    case "withdraw":
      return client.withdraw(
        operation.id,
        operation.body,
        operation.key,
        new AbortController().signal,
      );
    case "renew":
      return client.renew(
        operation.id,
        operation.body,
        operation.key,
        new AbortController().signal,
      );
  }
}

type FieldError = NonNullable<CandidateFailure["errors"]>[number];

export function startCandidateCommand(
  client: CandidateClient,
  operation: CandidateCommand,
): CandidateCommand["completion"] {
  if (!operation.active && operation.completion === null) {
    operation.active = true;
    operation.completion = executeCandidateCommand(client, operation)
      .then(
        (value) => ({ ok: true as const, value }),
        (error: unknown) => ({ ok: false as const, error }),
      )
      .finally(() => {
        operation.active = false;
      });
  }
  return operation.completion;
}

export function mergeCandidateMetadata(
  previous: CandidateMetadata | null,
  next: CandidateMetadata,
): CandidateMetadata {
  if (!previous) return next;
  return {
    ...next,
    policies: [
      ...previous.policies.filter(
        (item) => !next.policies.some((entry) => entry.id === item.id),
      ),
      ...next.policies,
    ],
  };
}

const RENEWAL_CONTACT_REQUIRED: FieldError = {
  field: "contact",
  code: "FIELD_REQUIRED",
  message: "Nhập email hoặc số điện thoại của ứng viên.",
};

function renewalContactRequiredFailure(): CandidateFailure {
  return {
    code: "CANDIDATE_INPUT_INVALID",
    message: RENEWAL_CONTACT_REQUIRED.message,
    field: RENEWAL_CONTACT_REQUIRED.field,
    action: null,
    errors: [RENEWAL_CONTACT_REQUIRED],
  };
}

export function expiredRenewalFailure(
  target: "current" | "other" | "withdrawn" | "changed",
): CandidateFailure {
  const message =
    target === "other"
      ? "Đồng ý của ứng viên trước đó đã hết hạn nên lần gia hạn trước chưa được lưu. Mở lại hồ sơ đó, bấm Gia hạn đồng ý và nhập email hoặc số điện thoại của ứng viên."
      : target === "withdrawn"
        ? "Đồng ý của hồ sơ này đã được rút lại nên lần gia hạn trước chưa được lưu."
        : target === "changed"
          ? "Lần gia hạn trước chưa được lưu vì trạng thái đồng ý vừa thay đổi. Kiểm tra lại hồ sơ rồi mở Gia hạn đồng ý nếu vẫn cần."
          : "Đồng ý đã hết hạn nên lần gia hạn trước chưa được lưu. Mở lại Gia hạn đồng ý và nhập email hoặc số điện thoại của ứng viên.";
  return {
    code: "CANDIDATE_CONSENT_EXPIRED",
    message,
    field: null,
    action: null,
    errors: [],
  };
}

export function expiredRenewalRecoveryFailure(
  action: "update_renew" | "close" | "keep",
  record: Candidate,
): CandidateFailure | null {
  if (action === "update_renew") return renewalContactRequiredFailure();
  if (action === "close") return null;
  return expiredRenewalFailure(
    record.consent_status === "expired"
      ? "current"
      : record.consent_status === "withdrawn"
        ? "withdrawn"
        : "changed",
  );
}

export function isExpiredRenewalMismatch(
  operation: CandidateCommand,
  error: CandidateRequestError,
): operation is Extract<CandidateCommand, { kind: "renew" }> {
  return (
    operation.kind === "renew" &&
    operation.body.contact === null &&
    error.record.code === "CANDIDATE_RENEWAL_CONTACT_MISMATCH"
  );
}

export function inactiveEditorAction(
  editor: CandidateEditor | null,
  record: Candidate,
): "update_renew" | "close" | "keep" {
  if (!editor) return "keep";
  if (editor.kind === "renew" && record.eligibility.can_renew) {
    return editor.base &&
      record.id === editor.base.id &&
      record.revision === editor.base.revision
      ? "update_renew"
      : "keep";
  }
  if (
    editor.kind !== "create" &&
    !(editor.kind === "withdraw" && record.eligibility.can_withdraw)
  ) {
    return "close";
  }
  return "keep";
}

/** The required one-paragraph fields the server would refuse: empty ones and long ones. */
function refuseParagraphs(
  fields: readonly {
    field: FieldError["field"];
    label: string;
    text: string;
    limit: number;
  }[],
): CandidateFailure | null {
  const errors = fields.flatMap(
    ({ field, label, text, limit }): FieldError[] => {
      const length = paragraphLength(text);
      if (length === 0)
        return [
          { field, code: "FIELD_REQUIRED", message: `${label} còn trống.` },
        ];
      if (length > limit)
        return [
          {
            field,
            code: "VALUE_INVALID",
            message: `${label} tối đa ${String(limit)} ký tự.`,
          },
        ];
      return [];
    },
  );
  const [first, ...others] = errors;
  if (!first) return null;
  return {
    code: "CANDIDATE_INPUT_INVALID",
    message: others.length
      ? "Chưa lưu được. Kiểm tra lại các ô báo lỗi rồi lưu lại."
      : first.message,
    field: others.length ? null : first.field,
    action: null,
    errors,
  };
}

export type BuildCandidateCommandResult =
  | { ok: true; operation: CandidateCommand }
  | { ok: false; failure: CandidateFailure | null };

export function buildCandidateCommand({
  editor,
  draft,
  reason,
  session,
  authority,
  syntheticAttestation,
  constraints,
}: {
  editor: CandidateEditor;
  draft: CandidateDraft;
  reason: string;
  session: MemorySessionState;
  authority: string;
  syntheticAttestation: boolean;
  constraints: CandidateConstraints;
}): BuildCandidateCommandResult {
  const key = crypto.randomUUID();
  const common = {
    ticket: session.ticket(),
    key,
    authority,
    target: editor.base?.id ?? key,
    draft: structuredClone(draft),
    active: false,
    completion: null,
  };

  if (editor.kind === "create" || editor.kind === "edit") {
    const missing = missingChoices(draft, syntheticAttestation);
    const [firstMissing, ...otherMissing] = missing;
    if (firstMissing) {
      return {
        ok: false,
        failure: {
          code: "CANDIDATE_CONFIRMATION_REQUIRED",
          message: otherMissing.length
            ? "Chưa lưu được. Kiểm tra lại các ô báo lỗi rồi lưu lại."
            : firstMissing.message,
          field: otherMissing.length ? null : firstMissing.field,
          action: null,
          errors: missing,
        },
      };
    }
    if (editor.kind === "edit" && !draft.scope_change_confirmed) {
      return {
        ok: false,
        failure: {
          code: "CANDIDATE_CONFIRMATION_REQUIRED",
          message:
            "Chưa lưu được. Đánh dấu ô xác nhận trong khung cảnh báo, hoặc bấm Đóng để giữ nguyên hồ sơ.",
          field: null,
          action: null,
          errors: [],
        },
      };
    }
    const body = candidateBody(draft, syntheticAttestation);
    if (!body) return { ok: false, failure: null };
    const refused = refuseParagraphs([
      {
        field: "source_description",
        label: "Ghi rõ thêm về nguồn",
        text: draft.source_description,
        limit: constraints.source_characters,
      },
      ...(editor.kind === "edit"
        ? [
            {
              field: "correction_reason" as const,
              label: "Lý do hiệu chỉnh",
              text: draft.correction_reason,
              limit: constraints.reason_characters,
            },
          ]
        : []),
    ]);
    if (refused) return { ok: false, failure: refused };
    if (editor.kind === "edit") {
      if (!editor.base) return { ok: false, failure: null };
      return {
        ok: true,
        operation: {
          ...common,
          kind: "edit",
          id: editor.base.id,
          body: {
            ...body,
            expected_revision: editor.base.revision,
            correction_reason: normalizeParagraph(draft.correction_reason),
          },
        },
      };
    }
    return {
      ok: true,
      operation: { ...common, kind: "create", id: null, body },
    };
  }

  if (editor.kind === "renew") {
    if (!editor.base) return { ok: false, failure: null };
    const errors: FieldError[] = [];
    if (
      editor.base.consent_status === "expired" &&
      normalizeParagraph(draft.renewal_contact) === ""
    ) {
      errors.push(RENEWAL_CONTACT_REQUIRED);
    }
    const endError = renewalEndProblem(editor.base, draft.consent_expires_at);
    if (endError) {
      errors.push({
        field: "consent_expires_at",
        code:
          draft.consent_expires_at.trim() === ""
            ? "FIELD_REQUIRED"
            : "VALUE_INVALID",
        message: endError,
      });
    }
    const refusedReason = refuseParagraphs([
      {
        field: "reason",
        label: "Ứng viên đã đồng ý lại bằng cách nào",
        text: reason,
        limit: constraints.reason_characters,
      },
    ]);
    if (refusedReason?.errors) errors.push(...refusedReason.errors);
    if (!draft.consent_confirmed) {
      errors.push({
        field: "consent_confirmed",
        code: "FIELD_REQUIRED",
        message: "Đánh dấu xác nhận khi ứng viên đã đồng ý.",
      });
    }
    const [firstError, ...otherErrors] = errors;
    if (firstError) {
      return {
        ok: false,
        failure: {
          code: "CANDIDATE_INPUT_INVALID",
          message: otherErrors.length
            ? "Chưa lưu được. Kiểm tra lại các ô báo lỗi rồi lưu lại."
            : firstError.message,
          field: otherErrors.length ? null : firstError.field,
          action: null,
          errors,
        },
      };
    }
    return {
      ok: true,
      operation: {
        ...common,
        kind: "renew",
        id: editor.base.id,
        body: {
          expected_revision: editor.base.revision,
          reason: normalizeParagraph(reason),
          consent_expires_at: draft.consent_expires_at,
          consent_confirmed: true,
          contact:
            editor.base.consent_status === "expired"
              ? normalizeParagraph(draft.renewal_contact)
              : null,
        },
      },
    };
  }

  if (!editor.base) return { ok: false, failure: null };
  const normalizedReason = normalizeParagraph(reason);
  if (
    editor.kind === "withdraw" ||
    paragraphLength(reason) > constraints.reason_characters
  ) {
    const refused = refuseParagraphs([
      {
        field: "reason",
        label: "Lý do thao tác",
        text: reason,
        limit: constraints.reason_characters,
      },
    ]);
    if (refused) return { ok: false, failure: refused };
  }
  return {
    ok: true,
    operation: {
      ...common,
      kind: editor.kind,
      id: editor.base.id,
      body: {
        expected_revision: editor.base.revision,
        reason:
          editor.kind === "withdraw"
            ? normalizedReason
            : normalizedReason || DEFAULT_LIFECYCLE_REASON,
      },
    },
  };
}

export function describeCandidateSuccess(
  kind: CandidateCommand["kind"],
  result: CandidateMutationResult,
): string {
  switch (kind) {
    case "restore":
      return hasRestoreSummary(result)
        ? describeRestore(result.restore, result.candidate.archived_at !== null)
        : "Đã đưa lại vào danh sách.";
    case "create":
      return "Đã thêm ứng viên. Tiếp theo: tải CV lên.";
    case "edit":
      return "Đã lưu thay đổi.";
    case "archive":
      return "Đã gỡ khỏi danh sách.";
    case "renew":
      return `Đã gia hạn đồng ý đến ${formatTimestamp(result.candidate.consent_expires_at)}. CV, ứng tuyển và điểm chấm được giữ nguyên.`;
    case "withdraw":
      return "Đã rút lại đồng ý.";
  }
}

export function isRetryableCandidateError(
  error: CandidateRequestError,
): boolean {
  return (
    outcomeUnknown(error.status) || error.record.action === "retry_same_command"
  );
}
