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
import {
  blankDefinition,
  blankSource,
  equalContent,
  type DraftSnapshot,
  type SourceDraft,
} from "./workspace-store";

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
    initial?.definition ?? blankDefinition,
  );
  const [definitionBase, setDefinitionBase] = useState<string | null>(
    initial?.definitionBase ?? null,
  );
  const [report, setReport] = useState<Quality | null>(initial?.report ?? null);
  const [reviewed, setReviewed] = useState<string[]>(initial?.reviewed ?? []);
  const [rubricEditor, setRubricEditor] = useState(
    initial?.rubricEditor ?? false,
  );
  const [aiDraft, setAiDraft] = useState<Definition | null>(null);

  const jdEntered = !!(jdContent || jdSource || referenceDate);
  const jdSaved = jds.some(
    (jd) =>
      jd.content === jdContent &&
      jd.source === jdSource &&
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
  const rubricDirty = rubricEditor && (!rubricSaved || reviewed.length > 0);
  const dirty =
    (!!title && title !== position?.title) ||
    (jdEntered && !jdSaved) ||
    (sourceEntered && !sourceSaved) ||
    rubricDirty;

  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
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
      report,
      reviewed,
      rubricEditor,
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
    report,
    reviewed,
    rubricEditor,
    conflict,
  ]);

  const resetDrafts = useCallback(() => {
    setTitle("");
    setRubricEditor(false);
    setAiDraft(null);
    setDefinition(blankDefinition());
    setDefinitionBase(null);
    setReport(null);
    setReviewed([]);
    setSourceDraft(blankSource);
    setSourceBase(null);
    setJdContent("");
    setJdSource("");
    setReferenceDate("");
    setConflict(false);
    setRestoreConflict(false);
  }, []);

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

  const startBlankRubric = useCallback(() => {
    setDefinition(blankDefinition());
    setAiDraft(null);
    setDefinitionBase(rubrics.at(-1)?.id ?? null);
    setReport(null);
    setReviewed([]);
    setRubricEditor(true);
  }, [rubrics]);

  const useRubric = useCallback(
    (rubric: Rubric) => {
      setDefinition(structuredClone(rubric.definition));
      setAiDraft(null);
      setDefinitionBase(rubrics.at(-1)?.id ?? null);
      setReport(rubric.quality);
      setReviewed([]);
      setRubricEditor(true);
    },
    [rubrics],
  );

  const applyAiDraft = useCallback(
    (next: Definition, result: RubricDraftResult) => {
      setAiDraft(next);
      setDefinition(structuredClone(next));
      setDefinitionBase(rubrics.at(-1)?.id ?? null);
      setReport(result.quality);
      setReviewed([]);
      setRubricEditor(true);
    },
    [rubrics],
  );

  const updateDefinition = useCallback((next: Definition) => {
    setDefinition(next);
    setReviewed([]);
  }, []);

  const toggleReviewed = useCallback((issueId: string, checked: boolean) => {
    setReviewed((old) =>
      checked ? [...old, issueId] : old.filter((id) => id !== issueId),
    );
  }, []);

  const applyClonedRubric = useCallback(
    (next: Definition) => {
      setAiDraft(null);
      setDefinition(structuredClone(next));
      setDefinitionBase(rubrics.at(-1)?.id ?? null);
      setReport(null);
      setReviewed([]);
      setRubricEditor(true);
    },
    [rubrics],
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
    report,
    setReport,
    reviewed,
    setReviewed,
    rubricEditor,
    aiDraft,
    setAiDraft,
    rubricDirty,
    dirty,
    dirtyRef,
    aiDraftRef,
    resetDrafts,
    useJd,
    useSource,
    startBlankRubric,
    useRubric,
    applyAiDraft,
    applyClonedRubric,
    updateDefinition,
    toggleReviewed,
  };
}
