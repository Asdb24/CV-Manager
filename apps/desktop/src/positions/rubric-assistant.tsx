import { useEffect, useId, useRef, useState } from "react";
import { IconRefresh, IconSend, IconSparkles } from "@tabler/icons-react";
import { staffAuthorityKey } from "@cv/api-client/company";
import { outcomeUnknown } from "@cv/api-client/retry";
import type { MemorySessionState } from "@cv/api-client/session";
import type {
  Definition,
  JD,
  JobSource,
  RubricDraftResult,
} from "@cv/api-client/position";
import { UiStateNotice } from "@cv/ui";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@cv/ui/components/ui/card";
import { Checkbox } from "@cv/ui/components/ui/checkbox";
import { Label } from "@cv/ui/components/ui/label";
import { Textarea } from "@cv/ui/components/ui/textarea";
import { FoldButton } from "../fold-button";
import { LOCAL_AI_UNAVAILABLE_REASONS } from "../local-ai-reasons";
import {
  assistantStatus,
  completedDraftIds,
  isWaitingTurn,
  type AssistantTurn,
} from "./assistant-status";
import { qualityErrors } from "./quality";
import {
  keepAssistantConversation,
  keptAssistantConversation,
} from "./workspace-store";

const POLL_MS = 3000;
// rubric_assistant.max_requirement_chars of the shipped configuration; the server refuses a
// longer requirement against its own setting.
export const REQUIREMENT_MAX = 1500;
export const DEFAULT_AI_REQUIREMENT = "Soạn bộ tiêu chí theo mô tả công việc.";

// Why the assistant cannot run now (the `reason` of RUBRIC_ASSIST_UNAVAILABLE).
const REASONS: Record<string, string> = {
  ...LOCAL_AI_UNAVAILABLE_REASONS,
  LOCAL_AI_CHECKING: "Đang kiểm tra tệp mô hình AI; thử lại sau ít phút.",
  RUBRIC_ASSIST_DISABLED: "Trợ lý AI đang tắt trên máy này.",
  RUBRIC_ASSIST_PROMPT_MISMATCH:
    "Cấu hình trợ lý AI chưa được kiểm định; liên hệ người quản trị.",
};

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

function isUnavailableError(error: unknown): boolean {
  const value = error as { code?: unknown } | undefined;
  return value?.code === "RUBRIC_ASSIST_UNAVAILABLE";
}

function DraftSummary({
  result,
  applied,
  disabled,
  disabledDescribedBy,
  onApply,
}: {
  result: RubricDraftResult;
  applied: boolean;
  disabled: boolean;
  disabledDescribedBy?: string | undefined;
  onApply: () => void;
}) {
  const errors = qualityErrors(result.quality.issues, result.definition);
  const warnings = result.quality.issues.filter(
    (issue) => issue.severity === "warning",
  );
  return (
    <div className="mt-2 grid gap-3 rounded-[var(--radius,0.5rem)] border border-border bg-muted/30 p-3.5 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="m-0 font-semibold text-foreground">
          Bản nháp lượt{" "}
          <span className="font-mono tabular-nums">{result.turn}</span>:{" "}
          <span className="font-mono tabular-nums">
            {result.definition.criteria.length}
          </span>{" "}
          tiêu chí, tổng trọng số{" "}
          <span className="font-mono tabular-nums">
            {result.quality.weight_total}
          </span>
          .
        </p>
        <Badge variant="estimate">Đề xuất AI — cần duyệt</Badge>
      </div>
      <ul className="m-0 grid list-disc gap-1 pl-5 text-foreground">
        {result.definition.criteria.map((criterion) => (
          <li key={criterion.key}>
            {criterion.title}: trọng số{" "}
            <span className="font-mono tabular-nums">{criterion.weight}</span>
            {criterion.mandatory ? ", bắt buộc" : ""}
          </li>
        ))}
      </ul>
      <p className="m-0 text-xs font-medium text-warning">
        Trọng số AI gợi ý, khách hàng chưa xác nhận: sửa trong biểu mẫu nếu
        khách hàng nêu khác.
      </p>
      {result.notes_vi && (
        <p className="m-0 text-sm text-muted-foreground">
          Ghi chú của AI: {result.notes_vi}
        </p>
      )}
      {errors.length > 0 && (
        <div
          role="alert"
          className="rounded-[var(--radius,0.5rem)] border border-destructive/35 bg-destructive-soft p-3 text-sm text-destructive-soft-fg"
        >
          <p className="m-0 font-semibold">
            {applied
              ? "Bổ sung trong biểu mẫu trước khi duyệt:"
              : "Bấm “Đưa vào biểu mẫu”, rồi bổ sung trong biểu mẫu trước khi duyệt:"}
          </p>
          <ul className="mt-1 mb-0 list-disc pl-5">
            {errors.map(({ code, text }) => (
              <li key={code}>{text}</li>
            ))}
          </ul>
        </div>
      )}
      {warnings.length > 0 && (
        <p className="m-0 text-xs font-medium text-warning">
          {warnings.length} cảnh báo cần nhân viên xem lại và xác nhận trong
          biểu mẫu.
        </p>
      )}
      <div>
        <Button
          type="button"
          disabled={disabled}
          aria-describedby={disabledDescribedBy}
          onClick={onApply}
        >
          {applied ? "Đưa lại vào biểu mẫu" : "Đưa vào biểu mẫu"}
        </Button>
      </div>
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
  disabledDescribedBy,
  onApply,
  onAvailabilityChange,
}: {
  session: MemorySessionState;
  companyId: string;
  positionId: string;
  jds: JD[];
  sources: JobSource[];
  defaultJdId: string;
  disabled: boolean;
  disabledDescribedBy?: string | undefined;
  onApply: (
    definition: Definition,
    result: RubricDraftResult,
    options?: { auto?: boolean | undefined },
  ) => boolean;
  onAvailabilityChange?: ((available: boolean) => void) | undefined;
}) {
  const idPrefix = useId();
  const sourcesPanelId = `${idPrefix}-assistant-sources`;
  const authority = staffAuthorityKey(session);
  const [keptInitial] = useState(() =>
    keptAssistantConversation(session, companyId, positionId),
  );
  // Once a conversation starts, keep its first JD until staff start a new one.
  const [conversationJdId, setConversationJdId] = useState<string | null>(
    () => keptInitial?.conversationJdId ?? null,
  );
  const jdId = conversationJdId ?? defaultJdId;
  const onApplyRef = useRef(onApply);
  onApplyRef.current = onApply;
  const onAvailabilityChangeRef = useRef(onAvailabilityChange);
  onAvailabilityChangeRef.current = onAvailabilityChange;
  const autoAppliedRef = useRef(
    new Set<string>(completedDraftIds(keptInitial?.turns)),
  );
  const resumedDraftIdRef = useRef<string | null>(
    isWaitingTurn(keptInitial?.turns.at(-1))
      ? (keptInitial?.turns.at(-1)?.draftId ?? null)
      : null,
  );
  // Every approved source is sent by default; when two or more exist, staff can
  // narrow them inside "Nâng cao".
  const approvedSources = sources.filter(
    (source) => source.status === "approved",
  );
  const [pickedSources, setPickedSources] = useState<Record<string, boolean>>(
    {},
  );
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const sourceIds = approvedSources
    .filter((source) => pickedSources[source.id] ?? true)
    .map((source) => source.id);
  const [text, setText] = useState(() =>
    keptInitial && keptInitial.turns.length > 0 ? "" : DEFAULT_AI_REQUIREMENT,
  );
  const [turns, setTurns] = useState<AssistantTurn[]>(
    () => keptInitial?.turns ?? [],
  );
  const [sending, setSending] = useState(false);
  const sendAbortRef = useRef<AbortController | null>(null);
  const sendingRef = useRef(false);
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

  useEffect(() => {
    keepAssistantConversation(
      session,
      authority,
      companyId,
      positionId,
      turns.length === 0 && conversationJdId === null
        ? null
        : { conversationJdId, turns },
    );
  }, [session, authority, companyId, positionId, conversationJdId, turns]);

  const last = turns.at(-1);
  const waiting = isWaitingTurn(last);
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
          let applied: boolean | undefined;
          if (state.state === "completed") {
            onAvailabilityChangeRef.current?.(true);
            if (state.result && !autoAppliedRef.current.has(draftId)) {
              autoAppliedRef.current.add(draftId);
              applied = onApplyRef.current(
                structuredClone(state.result.definition),
                state.result,
                { auto: true },
              );
            }
          } else if (
            state.state === "failed" &&
            state.error_code === "RUBRIC_ASSIST_UNAVAILABLE"
          ) {
            onAvailabilityChangeRef.current?.(false);
          }
          setTurns((old) =>
            old.map((turn) =>
              turn.draftId === draftId
                ? {
                    ...turn,
                    state,
                    ...(applied !== undefined ? { applied } : {}),
                  }
                : turn,
            ),
          );
          if (state.state !== "queued" && state.state !== "running") return;
        } else if (!outcomeUnknown(result.response.status)) {
          // Refused (access withdrawn, position gone): asking again cannot help.
          if (isUnavailableError(result.error)) {
            onAvailabilityChangeRef.current?.(false);
          }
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
    if (resumedDraftIdRef.current === draftId) {
      resumedDraftIdRef.current = null;
      void poll();
    } else {
      timer = window.setTimeout(() => {
        void poll();
      }, POLL_MS);
    }
    return () => {
      controller.abort();
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [waiting, last?.draftId, session, companyId, positionId]);

  useEffect(
    () => () => {
      sendAbortRef.current?.abort();
      sendAbortRef.current = null;
      sendingRef.current = false;
    },
    [],
  );

  async function send() {
    const requirement = text.trim();
    if (sendingRef.current || !requirement || !jdId) return;
    sendingRef.current = true;
    sendAbortRef.current?.abort();
    const controller = new AbortController();
    sendAbortRef.current = controller;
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
            signal: controller.signal,
          },
        );
      if (controller.signal.aborted) return;
      if (result.data) {
        if (conversationJdId === null) {
          setConversationJdId(jdId);
        }
        setTurns((old) => [
          ...old,
          {
            requirement,
            draftId: result.data.draft_id,
            state: null,
            error: null,
            applied: false,
          },
        ]);
        setText("");
      } else {
        if (isUnavailableError(result.error)) {
          onAvailabilityChangeRef.current?.(false);
        }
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
      if (controller.signal.aborted) return;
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
      if (sendAbortRef.current === controller) {
        sendAbortRef.current = null;
        sendingRef.current = false;
        if (!controller.signal.aborted) setSending(false);
      }
    }
  }

  function applyTurn(index: number, result: RubricDraftResult) {
    if (!onApply(structuredClone(result.definition), result, { auto: false })) {
      return;
    }
    setTurns((old) =>
      old.map((item, i) => (i === index ? { ...item, applied: true } : item)),
    );
  }

  const activeJd = jds.find((jd) => jd.id === jdId);
  const currentJd = jds.find((jd) => jd.id === defaultJdId);
  const jdChanged =
    conversationJdId !== null &&
    defaultJdId !== "" &&
    defaultJdId !== conversationJdId;

  return (
    <Card>
      <section aria-label="Trợ lý soạn bộ tiêu chí">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2">
            <IconSparkles
              className="size-4 shrink-0 text-primary"
              aria-hidden="true"
            />
            Trợ lý AI soạn bộ tiêu chí
          </CardTitle>
          <CardDescription>
            Mô tả điều vị trí cần; AI trên máy này soạn bản nháp để bạn sửa và
            tự duyệt. AI không lưu và không duyệt bộ tiêu chí.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <div className="grid gap-1.5 text-sm">
            <p className="m-0 text-muted-foreground">
              {jdId === ""
                ? "Vị trí chưa có JD. Soạn và duyệt JD ở thẻ Mô tả trước khi dùng trợ lý."
                : activeJd
                  ? jdChanged
                    ? `Trợ lý đọc JD bản ${String(activeJd.version)}.`
                    : `Trợ lý đọc JD bản ${String(activeJd.version)} (đang dùng).`
                  : "Trợ lý đọc JD đang dùng của vị trí."}
            </p>
            {jdChanged && (
              <UiStateNotice
                kind="info"
                live={false}
                className="my-0"
                title={
                  currentJd
                    ? `JD đang dùng đã đổi sang bản ${String(currentJd.version)}. Bấm “Bắt đầu cuộc trao đổi mới” để trợ lý đọc bản này.`
                    : "JD đang dùng đã đổi. Bấm “Bắt đầu cuộc trao đổi mới” để trợ lý đọc bản này."
                }
              />
            )}
          </div>

          {approvedSources.length >= 2 && (
            <div className="rounded-[var(--radius,0.5rem)] border border-border bg-muted/20">
              <FoldButton
                open={sourcesOpen}
                onToggle={() => {
                  setSourcesOpen((was) => !was);
                }}
                controls={sourcesPanelId}
                data-fold="assistant-sources"
                className="w-full px-3 py-2"
              >
                <span>Nâng cao</span>
              </FoldButton>
              <div
                id={sourcesPanelId}
                hidden={!sourcesOpen}
                className="border-t border-border p-3"
              >
                <fieldset
                  disabled={disabled}
                  className="m-0 grid min-w-0 gap-2 border-0 p-0"
                >
                  <legend className="mb-1 text-xs font-semibold text-foreground">
                    Nguồn gắn cho các tiêu chí của bản nháp
                  </legend>
                  <div className="flex flex-wrap gap-3">
                    {approvedSources.map((source) => {
                      const boxId = `${idPrefix}-src-${source.id}`;
                      return (
                        <div
                          key={source.id}
                          className="flex items-center gap-2.5"
                        >
                          <Checkbox
                            id={boxId}
                            disabled={disabled}
                            checked={sourceIds.includes(source.id)}
                            onCheckedChange={(checked) => {
                              setPickedSources((old) => ({
                                ...old,
                                [source.id]: checked === true,
                              }));
                            }}
                          />
                          <Label
                            htmlFor={boxId}
                            className="cursor-pointer font-medium"
                          >
                            {source.title} (bản {String(source.version)})
                          </Label>
                        </div>
                      );
                    })}
                  </div>
                </fieldset>
              </div>
            </div>
          )}

          {/* One status line that stays in the page says each step once and then what the draft
              holds; the notices in the turns below are not live, so nothing is said twice. */}
          <p role="status" aria-live="polite" className="sr-only">
            {assistantStatus(last)}
          </p>

          {turns.length > 0 && (
            <ol
              className="m-0 grid list-none gap-3 p-0"
              aria-label="Cuộc trao đổi"
            >
              {turns.map((turn, index) => (
                <li
                  key={index}
                  tabIndex={-1}
                  ref={(item) => {
                    turnItems.current[index] = item;
                  }}
                  className="rounded-[var(--radius,0.5rem)] border border-border bg-card p-3.5 focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  <p className="m-0 text-sm text-foreground">
                    <strong>Bạn:</strong> {turn.requirement}
                  </p>
                  {turn.error && (
                    <UiStateNotice
                      kind="error"
                      className="mt-2 mb-0"
                      title={turn.error}
                    />
                  )}
                  {turn.draftId && turn.state === null && !turn.error && (
                    <UiStateNotice
                      kind="loading"
                      live={false}
                      className="mt-2 mb-0"
                      title="Đã gửi yêu cầu cho AI."
                    />
                  )}
                  {turn.state?.state === "queued" && (
                    <UiStateNotice
                      kind="loading"
                      live={false}
                      className="mt-2 mb-0"
                      title={`Đang chờ lượt chạy AI (còn ${String(turn.state.queue_ahead)} việc trước).`}
                    />
                  )}
                  {turn.state?.state === "running" && (
                    <UiStateNotice
                      kind="loading"
                      live={false}
                      className="mt-2 mb-0"
                      title="AI đang soạn bản nháp; việc này có thể mất vài phút."
                    />
                  )}
                  {(turn.state?.state === "failed" ||
                    turn.state?.state === "expired") && (
                    <UiStateNotice
                      kind="error"
                      className="mt-2 mb-0"
                      title={
                        turn.state.message ?? "AI chưa soạn được bản nháp."
                      }
                    />
                  )}
                  {turn.state?.state === "completed" && turn.state.result && (
                    <DraftSummary
                      result={turn.state.result}
                      applied={turn.applied === true}
                      disabled={disabled}
                      disabledDescribedBy={disabledDescribedBy}
                      onApply={() => {
                        if (turn.state?.result) {
                          applyTurn(index, turn.state.result);
                        }
                      }}
                    />
                  )}
                </li>
              ))}
            </ol>
          )}

          <div className="flex min-w-0 flex-col gap-1.5">
            <Label htmlFor={`${idPrefix}-requirement`}>
              {previous
                ? "Yêu cầu chỉnh bản nháp"
                : "Yêu cầu tuyển dụng (ví dụ: kỹ năng, kinh nghiệm, điều bắt buộc)"}
            </Label>
            <Textarea
              ref={requirementBox}
              id={`${idPrefix}-requirement`}
              data-next-step-target=""
              rows={3}
              value={text}
              maxLength={REQUIREMENT_MAX}
              disabled={disabled || waiting || sending}
              onChange={(event) => {
                setText(event.target.value);
              }}
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              disabled={
                disabled || waiting || sending || !text.trim() || jdId === ""
              }
              aria-describedby={disabledDescribedBy}
              onClick={() => {
                void send();
              }}
            >
              <IconSend className="size-4" aria-hidden="true" />
              {previous ? "Gửi yêu cầu chỉnh" : "Để AI soạn"}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={waiting || sending || turns.length === 0}
              onClick={() => {
                autoAppliedRef.current.clear();
                resumedDraftIdRef.current = null;
                setTurns([]);
                setText(DEFAULT_AI_REQUIREMENT);
                setConversationJdId(null);
                // This button is disabled once the conversation is empty: the next step is typing.
                requirementBox.current?.focus();
              }}
            >
              <IconRefresh className="size-4" aria-hidden="true" />
              Bắt đầu cuộc trao đổi mới
            </Button>
          </div>
        </CardContent>
      </section>
    </Card>
  );
}
