import { useEffect, useId, useRef, useState, type RefObject } from "react";
import type { MemorySessionState } from "@cv/api-client/session";
import type {
  Bounds,
  Definition,
  JD,
  JobSource,
  Position,
  Quality,
  Rubric,
  RubricDraftResult,
} from "@cv/api-client/position";
import { UiStateNotice } from "@cv/ui";
import { Button } from "@cv/ui/components/ui/button";
import { FoldButton } from "../fold-button";
import { canUseJdAsSource, resolvedJdSourceDraft } from "./jd-source";
import type { QuickPositionSourceFailure } from "./quick-create-types";
import { RubricAssistant } from "./rubric-assistant";
import { RubricHistoryDetails } from "./rubric-history";
import { RubricEditorBlock } from "./rubric-panel";
import type { Cutoffs } from "./rubric-policy";
import type { ReusedRubric } from "./rubric-reuse";
import { REUSED_NOTICE_ID, RubricReuse } from "./rubric-reuse-dialog";
import { RubricSourceFromJd } from "./rubric-source-from-jd";
import type { SourceDraft } from "./workspace-store";

function isEditableControl(node: Element | null): boolean {
  if (!node) return false;
  const candidate: Partial<Element> & {
    type?: unknown;
    isContentEditable?: unknown;
  } = node;
  const tag =
    typeof candidate.tagName === "string"
      ? candidate.tagName.toLowerCase()
      : typeof candidate.type === "string"
        ? candidate.type.toLowerCase()
        : "";
  if (tag === "input" || tag === "textarea" || tag === "select") {
    return true;
  }
  if (candidate.isContentEditable === true) return true;
  return (
    typeof candidate.getAttribute === "function" &&
    candidate.getAttribute("contenteditable") === "true"
  );
}

export function RubricTab({
  session,
  companyId,
  position,
  canWrite,
  archived,
  currentJdId,
  jds,
  sources,
  sourceRetry = null,
  rubrics,
  bounds,
  detailLoaded = true,
  disabled,
  conflict,
  rubricEditor,
  rubricFormSerial,
  rubricDirty = false,
  aiDraft,
  reused = null,
  definition,
  cutoffs,
  copiedFromJd,
  report,
  reviewed,
  lastResult = null,
  checksHeadingRef,
  onStartBlank,
  onApplyAiDraft,
  onReuseRubric,
  onDefinitionChange,
  onCutoffsChange,
  onToggleReviewed,
  onSaveRubric,
  onUseRubric,
  jdSourceDraft,
  onJdSourceDraftChange,
  onSubmitJdSource,
}: {
  session: MemorySessionState;
  companyId: string;
  position: Position;
  canWrite: boolean;
  archived: boolean;
  currentJdId: string | null;
  jds: JD[];
  sources: JobSource[];
  sourceRetry?: QuickPositionSourceFailure | null | undefined;
  rubrics: Rubric[];
  bounds: Bounds | null;
  detailLoaded?: boolean | undefined;
  disabled: boolean;
  conflict: boolean;
  rubricEditor: boolean;
  rubricFormSerial: number;
  rubricDirty?: boolean | undefined;
  aiDraft: Definition | null;
  reused?: ReusedRubric | null | undefined;
  definition: Definition;
  cutoffs: Cutoffs | null;
  copiedFromJd: string | null;
  report: Quality | null;
  reviewed: string[];
  lastResult?: string | null | undefined;
  checksHeadingRef?: RefObject<HTMLHeadingElement | null> | undefined;
  onStartBlank: () => void;
  onApplyAiDraft: (
    definition: Definition,
    result: RubricDraftResult,
    options?: { preserveEmptySources?: boolean | undefined },
  ) => boolean;
  onReuseRubric: (rubric: Rubric, from: ReusedRubric) => unknown;
  onDefinitionChange: (next: Definition) => void;
  onCutoffsChange: (next: Cutoffs | null) => void;
  onToggleReviewed: (ids: readonly string[], checked: boolean) => void;
  onSaveRubric: (status: "draft" | "approved") => void;
  onUseRubric: (rubric: Rubric) => void;
  jdSourceDraft: Partial<SourceDraft> | null;
  onJdSourceDraftChange: (jd: JD, next: SourceDraft) => void;
  onSubmitJdSource?: ((draft: SourceDraft) => Promise<void>) | undefined;
}) {
  const idPrefix = useId();
  const assistantPanelId = `${idPrefix}-assistant`;
  const [assistantUnavailable, setAssistantUnavailable] = useState(false);
  const [assistantOpen, setAssistantOpen] = useState(() => !rubricEditor);
  const editorHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const pendingAutoApplyRef = useRef(false);
  const lastOpenedSerial = useRef<number | null>(
    rubricEditor ? rubricFormSerial : null,
  );

  useEffect(() => {
    if (!rubricEditor) {
      lastOpenedSerial.current = null;
      pendingAutoApplyRef.current = false;
      setAssistantOpen(true);
      return;
    }
    if (lastOpenedSerial.current === rubricFormSerial) return;
    lastOpenedSerial.current = rubricFormSerial;
    const wasAutoApply = pendingAutoApplyRef.current;
    pendingAutoApplyRef.current = false;
    if (reused !== null) {
      setAssistantOpen(false);
      if (typeof document !== "undefined") {
        document.getElementById(REUSED_NOTICE_ID)?.focus();
      }
      return;
    }
    const keepTypingFocus =
      wasAutoApply &&
      typeof document !== "undefined" &&
      isEditableControl(document.activeElement);
    if (keepTypingFocus) {
      return;
    }
    setAssistantOpen(false);
    editorHeadingRef.current?.focus();
  }, [rubricEditor, rubricFormSerial, reused]);

  const canAuthor = canWrite && !archived;
  const currentJd = currentJdId
    ? (jds.find((jd) => jd.id === currentJdId) ?? null)
    : null;
  const jdSourceAvailable =
    canAuthor &&
    onSubmitJdSource !== undefined &&
    canUseJdAsSource({
      currentJd,
      sources,
      hasSourceRetry: sourceRetry !== null,
    });
  const latestRubric = rubrics.at(-1);
  const draftRubric =
    canAuthor && !rubricEditor && latestRubric?.status === "draft"
      ? latestRubric
      : null;

  const manualBlock = canAuthor ? (
    <div key="manual" className="grid gap-2">
      {assistantUnavailable && (
        <UiStateNotice
          kind="info"
          live={false}
          className="my-0"
          title="Trợ lý AI chưa sẵn sàng. Bạn vẫn soạn bộ tiêu chí được."
        />
      )}
      <div className="flex flex-wrap items-start gap-2">
        {!rubricEditor && (
          <Button
            type="button"
            variant={
              assistantUnavailable && !draftRubric ? "default" : "outline"
            }
            data-next-step-target=""
            disabled={disabled}
            onClick={onStartBlank}
          >
            Tự soạn, không dùng AI
          </Button>
        )}
        <RubricReuse
          key={position.id}
          session={session}
          companyId={companyId}
          position={position}
          rubricDirty={rubricDirty}
          disabled={disabled}
          onReuse={onReuseRubric}
        />
      </div>
    </div>
  ) : null;

  const assistantBlock = canAuthor ? (
    <div key="assistant" className="grid min-w-0 gap-2">
      {rubricEditor && (
        <div className="rounded-[var(--radius,0.5rem)] border border-border bg-card">
          <FoldButton
            open={assistantOpen}
            onToggle={() => {
              setAssistantOpen((was) => !was);
            }}
            controls={assistantPanelId}
            data-fold="rubric-assistant"
            className="w-full px-3.5 py-2"
          >
            <span>{assistantOpen ? "Thu gọn trợ lý" : "Mở lại trợ lý"}</span>
          </FoldButton>
        </div>
      )}
      <div id={assistantPanelId} hidden={rubricEditor && !assistantOpen}>
        <RubricAssistant
          session={session}
          companyId={companyId}
          positionId={position.id}
          jds={jds}
          sources={sources}
          bounds={bounds}
          defaultJdId={currentJdId ?? jds.at(-1)?.id ?? ""}
          detailLoaded={detailLoaded}
          disabled={disabled}
          onApply={(nextDefinition, nextResult, options) => {
            const accepted = onApplyAiDraft(
              nextDefinition,
              nextResult,
              options?.preserveEmptySources
                ? { preserveEmptySources: true }
                : undefined,
            );
            if (accepted && options?.auto) {
              pendingAutoApplyRef.current = true;
            }
            return accepted;
          }}
          onAvailabilityChange={(available) => {
            setAssistantUnavailable(!available);
          }}
        />
      </div>
    </div>
  ) : null;

  return (
    <div className="grid min-w-0 gap-4">
      {draftRubric && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-card,0.75rem)] border border-border bg-card px-4 py-3">
          <p className="m-0 text-sm text-foreground">
            Có bộ tiêu chí bản {String(draftRubric.version)} đang là bản nháp.
          </p>
          <Button
            type="button"
            variant="default"
            size="sm"
            data-next-step-target=""
            disabled={disabled}
            onClick={() => {
              onUseRubric(draftRubric);
            }}
          >
            Tiếp tục bản nháp {String(draftRubric.version)}
          </Button>
        </div>
      )}

      {canAuthor && (
        <div className="grid min-w-0 gap-4">
          {assistantUnavailable
            ? [manualBlock, assistantBlock]
            : [assistantBlock, manualBlock]}
        </div>
      )}

      {rubricEditor && bounds && (
        <RubricEditorBlock
          key={rubricFormSerial}
          aiDraft={aiDraft}
          reused={reused}
          definition={definition}
          cutoffs={cutoffs}
          copiedFromJd={copiedFromJd}
          jds={jds}
          sources={sources}
          canUseJdSource={jdSourceAvailable}
          currentJdId={currentJdId}
          bounds={bounds}
          disabled={disabled}
          conflict={conflict}
          report={report}
          reviewed={reviewed}
          lastResult={lastResult}
          editorHeadingRef={editorHeadingRef}
          checksHeadingRef={checksHeadingRef}
          onDefinitionChange={onDefinitionChange}
          onCutoffsChange={onCutoffsChange}
          onToggleReviewed={onToggleReviewed}
          onSave={onSaveRubric}
        />
      )}

      <RubricHistoryDetails
        rubrics={rubrics}
        jds={jds}
        sources={sources}
        disabled={disabled}
        onUseRubric={onUseRubric}
      />

      {jdSourceAvailable && currentJd !== null && (
        <RubricSourceFromJd
          bounds={bounds}
          disabled={disabled}
          draft={resolvedJdSourceDraft(currentJd, jdSourceDraft)}
          onDraftChange={(next) => {
            onJdSourceDraftChange(currentJd, next);
          }}
          onSubmit={onSubmitJdSource}
        />
      )}
    </div>
  );
}
