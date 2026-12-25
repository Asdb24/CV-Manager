import { useCallback, useEffect, useRef, useState } from "react";
import type { MemorySessionState } from "@cv/api-client/session";
import type {
  Definition,
  JD,
  JobSource,
  Position,
  Quality,
  Rubric,
  RubricDraftResult,
} from "@cv/api-client/position";
import { decimalInput } from "./exact-decimal";
import { jdSourceOrDefault } from "./jd-source";
import {
  DEFAULT_ENGINE,
  authoredPolicy,
  initialCutoffs,
  policyCutoffs,
  type Cutoffs,
} from "./rubric-policy";
import { reusedDefinition, type ReusedRubric } from "./rubric-reuse";
import {
  blankDefinition,
  blankSource,
  defaultRubricTitle,
  equalContent,
  type DraftSnapshot,
  type SourceDraft,
} from "./workspace-store";

const REPLACE_RUBRIC_CONFIRM =
  "Biểu mẫu bộ tiêu chí đang có nội dung chưa lưu. Thay bằng bộ tiêu chí khác và bỏ phần đang soạn?";

function prepareCopiedDefinition(
  source: Definition,
  currentJdId: string | null,
): { next: Definition; copiedFrom: string | null } {
  const copy = structuredClone(source);
  const jdId = currentJdId ?? "";
  const copiedFrom =
    jdId !== "" && copy.jd_id !== "" && copy.jd_id !== jdId ? copy.jd_id : null;
  return {
    next: {
      ...copy,
      jd_id: jdId || copy.jd_id,
      policy: authoredPolicy(copy.policy),
      declared_engine: copy.declared_engine ?? { ...DEFAULT_ENGINE },
    },
    copiedFrom,
  };
}

function keepPresentWarnings(
  reviewed: readonly string[],
  report: Quality | null,
): string[] {
  if (!report) return [];
  const valid = new Set(
    report.issues
      .filter((issue) => issue.severity === "warning")
      .map((issue) => issue.id),
  );
  return reviewed.filter((id) => valid.has(id));
}

export function attachSourceToDefinition(
  definition: Definition,
  sourceIds: string | readonly string[],
): Definition {
  const ids = typeof sourceIds === "string" ? [sourceIds] : [...sourceIds];
  if (ids.length === 0) return definition;
  const sourced = (criterion: Definition["criteria"][number]) =>
    criterion.source_ids.length > 0;
  if (definition.criteria.every(sourced)) return definition;
  return {
    ...definition,
    criteria: definition.criteria.map((criterion) =>
      sourced(criterion) ? criterion : { ...criterion, source_ids: [...ids] },
    ),
  };
}

export function usePositionDraft({
  session,
  authority,
  scopeKey,
  store,
  initial,
  selected,
  position,
  jds,
  sources,
  rubrics,
}: {
  session: MemorySessionState;
  authority: string | null;
  scopeKey: string;
  store: Map<string, DraftSnapshot>;
  initial: DraftSnapshot | undefined;
  selected: string | null;
  position: Position | null;
  jds: JD[];
  sources: JobSource[];
  rubrics: Rubric[];
}) {
  const [conflict, setConflict] = useState(initial?.conflict ?? false);
  const [restoreConflict, setRestoreConflict] = useState(false);
  const [title, setTitle] = useState(initial?.title ?? "");
  const [jdContent, setJdContent] = useState(initial?.jdContent ?? "");
  const [jdSource, setJdSource] = useState(initial?.jdSource ?? "");
  const [referenceDate, setReferenceDate] = useState(
    initial?.referenceDate ?? "",
  );
  const [sourceDraft, setSourceDraft] = useState<SourceDraft>(
    initial?.sourceDraft ?? blankSource,
  );
  const [sourceBase, setSourceBase] = useState<string | null>(
    initial?.sourceBase ?? null,
  );
  const [definition, setDefinition] = useState<Definition>(
    () => initial?.definition ?? blankDefinition(),
  );
  const [definitionBase, setDefinitionBase] = useState<string | null>(
    initial?.definitionBase ?? null,
  );
  const [definitionStart, setDefinitionStart] = useState<Definition | null>(
    initial?.definitionStart ?? null,
  );
  const [cutoffs, setCutoffs] = useState<Cutoffs | null>(
    initial?.cutoffs ?? null,
  );
  const [copiedFromJd, setCopiedFromJd] = useState<string | null>(
    initial?.copiedFromJd ?? null,
  );
  const [rubricFormSerial, setRubricFormSerial] = useState(
    initial?.rubricFormSerial ?? 0,
  );
  const [report, setReportState] = useState<Quality | null>(
    initial?.report ?? null,
  );
  const [reviewed, setReviewed] = useState<string[]>(() =>
    keepPresentWarnings(initial?.reviewed ?? [], initial?.report ?? null),
  );
  const setReport = useCallback((next: Quality | null) => {
    setReportState(next);
    setReviewed((old) => {
      const kept = keepPresentWarnings(old, next);
      return kept.length === old.length ? old : kept;
    });
  }, []);
  const [rubricEditor, setRubricEditor] = useState(
    initial?.rubricEditor ?? false,
  );
  const [aiDraft, setAiDraft] = useState<Definition | null>(
    initial?.aiDraft ?? null,
  );
  const [reused, setReused] = useState<ReusedRubric | null>(
    initial?.reused ?? null,
  );

  const jdEntered = !!(jdContent || jdSource || referenceDate);
  const jdSaved = jds.some(
    (jd) =>
      jd.content === jdContent &&
      ((jd.source ?? "") === jdSource ||
        jd.source === jdSourceOrDefault(jdSource)) &&
      (jd.reference_date ?? "") === referenceDate,
  );
  const sourceEntered = Object.values(sourceDraft).some(
    (value) => value !== "",
  );
  const sourceSaved =
    sourceBase !== null &&
    sources.some(
      (source) =>
        source.id === sourceBase &&
        source.title === sourceDraft.title &&
        source.content === sourceDraft.content &&
        source.provenance === sourceDraft.provenance &&
        source.license === sourceDraft.license,
    );
  const rubricSaved = rubrics.some(
    (rubric) =>
      rubric.id === definitionBase &&
      equalContent(rubric.definition, definition),
  );
  const rubricAtStart =
    definitionStart !== null && equalContent(definition, definitionStart);
  const parsedCutoffs = definition.policy
    ? policyCutoffs(definition.policy)
    : null;
  const cutoffsDirty =
    cutoffs !== null &&
    (parsedCutoffs === null ||
      decimalInput(cutoffs.review) !== parsedCutoffs.review ||
      decimalInput(cutoffs.hire) !== parsedCutoffs.hire);
  const rubricDirty =
    rubricEditor &&
    ((!rubricSaved && !rubricAtStart) || reviewed.length > 0 || cutoffsDirty);
  const jdDirty = jdEntered && !jdSaved;
  const dirty =
    (!!title && title !== position?.title) ||
    jdDirty ||
    (sourceEntered && !sourceSaved) ||
    rubricDirty;

  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const rubricDirtyRef = useRef(rubricDirty);
  rubricDirtyRef.current = rubricDirty;
  const aiDraftRef = useRef(aiDraft);
  aiDraftRef.current = aiDraft;

  useEffect(() => {
    store.set(scopeKey, {
      authority,
      ticket: session.ticket(),
      selected,
      position,
      dirty,
      title,
      jdContent,
      jdSource,
      referenceDate,
      sourceDraft,
      sourceBase,
      definition,
      definitionBase,
      definitionStart,
      cutoffs,
      copiedFromJd,
      rubricFormSerial,
      report,
      reviewed,
      rubricEditor,
      aiDraft,
      reused,
      conflict,
    });
  }, [
    store,
    scopeKey,
    authority,
    session,
    selected,
    position,
    dirty,
    title,
    jdContent,
    jdSource,
    referenceDate,
    sourceDraft,
    sourceBase,
    definition,
    definitionBase,
    definitionStart,
    cutoffs,
    copiedFromJd,
    rubricFormSerial,
    report,
    reviewed,
    rubricEditor,
    aiDraft,
    reused,
    conflict,
  ]);

  const clearRubricDraft = useCallback(() => {
    setRubricEditor(false);
    setAiDraft(null);
    setReused(null);
    setDefinition(blankDefinition());
    setDefinitionBase(null);
    setDefinitionStart(null);
    setCutoffs(null);
    setCopiedFromJd(null);
    setReportState(null);
    setReviewed([]);
  }, []);

  const syncSavedRubric = useCallback(
    (rubric: Rubric) => {
      setAiDraft(null);
      setDefinition(structuredClone(rubric.definition));
      setDefinitionBase(rubric.id);
      setDefinitionStart(structuredClone(rubric.definition));
      setCutoffs(initialCutoffs(rubric.definition.policy));
      setReport(rubric.quality);
      setReviewed([]);
    },
    [setReport],
  );

  const clearJdDraft = useCallback(() => {
    setJdContent("");
    setJdSource("");
    setReferenceDate("");
  }, []);

  const resetDrafts = useCallback(() => {
    setTitle("");
    clearRubricDraft();
    setSourceDraft(blankSource);
    setSourceBase(null);
    clearJdDraft();
    setConflict(false);
    setRestoreConflict(false);
  }, [clearJdDraft, clearRubricDraft]);

  const useJd = useCallback((jd: JD) => {
    setJdContent(jd.content);
    setJdSource(jd.source ?? "");
    setReferenceDate(jd.reference_date ?? "");
  }, []);

  const useSource = useCallback((source: JobSource) => {
    setSourceBase(source.id);
    setSourceDraft({
      title: source.title,
      content: source.content,
      provenance: source.provenance,
      license: source.license,
    });
  }, []);

  const attachSource = useCallback((sourceId: string) => {
    setDefinition((current) => attachSourceToDefinition(current, sourceId));
  }, []);

  const replaceRubric = useCallback(
    ({
      next,
      start,
      copiedFrom,
      nextAiDraft,
      nextReused,
      nextReport,
    }: {
      next: Definition;
      start: Definition | null;
      copiedFrom: string | null;
      nextAiDraft: Definition | null;
      nextReused: ReusedRubric | null;
      nextReport: Quality | null;
    }): boolean => {
      if (
        rubricDirtyRef.current &&
        typeof window !== "undefined" &&
        typeof window.confirm === "function" &&
        !window.confirm(REPLACE_RUBRIC_CONFIRM)
      ) {
        return false;
      }
      setDefinition(next);
      setDefinitionStart(start);
      setCutoffs(initialCutoffs(next.policy));
      setCopiedFromJd(copiedFrom);
      setAiDraft(nextAiDraft);
      setReused(nextReused);
      setDefinitionBase(rubrics.at(-1)?.id ?? null);
      setReportState(nextReport);
      setReviewed([]);
      setRubricFormSerial((value) => value + 1);
      setRubricEditor(true);
      return true;
    },
    [rubrics],
  );

  const startBlankRubric = useCallback(() => {
    const next = blankDefinition(
      position?.current_jd_id ?? "",
      defaultRubricTitle(position?.title ?? ""),
    );
    return replaceRubric({
      next,
      start: structuredClone(next),
      copiedFrom: null,
      nextAiDraft: null,
      nextReused: null,
      nextReport: null,
    });
  }, [position?.current_jd_id, position?.title, replaceRubric]);

  const useRubric = useCallback(
    (rubric: Rubric) => {
      const { next, copiedFrom } = prepareCopiedDefinition(
        rubric.definition,
        position?.current_jd_id ?? null,
      );
      return replaceRubric({
        next,
        start: structuredClone(next),
        copiedFrom,
        nextAiDraft: null,
        nextReused: null,
        nextReport:
          rubric.definition.policy === null ||
          rubric.definition.policy.precedence == null ||
          rubric.definition.declared_engine === null
            ? null
            : rubric.quality,
      });
    },
    [position?.current_jd_id, replaceRubric],
  );

  const applyAiDraft = useCallback(
    (nextDraft: Definition, result: RubricDraftResult) => {
      const { next, copiedFrom } = prepareCopiedDefinition(
        nextDraft,
        position?.current_jd_id ?? null,
      );
      const approvedSourceIds = sources
        .filter((source) => source.status === "approved")
        .map((source) => source.id);
      const withSources = attachSourceToDefinition(next, approvedSourceIds);
      return replaceRubric({
        next: withSources,
        start: null,
        copiedFrom,
        nextAiDraft: structuredClone(withSources),
        nextReused: null,
        nextReport: result.quality,
      });
    },
    [position?.current_jd_id, sources, replaceRubric],
  );

  const reuseRubric = useCallback(
    (rubric: Rubric, from: ReusedRubric) => {
      if (!position?.current_jd_id) return false;
      const next = reusedDefinition(rubric.definition, {
        positionTitle: position.title,
        jdId: position.current_jd_id,
        sources,
        rubrics,
        otherCompany: from.companyName !== null,
      });
      return replaceRubric({
        next,
        start: null,
        copiedFrom: null,
        nextAiDraft: null,
        nextReused: from,
        nextReport: null,
      });
    },
    [position?.current_jd_id, position?.title, sources, rubrics, replaceRubric],
  );

  return {
    conflict,
    setConflict,
    restoreConflict,
    setRestoreConflict,
    title,
    setTitle,
    jdContent,
    setJdContent,
    jdSource,
    setJdSource,
    referenceDate,
    setReferenceDate,
    sourceDraft,
    setSourceDraft,
    sourceBase,
    setSourceBase,
    definition,
    setDefinition,
    definitionBase,
    setDefinitionBase,
    cutoffs,
    setCutoffs,
    copiedFromJd,
    rubricFormSerial,
    report,
    setReport,
    reviewed,
    setReviewed,
    rubricEditor,
    aiDraft,
    reused,
    jdDirty,
    rubricDirty,
    dirty,
    dirtyRef,
    aiDraftRef,
    clearJdDraft,
    clearRubricDraft,
    syncSavedRubric,
    resetDrafts,
    useJd,
    useSource,
    attachSource,
    startBlankRubric,
    useRubric,
    applyAiDraft,
    reuseRubric,
  };
}
