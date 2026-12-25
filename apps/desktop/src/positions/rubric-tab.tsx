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
import { RubricSourceFromJd } from "./rubric-source-from-jd";
import type { SourceDraft } from "./workspace-store";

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
  copiedFromJd,
  report,
  reviewed,
  lastResult = null,
  checksHeadingRef,
  onStartBlank,
  onApplyAiDraft,
  onDefinitionChange,
  onToggleReviewed,
  onSaveRubric,
  onUseRubric,
  onMoreRubrics,
  onSubmitJdSource,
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
  copiedFromJd: string | null;
  report: Quality | null;
  reviewed: string[];
  lastResult?: string | null | undefined;
  checksHeadingRef?: RefObject<HTMLHeadingElement | null> | undefined;
  onStartBlank: () => void;
  onApplyAiDraft: (definition: Definition, result: RubricDraftResult) => void;
  onDefinitionChange: (next: Definition) => void;
  onToggleReviewed: (ids: readonly string[], checked: boolean) => void;
  onSaveRubric: (status: "draft" | "approved") => void;
  onUseRubric: (rubric: Rubric) => void;
  onMoreRubrics: () => void;
  onSubmitJdSource?: ((draft: SourceDraft) => Promise<void>) | undefined;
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
  const hasApprovedSource = sources.some(
    (source) => source.status === "approved",
  );
  const currentApprovedJd = currentJdId
    ? jds.find((jd) => jd.id === currentJdId && jd.status === "approved")
    : undefined;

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
            variant={assistantUnavailable ? "default" : "outline"}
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
          onUnavailable={() => {
            setAssistantUnavailable(true);
          }}
        />
      </div>
    </div>
  ) : null;

  return (
    <div className="grid min-w-0 gap-4">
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

      {canAuthor &&
        !hasApprovedSource &&
        currentApprovedJd !== undefined &&
        onSubmitJdSource !== undefined && (
          <RubricSourceFromJd
            key={currentApprovedJd.id}
            jd={currentApprovedJd}
            bounds={bounds}
            disabled={disabled}
            onSubmit={onSubmitJdSource}
          />
        )}
    </div>
  );
}
