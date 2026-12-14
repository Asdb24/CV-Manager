import { useEffect, useRef, useState } from "react";
import { Button, Checkbox, Field, Select, StateNotice, Textarea } from "@cv/ui";
import type { MemorySessionState } from "@cv/api-client/session";
import type {
  Definition,
  JD,
  JobSource,
  RubricDraftResult,
} from "@cv/api-client/position";
import { assistantStatus, type AssistantTurn } from "./assistant-status";

const POLL_MS = 3000;
// rubric_assistant.max_requirement_chars of the shipped configuration; the server refuses a
// longer requirement against its own setting.
const REQUIREMENT_MAX = 1500;

// Why the assistant cannot run now (the `reason` of RUBRIC_ASSIST_UNAVAILABLE).
const REASONS: Record<string, string> = {
  RUBRIC_ASSIST_DISABLED: "Trợ lý AI đang tắt trên máy này.",
  RUBRIC_ASSIST_PROMPT_MISMATCH:
    "Cấu hình trợ lý AI chưa được kiểm định; liên hệ người quản trị.",
  LOCAL_AI_CHECKING: "Đang kiểm tra tệp mô hình AI; thử lại sau ít phút.",
  LOCAL_AI_RUNTIME_MISSING: "Thiếu chương trình chạy mô hình AI.",
  LOCAL_AI_MODEL_MISSING: "Thiếu tệp mô hình AI.",
  LOCAL_AI_MODEL_CORRUPT: "Tệp mô hình AI bị hỏng hoặc không khớp mã kiểm tra.",
  LOCAL_AI_RUNNER_STOPPED: "Bộ chạy AI chưa sẵn sàng; khởi động lại ứng dụng.",
};

type Turn = AssistantTurn;

function failure(error: unknown): string {
  const value = error as
    { code?: unknown; message?: unknown; reason?: unknown } | undefined;
  const reason =
    typeof value?.reason === "string" ? REASONS[value.reason] : undefined;
  const message =
    typeof value?.message === "string"
      ? value.message
      : "Chưa gửi được yêu cầu. Kiểm tra quyền và kết nối.";
  return reason ? `${message} ${reason}` : message;
}

function DraftSummary({
  result,
  disabled,
  onApply,
}: {
  result: RubricDraftResult;
  disabled: boolean;
  onApply: () => void;
}) {
  const errors = result.quality.issues.filter(
    (issue) => issue.severity === "error",
  );
  const warnings = result.quality.issues.filter(
    (issue) => issue.severity === "warning",
  );
  return (
    <div className="rubric-assistant-draft">
      <p>
        Bản nháp lượt {result.turn}: {result.definition.criteria.length} tiêu
        chí, tổng trọng số {result.quality.weight_total}.
      </p>
      <ul>
        {result.definition.criteria.map((criterion) => (
          <li key={criterion.key}>
            {criterion.title}: trọng số {criterion.weight}
            {criterion.mandatory ? ", bắt buộc" : ""}
          </li>
        ))}
      </ul>
      {result.notes_vi && <p>Ghi chú của AI: {result.notes_vi}</p>}
      {errors.length > 0 && (
        <div role="alert">
          <p>Cần nhân viên bổ sung trước khi duyệt:</p>
          <ul>
            {errors.map((issue) => (
              <li key={issue.id}>
                {issue.message}
                {issue.criterion_key ? ` (${issue.criterion_key})` : ""}
              </li>
            ))}
          </ul>
        </div>
      )}
      {warnings.length > 0 && (
        <p>
          {warnings.length} cảnh báo cần nhân viên xem lại và xác nhận trong
          biểu mẫu.
        </p>
      )}
      <Button disabled={disabled} onClick={onApply}>
        Đưa vào biểu mẫu
      </Button>
    </div>
  );
}

/** A chat panel: staff describe what the position needs, the local AI drafts a rubric, and
 * staff put the draft into the rubric form to edit, save and approve it themselves. */
export function RubricAssistant({
  session,
  companyId,
  positionId,
  jds,
  sources,
  defaultJdId,
  disabled,
  onApply,
}: {
  session: MemorySessionState;
  companyId: string;
  positionId: string;
  jds: JD[];
  sources: JobSource[];
  defaultJdId: string;
  disabled: boolean;
  onApply: (definition: Definition, result: RubricDraftResult) => void;
}) {
  const [jdId, setJdId] = useState(defaultJdId);
  const [sourceIds, setSourceIds] = useState<string[]>(() =>
    sources
      .filter((source) => source.status === "approved")
      .map((source) => source.id),
  );
  const [text, setText] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [sending, setSending] = useState(false);
  // The turn just sent takes focus: the send button and the text box are disabled while the
  // AI drafts, and the draft and its "Đưa vào biểu mẫu" arrive in that turn.
  const turnItems = useRef<(HTMLLIElement | null)[]>([]);
  const focusTurn = useRef<number | null>(null);
  const requirementBox = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const index = focusTurn.current;
    if (index === null) return;
    focusTurn.current = null;
    turnItems.current[index]?.focus();
  }, [turns.length]);
  const last = turns.at(-1);
  const waiting =
    last?.draftId != null &&
    last.error === null &&
    (last.state === null ||
      last.state.state === "queued" ||
      last.state.state === "running");
  // The conversation continues from the last draft that finished.
  const previous = [...turns]
    .reverse()
    .find((turn) => turn.state?.state === "completed")?.draftId;
  const params = { company_id: companyId, position_id: positionId };

  useEffect(() => {
    const draftId = last?.draftId;
    if (!waiting || !draftId) return;
    const controller = new AbortController();
    let timer: number | undefined;
    const poll = async () => {
      try {
        const result = await session
          .client()
          .GET(
            "/staff/v1/companies/{company_id}/positions/{position_id}/rubric-drafts/{draft_id}",
            {
              params: {
                path: {
                  company_id: companyId,
                  position_id: positionId,
                  draft_id: draftId,
                },
              },
              signal: controller.signal,
            },
          );
        if (controller.signal.aborted) return;
        if (result.data) {
          const state = result.data;
          setTurns((old) =>
            old.map((turn) =>
              turn.draftId === draftId ? { ...turn, state } : turn,
            ),
          );
          if (state.state !== "queued" && state.state !== "running") return;
        } else if (result.response.status < 500) {
          // Refused (access withdrawn, position gone): asking again cannot help.
          const error = failure(result.error);
          setTurns((old) =>
            old.map((turn) =>
              turn.draftId === draftId ? { ...turn, error } : turn,
            ),
          );
          return;
        }
      } catch {
        if (controller.signal.aborted) return;
      }
      timer = window.setTimeout(() => {
        void poll();
      }, POLL_MS);
    };
    timer = window.setTimeout(() => {
      void poll();
    }, POLL_MS);
    return () => {
      controller.abort();
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [waiting, last?.draftId, session, companyId, positionId]);

  async function send() {
    const requirement = text.trim();
    if (!requirement || !jdId) return;
    setSending(true);
    focusTurn.current = turns.length;
    try {
      const result = await session
        .client()
        .POST(
          "/staff/v1/companies/{company_id}/positions/{position_id}/rubric-drafts",
          {
            params: { path: params },
            body: {
              jd_id: jdId,
              requirement,
              source_ids: sourceIds,
              previous_draft_id: previous ?? null,
            },
          },
        );
      if (result.data) {
        setTurns((old) => [
          ...old,
          {
            requirement,
            draftId: result.data.draft_id,
            state: null,
            error: null,
          },
        ]);
        setText("");
      } else {
        setTurns((old) => [
          ...old,
          {
            requirement,
            draftId: null,
            state: null,
            error: failure(result.error),
          },
        ]);
      }
    } catch {
      setTurns((old) => [
        ...old,
        {
          requirement,
          draftId: null,
          state: null,
          error: "Chưa gửi được yêu cầu. Kiểm tra kết nối rồi thử lại.",
        },
      ]);
    } finally {
      setSending(false);
    }
  }

  return (
    <section aria-label="Trợ lý soạn bộ tiêu chí" className="rubric-assistant">
      <h4>Trợ lý AI soạn bộ tiêu chí</h4>
      <p>
        Mô tả điều vị trí cần; AI trên máy này soạn bản nháp để bạn sửa và tự
        duyệt. AI không lưu và không duyệt bộ tiêu chí.
      </p>
      <div className="position-fields">
        <Field label="JD cho trợ lý đọc">
          <Select
            value={jdId}
            disabled={disabled || turns.length > 0}
            onChange={(_, d) => {
              setJdId(d.value);
            }}
          >
            <option value="">Chọn một bản JD</option>
            {jds.map((jd) => (
              <option key={jd.id} value={jd.id}>
                JD {jd.version} (
                {jd.status === "approved" ? "đã duyệt" : "nháp"})
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <fieldset disabled={disabled}>
        <legend>Nguồn gắn cho các tiêu chí của bản nháp</legend>
        {sources.length === 0 && (
          <p>Vị trí chưa có nguồn; thêm nguồn trước khi duyệt bộ tiêu chí.</p>
        )}
        {sources.map((source) => (
          <Checkbox
            key={source.id}
            label={`${source.title} (bản ${String(source.version)})`}
            checked={sourceIds.includes(source.id)}
            onChange={(_, d) => {
              setSourceIds((old) =>
                d.checked === true
                  ? [...old, source.id]
                  : old.filter((id) => id !== source.id),
              );
            }}
          />
        ))}
      </fieldset>
      {/* One status line that stays in the page says each step once and then what the draft
          holds; the notices in the turns below are not live, so nothing is said twice. */}
      <p role="status" aria-live="polite" className="sr-only">
        {assistantStatus(last)}
      </p>
      <ol className="rubric-assistant-turns" aria-label="Cuộc trao đổi">
        {turns.map((turn, index) => (
          <li
            key={index}
            tabIndex={-1}
            ref={(item) => {
              turnItems.current[index] = item;
            }}
          >
            <p>
              <strong>Bạn:</strong> {turn.requirement}
            </p>
            {turn.error && <StateNotice kind="error" title={turn.error} />}
            {turn.draftId && turn.state === null && !turn.error && (
              <StateNotice
                kind="loading"
                live={false}
                title="Đã gửi yêu cầu cho AI."
              />
            )}
            {turn.state?.state === "queued" && (
              <StateNotice
                kind="loading"
                live={false}
                title={`Đang chờ lượt chạy AI (còn ${String(turn.state.queue_ahead)} việc trước).`}
              />
            )}
            {turn.state?.state === "running" && (
              <StateNotice
                kind="loading"
                live={false}
                title="AI đang soạn bản nháp; việc này có thể mất vài phút."
              />
            )}
            {(turn.state?.state === "failed" ||
              turn.state?.state === "expired") && (
              <StateNotice
                kind="error"
                title={turn.state.message ?? "AI chưa soạn được bản nháp."}
              />
            )}
            {turn.state?.state === "completed" && turn.state.result && (
              <DraftSummary
                result={turn.state.result}
                disabled={disabled}
                onApply={() => {
                  const result = turn.state?.result;
                  if (result)
                    onApply(structuredClone(result.definition), result);
                }}
              />
            )}
          </li>
        ))}
      </ol>
      <Field
        label={
          previous
            ? "Yêu cầu chỉnh bản nháp"
            : "Yêu cầu tuyển dụng (ví dụ: kỹ năng, kinh nghiệm, điều bắt buộc)"
        }
      >
        <Textarea
          textarea={{ ref: requirementBox }}
          value={text}
          maxLength={REQUIREMENT_MAX}
          disabled={disabled || waiting || sending}
          onChange={(_, d) => {
            setText(d.value);
          }}
        />
      </Field>
      <div className="position-actions">
        <Button
          disabled={
            disabled || waiting || sending || !text.trim() || jdId === ""
          }
          onClick={() => {
            void send();
          }}
        >
          {previous ? "Gửi yêu cầu chỉnh" : "Gửi cho AI soạn"}
        </Button>
        <Button
          disabled={waiting || sending || turns.length === 0}
          onClick={() => {
            setTurns([]);
            setText("");
            // This button is disabled once the conversation is empty: the next step is typing.
            requirementBox.current?.focus();
          }}
        >
          Bắt đầu cuộc trao đổi mới
        </Button>
      </div>
    </section>
  );
}
