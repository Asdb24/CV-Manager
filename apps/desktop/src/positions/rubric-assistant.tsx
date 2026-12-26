import { useEffect, useId, useRef, useState } from "react";
import { IconRefresh, IconSend, IconSparkles } from "@tabler/icons-react";
import { staffAuthorityKey } from "@cv/api-client/company";
import { outcomeUnknown } from "@cv/api-client/retry";
import type { MemorySessionState } from "@cv/api-client/session";
import type {
  Bounds,
  Definition,
  JD,
  JobSource,
  RubricDraftResult,
} from "@cv/api-client/position";
import { UiStateNotice } from "@cv/ui";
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
import {
  RUBRIC_ASSIST_SOURCE_CEILING,
  defaultApprovedSourceIds,
} from "./jd-source";
import { AssistantTurnItem } from "./rubric-assistant-draft";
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

/** A chat panel: staff describe what the position needs, the local AI drafts a rubric, and
 * staff put the draft into the rubric form to edit, save and approve it themselves. */
export function RubricAssistant({
  session,
  companyId,
  positionId,
  jds,
  sources,
  bounds = null,
  defaultJdId,
  detailLoaded = true,
  disabled,
  onApply,
  onAvailabilityChange,
}: {
  session: MemorySessionState;
  companyId: string;
  positionId: string;
  jds: JD[];
  sources: JobSource[];
  bounds?: Bounds | null | undefined;
  defaultJdId: string;
  detailLoaded?: boolean | undefined;
  disabled: boolean;
  onApply: (
    definition: Definition,
    result: RubricDraftResult,
    options?: {
      auto?: boolean | undefined;
      preserveEmptySources?: boolean | undefined;
    },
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
  const locked = disabled || !detailLoaded;
  // Approved sources up to the configured limit are selected by default; when two or more
  // exist, staff can narrow them inside "Nâng cao".
  const approvedSources = sources.filter(
    (source) => source.status === "approved",
  );
  const [pickedSources, setPickedSources] = useState<Record<string, boolean>>(
    () => keptInitial?.pickedSources ?? {},
  );
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const sourceLimit = bounds?.source_limit;
  const maxSources =
    sourceLimit !== undefined
      ? Math.min(sourceLimit, RUBRIC_ASSIST_SOURCE_CEILING)
      : RUBRIC_ASSIST_SOURCE_CEILING;
  const defaultSelectedIds = new Set(
    defaultApprovedSourceIds(approvedSources, maxSources),
  );
  const rawSourceIds = approvedSources
    .filter(
      (source) => pickedSources[source.id] ?? defaultSelectedIds.has(source.id),
    )
    .map((source) => source.id);
  const sourceIds =
    rawSourceIds.length > maxSources
      ? rawSourceIds.slice(-maxSources)
      : rawSourceIds;
  const atSourceLimit = sourceIds.length >= maxSources;
  const [text, setText] = useState(
    () =>
      keptInitial?.draftText ??
      (keptInitial && keptInitial.turns.length > 0
        ? ""
        : DEFAULT_AI_REQUIREMENT),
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

  const defaultText = turns.length > 0 ? "" : DEFAULT_AI_REQUIREMENT;
  const draftText = text !== defaultText ? text : undefined;
  const hasPickedOverrides = Object.keys(pickedSources).length > 0;

  useEffect(() => {
    keepAssistantConversation(
      session,
      authority,
      companyId,
      positionId,
      turns.length === 0 &&
        conversationJdId === null &&
        draftText === undefined &&
        !hasPickedOverrides
        ? null
        : {
            conversationJdId,
            turns,
            ...(draftText !== undefined ? { draftText } : {}),
            ...(hasPickedOverrides ? { pickedSources } : {}),
          },
    );
  }, [
    session,
    authority,
    companyId,
    positionId,
    conversationJdId,
    turns,
    draftText,
    hasPickedOverrides,
    pickedSources,
  ]);

  const last = turns.at(-1);
  const waiting = isWaitingTurn(last);
  // The conversation continues from the last draft that finished.
  const previous = [...turns]
    .reverse()
    .find((turn) => turn.state?.state === "completed")?.draftId;
  const params = { company_id: companyId, position_id: positionId };

  useEffect(() => {
    const draftId = last?.draftId;
    const preserveEmptySources = last?.sourcesExcluded === true;
    if (!waiting || !draftId || locked) return;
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
                {
                  auto: true,
                  ...(preserveEmptySources
                    ? { preserveEmptySources: true }
                    : {}),
                },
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
  }, [
    waiting,
    last?.draftId,
    last?.sourcesExcluded,
    locked,
    session,
    companyId,
    positionId,
  ]);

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
    if (sendingRef.current || locked || !requirement || !jdId) return;
    const sourcesExcluded =
      approvedSources.length > 0 && sourceIds.length === 0;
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
            ...(sourcesExcluded ? { sourcesExcluded: true } : {}),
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
    const preserveEmptySources = turns[index]?.sourcesExcluded === true;
    if (
      !onApply(structuredClone(result.definition), result, {
        auto: false,
        ...(preserveEmptySources ? { preserveEmptySources: true } : {}),
      })
    ) {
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
                  disabled={locked}
                  className="m-0 grid min-w-0 gap-2 border-0 p-0"
                >
                  <legend className="mb-1 text-xs font-semibold text-foreground">
                    Nguồn gắn cho các tiêu chí của bản nháp
                  </legend>
                  {approvedSources.length > maxSources && (
                    <p className="m-0 text-xs text-muted-foreground">
                      Chọn tối đa {String(maxSources)} nguồn (mặc định lấy{" "}
                      {String(maxSources)} bản đã duyệt mới nhất).
                    </p>
                  )}
                  <div className="flex flex-wrap gap-3">
                    {approvedSources.map((source) => {
                      const boxId = `${idPrefix}-src-${source.id}`;
                      const checked = sourceIds.includes(source.id);
                      return (
                        <div
                          key={source.id}
                          className="flex items-center gap-2.5"
                        >
                          <Checkbox
                            id={boxId}
                            disabled={locked || (!checked && atSourceLimit)}
                            checked={checked}
                            onCheckedChange={(nextState) => {
                              const nextChecked = nextState === true;
                              if (nextChecked && atSourceLimit) return;
                              setPickedSources((old) => {
                                if (
                                  nextChecked ===
                                  defaultSelectedIds.has(source.id)
                                ) {
                                  return Object.fromEntries(
                                    Object.entries(old).filter(
                                      ([id]) => id !== source.id,
                                    ),
                                  );
                                }
                                return { ...old, [source.id]: nextChecked };
                              });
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
                <AssistantTurnItem
                  key={index}
                  turn={turn}
                  disabled={locked}
                  itemRef={(item) => {
                    turnItems.current[index] = item;
                  }}
                  onApply={(result) => {
                    applyTurn(index, result);
                  }}
                />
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
              disabled={locked || waiting || sending}
              onChange={(event) => {
                setText(event.target.value);
              }}
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              disabled={
                locked || waiting || sending || !text.trim() || jdId === ""
              }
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
                setPickedSources({});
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
