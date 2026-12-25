import { useEffect, useId, useRef, useState, type RefObject } from "react";
import type { MemorySessionState } from "@cv/api-client/session";
import type {
  Bounds,
  Definition,
  JD,
  JobSource,
  Quality,
  Rubric,
  RubricDraftResult,
} from "@cv/api-client/position";
import { UiStateNotice } from "@cv/ui";
import { Button } from "@cv/ui/components/ui/button";
import { FoldButton } from "../fold-button";
import { RubricAssistant } from "./rubric-assistant";
import { RubricEditorBlock, RubricHistoryDetails } from "./rubric-panel";
import type { Cutoffs } from "./rubric-policy";

export function RubricTab({
  session,
  companyId,
  positionId,
  canWrite,
  archived,
  currentJdId,
  jds,
  sources,
  rubrics,
  rubricAfter,
  bounds,
  disabled,
  conflict,
  rubricEditor,
  rubricFormSerial,
  aiDraft,
  definition,
  cutoffs,
  copiedFromJd,
  report,
  reviewed,
  lastResult = null,
  checksHeadingRef,
  onStartBlank,
  onApplyAiDraft,
  onDefinitionChange,
  onCutoffsChange,
  onToggleReviewed,
  onSaveRubric,
  onUseRubric,
  onMoreRubrics,
}: {
  session: MemorySessionState;
  companyId: string;
  positionId: string;
  canWrite: boolean;
  archived: boolean;
  currentJdId: string | null;
  jds: JD[];
  sources: JobSource[];
  rubrics: Rubric[];
  rubricAfter: number | null;
  bounds: Bounds | null;
  disabled: boolean;
  conflict: boolean;
  rubricEditor: boolean;
  rubricFormSerial: number;
  aiDraft: Definition | null;
  definition: Definition;
  cutoffs: Cutoffs | null;
  copiedFromJd: string | null;
  report: Quality | null;
  reviewed: string[];
  lastResult?: string | null | undefined;
  checksHeadingRef?: RefObject<HTMLHeadingElement | null> | undefined;
  onStartBlank: () => void;
  onApplyAiDraft: (definition: Definition, result: RubricDraftResult) => void;
  onDefinitionChange: (next: Definition) => void;
  onCutoffsChange: (next: Cutoffs | null) => void;
  onToggleReviewed: (ids: readonly string[], checked: boolean) => void;
  onSaveRubric: (status: "draft" | "approved") => void;
  onUseRubric: (rubric: Rubric) => void;
  onMoreRubrics: () => void;
}) {
  const idPrefix = useId();
  const assistantPanelId = `${idPrefix}-assistant`;
  const [assistantUnavailable, setAssistantUnavailable] = useState(false);
  const [assistantOpen, setAssistantOpen] = useState(() => !rubricEditor);
  const editorHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const lastOpenedSerial = useRef<number | null>(
    rubricEditor ? rubricFormSerial : null,
  );

  useEffect(() => {
    if (!rubricEditor) {
      lastOpenedSerial.current = null;
      setAssistantOpen(true);
      return;
    }
    if (lastOpenedSerial.current === rubricFormSerial) return;
    lastOpenedSerial.current = rubricFormSerial;
    setAssistantOpen(false);
    editorHeadingRef.current?.focus();
  }, [rubricEditor, rubricFormSerial]);

  const canAuthor = canWrite && !archived;
  const latestRubric = rubrics.at(-1);
  const draftRubric =
    canAuthor &&
    !rubricEditor &&
    rubricAfter === null &&
    latestRubric?.status === "draft"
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
      {!rubricEditor && (
        <div>
          <Button
            type="button"
            variant={
              assistantUnavailable && !draftRubric ? "default" : "outline"
            }
            data-next-step-target=""
            disabled={disabled || rubricAfter !== null}
            onClick={onStartBlank}
          >
            Tự soạn, không dùng AI
          </Button>
        </div>
      )}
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
          positionId={positionId}
          jds={jds}
          sources={sources}
          defaultJdId={currentJdId ?? jds.at(-1)?.id ?? ""}
          disabled={disabled || rubricAfter !== null}
          onApply={onApplyAiDraft}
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
          definition={definition}
          cutoffs={cutoffs}
          copiedFromJd={copiedFromJd}
          jds={jds}
          sources={sources}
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
        rubricAfter={rubricAfter}
        jds={jds}
        sources={sources}
        disabled={disabled}
        onUseRubric={onUseRubric}
        onMore={onMoreRubrics}
      />
    </div>
  );
}
