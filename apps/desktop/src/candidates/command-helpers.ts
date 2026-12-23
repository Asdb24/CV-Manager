import { outcomeUnknown } from "@cv/api-client/retry";
import type { MemorySessionState } from "@cv/api-client/session";
import { midSentence, normalizeParagraph, paragraphLength } from "../format";
import { describeRestore } from "../restore-summary";
import {
  hasRestoreSummary,
  type Candidate,
  type CandidateClient,
  type CandidateConstraints,
  type CandidateFailure,
  type CandidateMutationResult,
  type CandidateRequestError,
} from "./client";
import type { CandidateCommand } from "./commands";
import { actionLabels } from "./detail";
import { candidateBody, missingChoices, type CandidateDraft } from "./form";

export type CandidateEditor = {
  kind: CandidateCommand["kind"];
  base: Candidate | null;
};

export function executeCandidateCommand(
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
  }
}

type FieldError = NonNullable<CandidateFailure["errors"]>[number];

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
    const missing = missingChoices(draft);
    if (missing.length) {
      return {
        ok: false,
        failure: {
          code: "CANDIDATE_CONFIRMATION_REQUIRED",
          message:
            "Chưa lưu được. Chọn đủ chính sách và ngày hết hạn đồng ý ở các ô báo lỗi rồi lưu lại.",
          field: null,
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
    if (!body) {
      return {
        ok: false,
        failure: {
          code: "CANDIDATE_CONFIRMATION_REQUIRED",
          message: syntheticAttestation
            ? "Chọn loại nguồn và xác nhận đồng ý, dữ liệu tổng hợp trước khi lưu."
            : "Chọn loại nguồn và xác nhận đồng ý trước khi lưu.",
          field: null,
          action: null,
          errors: [],
        },
      };
    }
    const refused = refuseParagraphs([
      {
        field: "source_description",
        label: "Nội dung ghi nhận nguồn",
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

  if (!editor.base) return { ok: false, failure: null };
  const refused = refuseParagraphs([
    {
      field: "reason",
      label: "Lý do thao tác",
      text: reason,
      limit: constraints.reason_characters,
    },
  ]);
  if (refused) return { ok: false, failure: refused };
  return {
    ok: true,
    operation: {
      ...common,
      kind: editor.kind,
      id: editor.base.id,
      body: {
        expected_revision: editor.base.revision,
        reason: normalizeParagraph(reason),
      },
    },
  };
}

export function describeCandidateSuccess(
  kind: CandidateCommand["kind"],
  result: CandidateMutationResult,
): string {
  if (kind === "restore" && hasRestoreSummary(result)) {
    return describeRestore(
      result.restore,
      result.candidate.archived_at !== null,
    );
  }
  if (kind === "create") return "Đã tạo ứng viên.";
  if (kind === "edit") return "Đã lưu hiệu chỉnh ứng viên.";
  return `Đã ghi nhận: ${midSentence(actionLabels[kind])}.`;
}

export function isRetryableCandidateError(
  error: CandidateRequestError,
): boolean {
  return (
    outcomeUnknown(error.status) || error.record.action === "retry_same_command"
  );
}
