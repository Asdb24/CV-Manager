import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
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
import { decimalInput } from "./exact-decimal";
import {
  defaultApprovedSourceIds,
  isJdSourceEditable,
  jdFieldsMatch,
  jdSourceEdits,
  resolvedJdSourceDraft,
  sourceFieldsMatch,
  type JdDraftFields,
  type JdSourceContext,
} from "./jd-source";
import { keepPresentWarnings, reportAfterEdit } from "./quality";
import { initialCutoffs, policyCutoffs, type Cutoffs } from "./rubric-policy";
import {
  prepareCopiedDefinition,
  reusedDefinition,
  type ReusedRubric,
} from "./rubric-reuse";
import {
  blankDefinition,
  blankSource,
  defaultRubricTitle,
  equalContent,
  type DraftSnapshot,
  type JdStart,
  type SourceDraft,
  type SourceStart,
} from "./workspace-store";

const REPLACE_RUBRIC_CONFIRM =
  "Biểu mẫu bộ tiêu chí đang có nội dung chưa lưu. Thay bằng bộ tiêu chí khác và bỏ phần đang soạn?";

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
  bounds = null,
  companyArchived = false,
  restoredRef,
  onPositionSynced,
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
  bounds?: Bounds | null | undefined;
  companyArchived?: boolean | undefined;
  restoredRef?: RefObject<DraftSnapshot | undefined> | undefined;
  onPositionSynced?: ((position: Position | null) => void) | undefined;
}) {
  const [conflict, setConflict] = useState(initial?.conflict ?? false);
  const [restoreConflict, setRestoreConflict] = useState(false);
  const [title, setTitle] = useState(initial?.title ?? "");
  const [jdContent, setJdContent] = useState(initial?.jdContent ?? "");
  const [jdSource, setJdSource] = useState(initial?.jdSource ?? "");
  const [referenceDate, setReferenceDate] = useState(
    initial?.referenceDate ?? "",
  );
  const [jdStart, setJdStart] = useState<JdStart | null>(
    initial?.jdStart ?? null,
  );
  const [sourceDraft, setSourceDraft] = useState<SourceDraft>(
    initial?.sourceDraft ?? blankSource,
  );
  const [sourceBase, setSourceBase] = useState<string | null>(
    initial?.sourceBase ?? null,
  );
  const [sourceStart, setSourceStart] = useState<SourceStart | null>(
    initial?.sourceStart ?? null,
  );
  const [jdSourceDraft, setJdSourceDraftState] =
    useState<Partial<SourceDraft> | null>(initial?.jdSourceDraft ?? null);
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

  const currentJd =
    position?.current_jd_id != null
      ? jds.find((jd) => jd.id === position.current_jd_id)
      : undefined;
  const jdEntered = !!(jdContent || jdSource || referenceDate);
  const jdSaved =
    currentJd !== undefined &&
    jdFieldsMatch(
      { content: jdContent, source: jdSource, referenceDate },
      currentJd,
    );
  const jdAtStart =
    jdStart !== null &&
    jdStart.jdId === position?.current_jd_id &&
    jdContent === jdStart.fields.content &&
    jdSource === jdStart.fields.source &&
    referenceDate === jdStart.fields.referenceDate;
  const sourceEntered = Object.values(sourceDraft).some(
    (value) => value !== "",
  );
  const sourceSaved =
    sourceBase !== null &&
    sources.some(
      (source) =>
        source.id === sourceBase && sourceFieldsMatch(sourceDraft, source),
    );
  const sourceAtStart =
    sourceStart !== null &&
    sourceStart.base === sourceBase &&
    sourceFieldsMatch(sourceDraft, sourceStart.draft);
  const jdSourceEditable = isJdSourceEditable(
    { position, jds, sources },
    companyArchived,
  );
  const jdSourceDirty =
    jdSourceDraft !== null &&
    jdSourceEditable &&
    (currentJd === undefined ||
      jdSourceEdits(
        currentJd,
        resolvedJdSourceDraft(currentJd, jdSourceDraft),
      ) !== null);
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
  const titleDirty = !!title && title !== position?.title;
  const jdDirty = jdEntered && !jdSaved && !jdAtStart;
  const sourceDirty = sourceEntered && !sourceSaved && !sourceAtStart;
  const rubricDirty =
    rubricEditor &&
    ((!rubricSaved && !rubricAtStart) || reviewed.length > 0 || cutoffsDirty);
  const nonJdSourceDirty = titleDirty || jdDirty || sourceDirty || rubricDirty;
  const dirty = nonJdSourceDirty || jdSourceDirty;

  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const nonJdSourceDirtyRef = useRef(nonJdSourceDirty);
  nonJdSourceDirtyRef.current = nonJdSourceDirty;
  const companyArchivedRef = useRef(companyArchived);
  companyArchivedRef.current = companyArchived;
  const jdDirtyRef = useRef(jdDirty);
  jdDirtyRef.current = jdDirty;
  const rubricDirtyRef = useRef(rubricDirty);
  rubricDirtyRef.current = rubricDirty;
  const aiDraftRef = useRef(aiDraft);
  aiDraftRef.current = aiDraft;
  const currentJdIdRef = useRef(position?.current_jd_id ?? null);
  currentJdIdRef.current = position?.current_jd_id ?? null;
  const definitionRef = useRef(definition);
  definitionRef.current = definition;
  const reportRef = useRef(report);
  reportRef.current = report;

  const initialScopeRef = useRef(scopeKey);
  const lastSnapshotRef = useRef<DraftSnapshot | undefined>(initial);
  const hydratedRef = useRef(false);
  const pendingResyncRef = useRef(false);

  const resyncIfStale = useCallback((): boolean => {
    if (hydratedRef.current || initialScopeRef.current !== scopeKey) {
      return false;
    }
    const stored = store.get(scopeKey);
    if (
      stored === undefined ||
      stored === lastSnapshotRef.current ||
      stored.authority !== authority ||
      !session.isCurrent(stored.ticket)
    ) {
      return false;
    }
    hydratedRef.current = true;
    lastSnapshotRef.current = stored;
    pendingResyncRef.current = true;
    const areas = stored.dirtyAreas;
    dirtyRef.current = stored.dirty;
    nonJdSourceDirtyRef.current =
      areas.title || areas.jd || areas.source || areas.rubric;
    jdDirtyRef.current = areas.jd;
    rubricDirtyRef.current = areas.rubric;
    aiDraftRef.current = stored.aiDraft;
    currentJdIdRef.current = stored.position?.current_jd_id ?? null;
    definitionRef.current = stored.definition;
    reportRef.current = stored.report;
    if (restoredRef) restoredRef.current = stored;
    onPositionSynced?.(stored.position);
    setConflict(stored.conflict);
    setTitle(stored.title);
    setJdContent(stored.jdContent);
    setJdSource(stored.jdSource);
    setReferenceDate(stored.referenceDate);
    setJdStart(stored.jdStart);
    setSourceDraft(stored.sourceDraft);
    setSourceBase(stored.sourceBase);
    setSourceStart(stored.sourceStart);
    setJdSourceDraftState(stored.jdSourceDraft);
    setDefinition(stored.definition);
    setDefinitionBase(stored.definitionBase);
    setDefinitionStart(stored.definitionStart);
    setCutoffs(stored.cutoffs);
    setCopiedFromJd(stored.copiedFromJd);
    setRubricFormSerial(stored.rubricFormSerial);
    setReportState(stored.report);
    setReviewed(keepPresentWarnings(stored.reviewed, stored.report));
    setRubricEditor(stored.rubricEditor);
    setAiDraft(stored.aiDraft);
    setReused(stored.reused);
    return true;
  }, [authority, onPositionSynced, restoredRef, scopeKey, session, store]);

  useLayoutEffect(() => {
    resyncIfStale();
  }, [resyncIfStale]);

  useEffect(() => {
    if (jdSourceDraft !== null && !jdSourceEditable) {
      setJdSourceDraftState(null);
      if (!nonJdSourceDirty && !restoreConflict) {
        setConflict(false);
      }
    }
  }, [jdSourceDraft, jdSourceEditable, nonJdSourceDirty, restoreConflict]);

  useEffect(() => {
    if (pendingResyncRef.current) {
      pendingResyncRef.current = false;
      return;
    }
    if (resyncIfStale()) {
      pendingResyncRef.current = false;
      return;
    }
    hydratedRef.current = true;
    const nextSnapshot: DraftSnapshot = {
      authority,
      ticket: session.ticket(),
      selected,
      position,
      dirty,
      dirtyAreas: {
        title: titleDirty,
        jd: jdDirty,
        source: sourceDirty,
        jdSource: jdSourceDirty,
        rubric: rubricDirty,
      },
      title,
      jdContent,
      jdSource,
      referenceDate,
      jdStart,
      sourceDraft,
      sourceBase,
      sourceStart,
      jdSourceDraft,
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
    };
    store.set(scopeKey, nextSnapshot);
    lastSnapshotRef.current = nextSnapshot;
  }, [
    resyncIfStale,
    store,
    scopeKey,
    authority,
    session,
    selected,
    position,
    dirty,
    titleDirty,
    jdDirty,
    sourceDirty,
    jdSourceDirty,
    rubricDirty,
    title,
    jdContent,
    jdSource,
    referenceDate,
    jdStart,
    sourceDraft,
    sourceBase,
    sourceStart,
    jdSourceDraft,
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

  const hasUnsavedFor = useCallback(
    (next: JdSourceContext) =>
      isJdSourceEditable(next, companyArchivedRef.current)
        ? dirtyRef.current
        : nonJdSourceDirtyRef.current,
    [],
  );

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

  const clearJdDraft = useCallback((dropJdSource = false) => {
    setJdContent("");
    setJdSource("");
    setReferenceDate("");
    setJdStart(null);
    if (dropJdSource) setJdSourceDraftState(null);
  }, []);

  const setJdSourceDraft = useCallback((jd: JD, next: SourceDraft) => {
    setJdSourceDraftState(jdSourceEdits(jd, next));
  }, []);

  const resetDrafts = useCallback(() => {
    setTitle("");
    clearRubricDraft();
    setSourceDraft(blankSource);
    setSourceBase(null);
    setSourceStart(null);
    setJdSourceDraftState(null);
    clearJdDraft();
    setConflict(false);
    setRestoreConflict(false);
  }, [clearJdDraft, clearRubricDraft]);

  const useJd = useCallback(
    (jd: JD, options?: { asCurrent?: boolean | undefined }) => {
      const next: JdDraftFields = {
        content: jd.content,
        source: jd.source ?? "",
        referenceDate: jd.reference_date ?? "",
      };
      setJdContent(next.content);
      setJdSource(next.source);
      setReferenceDate(next.referenceDate);
      const isCurrent =
        options?.asCurrent === true || jd.id === currentJdIdRef.current;
      setJdStart(isCurrent ? { jdId: jd.id, fields: next } : null);
    },
    [],
  );

  const syncSavedSource = useCallback(
    (base: string, nextDraft: SourceDraft, approved = false) => {
      setSourceBase(base);
      setSourceDraft(nextDraft);
      setSourceStart({ base, draft: nextDraft });
      if (approved) setJdSourceDraftState(null);
    },
    [],
  );

  const useSource = useCallback(
    (source: JobSource) => {
      syncSavedSource(source.id, {
        title: source.title,
        content: source.content,
        provenance: source.provenance,
        license: source.license,
      });
    },
    [syncSavedSource],
  );

  const attachSource = useCallback(
    (sourceId: string) => {
      const before = definitionRef.current;
      const after = attachSourceToDefinition(before, sourceId);
      setDefinition((current) => attachSourceToDefinition(current, sourceId));
      if (after !== before) {
        const nextReport = reportAfterEdit(reportRef.current, before, after);
        if (nextReport !== reportRef.current) {
          setReport(nextReport);
        }
      }
      setJdSourceDraftState(null);
    },
    [setReport],
  );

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
        nextReport: reportAfterEdit(rubric.quality, rubric.definition, next),
      });
    },
    [position?.current_jd_id, replaceRubric],
  );

  const applyAiDraft = useCallback(
    (
      nextDraft: Definition,
      result: RubricDraftResult,
      options?: { preserveEmptySources?: boolean | undefined },
    ) => {
      const { next, copiedFrom } = prepareCopiedDefinition(
        nextDraft,
        position?.current_jd_id ?? null,
      );
      const approvedSourceIds = options?.preserveEmptySources
        ? []
        : defaultApprovedSourceIds(sources, bounds?.source_limit);
      const withSources = attachSourceToDefinition(next, approvedSourceIds);
      return replaceRubric({
        next: withSources,
        start: null,
        copiedFrom,
        nextAiDraft: structuredClone(withSources),
        nextReused: null,
        nextReport: reportAfterEdit(result.quality, nextDraft, withSources),
      });
    },
    [position?.current_jd_id, sources, bounds?.source_limit, replaceRubric],
  );

  const reuseRubric = useCallback(
    (rubric: Rubric, from: ReusedRubric) => {
      if (!position?.current_jd_id) return false;
      const next = reusedDefinition(rubric.definition, {
        positionTitle: position.title,
        jdId: position.current_jd_id,
        sources,
        rubrics,
        sourceLimit: bounds?.source_limit,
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
    [
      position?.current_jd_id,
      position?.title,
      sources,
      rubrics,
      bounds?.source_limit,
      replaceRubric,
    ],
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
    jdSourceDraft,
    setJdSourceDraft,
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
    jdDirtyRef,
    rubricDirty,
    dirty,
    dirtyRef,
    hasUnsavedFor,
    aiDraftRef,
    clearJdDraft,
    clearRubricDraft,
    syncSavedSource,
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
