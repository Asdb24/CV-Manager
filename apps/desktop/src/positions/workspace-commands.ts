import type { MemorySessionState } from "@cv/api-client/session";
import {
  positionRecord,
  rubricRecord,
  type Bounds,
  type Definition,
  type JD,
  type JobSource,
  type Position,
  type PositionPage,
  type PositionRestore,
  type Rubric,
  type RubricWrite,
  type SourceWrite,
} from "@cv/api-client/position";
import { withCriterionKeys } from "./criterion-key";
import { decimalInput } from "./exact-decimal";
import { jdSourceOrDefault } from "./jd-source";
import {
  read,
  type Pending,
  type SourceDraft,
  type TransportResult,
} from "./workspace-store";

export interface PositionDetailBundle {
  position: Position;
  jds: JD[];
  jdAfter: number | null;
  sources: JobSource[];
  sourceAfter: number | null;
  rubrics: Rubric[];
  rubricAfter: number | null;
  bounds: Bounds;
}

export async function fetchPositionPage(
  session: MemorySessionState,
  companyId: string,
  params: { after: string | null; query: string; includeArchived: boolean },
  signal?: AbortSignal,
): Promise<PositionPage> {
  const list = await read(
    session.client().GET("/staff/v1/companies/{company_id}/positions", {
      ...(signal ? { signal } : {}),
      params: {
        path: { company_id: companyId },
        query: {
          after: params.after,
          q: params.query,
          include_archived: params.includeArchived,
        },
      },
    }),
  );
  return { ...list, items: list.items.map(positionRecord) };
}

export async function fetchPositionDetailBundle(
  session: MemorySessionState,
  companyId: string,
  positionId: string,
): Promise<PositionDetailBundle> {
  const client = session.client();
  const path = { company_id: companyId, position_id: positionId };
  const [p, history, sourcePage, rubricPage] = await Promise.all([
    read(
      client.GET("/staff/v1/companies/{company_id}/positions/{position_id}", {
        params: { path },
      }),
    ),
    read(
      client.GET(
        "/staff/v1/companies/{company_id}/positions/{position_id}/jd-versions",
        { params: { path } },
      ),
    ),
    read(
      client.GET(
        "/staff/v1/companies/{company_id}/positions/{position_id}/job-source-versions",
        { params: { path } },
      ),
    ),
    read(
      client.GET(
        "/staff/v1/companies/{company_id}/positions/{position_id}/rubric-definitions",
        { params: { path } },
      ),
    ),
  ]);
  return {
    position: positionRecord(p),
    jds: history.items,
    jdAfter: history.next_after_version,
    sources: sourcePage.items,
    sourceAfter: sourcePage.next_after_version,
    rubrics: rubricPage.items.map(rubricRecord),
    rubricAfter: rubricPage.next_after_version,
    bounds: rubricPage.bounds,
  };
}

export function fetchMoreJdHistory(
  session: MemorySessionState,
  companyId: string,
  positionId: string,
  afterVersion: number | null,
) {
  return read(
    session
      .client()
      .GET(
        "/staff/v1/companies/{company_id}/positions/{position_id}/jd-versions",
        {
          params: {
            path: { company_id: companyId, position_id: positionId },
            query: { after_version: afterVersion },
          },
        },
      ),
  );
}

export function fetchMoreSourceHistory(
  session: MemorySessionState,
  companyId: string,
  positionId: string,
  afterVersion: number | null,
) {
  return read(
    session
      .client()
      .GET(
        "/staff/v1/companies/{company_id}/positions/{position_id}/job-source-versions",
        {
          params: {
            path: { company_id: companyId, position_id: positionId },
            query: { after_version: afterVersion },
          },
        },
      ),
  );
}

export async function fetchMoreRubricHistory(
  session: MemorySessionState,
  companyId: string,
  positionId: string,
  afterVersion: number | null,
) {
  const result = await read(
    session
      .client()
      .GET(
        "/staff/v1/companies/{company_id}/positions/{position_id}/rubric-definitions",
        {
          params: {
            path: { company_id: companyId, position_id: positionId },
            query: { after_version: afterVersion },
          },
        },
      ),
  );
  return {
    items: result.items.map(rubricRecord),
    next_after_version: result.next_after_version,
  };
}

export type PositionHistoryPageResult =
  | { kind: "jd"; items: JD[]; next: number | null }
  | { kind: "source"; items: JobSource[]; next: number | null }
  | { kind: "rubric"; items: Rubric[]; next: number | null };

export async function fetchMorePositionHistory(
  session: MemorySessionState,
  companyId: string,
  positionId: string,
  kind: "jd" | "source" | "rubric",
  after: { jd: number | null; source: number | null; rubric: number | null },
): Promise<PositionHistoryPageResult> {
  if (kind === "jd") {
    const res = await fetchMoreJdHistory(
      session,
      companyId,
      positionId,
      after.jd,
    );
    return { kind, items: res.items, next: res.next_after_version };
  }
  if (kind === "source") {
    const res = await fetchMoreSourceHistory(
      session,
      companyId,
      positionId,
      after.source,
    );
    return { kind, items: res.items, next: res.next_after_version };
  }
  const res = await fetchMoreRubricHistory(
    session,
    companyId,
    positionId,
    after.rubric,
  );
  return { kind, items: res.items, next: res.next_after_version };
}

export async function fetchRubric(
  session: MemorySessionState,
  companyId: string,
  positionId: string,
  rubricId: string,
  signal?: AbortSignal,
): Promise<Rubric> {
  const record = await read(
    session
      .client()
      .GET(
        "/staff/v1/companies/{company_id}/positions/{position_id}/rubric-definitions/{rubric_id}",
        {
          ...(signal ? { signal } : {}),
          params: {
            path: {
              company_id: companyId,
              position_id: positionId,
              rubric_id: rubricId,
            },
          },
        },
      ),
  );
  return rubricRecord(record);
}

export function renamePositionCommand(
  session: MemorySessionState,
  companyId: string,
  position: Position,
  title: string,
): (key: string) => Promise<TransportResult> {
  return (key) =>
    read(
      session
        .client()
        .POST("/staff/v1/companies/{company_id}/positions/{position_id}", {
          params: {
            path: { company_id: companyId, position_id: position.id },
            header: { "Idempotency-Key": key },
          },
          body: { expected_revision: position.revision, title },
        }),
    );
}

export function archivePositionCommand(
  session: MemorySessionState,
  companyId: string,
  position: Position,
): (key: string) => Promise<TransportResult> {
  return (key) =>
    read(
      session
        .client()
        .POST(
          "/staff/v1/companies/{company_id}/positions/{position_id}/archive",
          {
            params: {
              path: { company_id: companyId, position_id: position.id },
              header: { "Idempotency-Key": key },
            },
            body: { expected_revision: position.revision },
          },
        ),
    );
}

export function restorePositionCommand(
  session: MemorySessionState,
  companyId: string,
  position: Position,
): (key: string) => Promise<TransportResult> {
  const body: PositionRestore = { expected_revision: position.revision };
  return (key) =>
    read(
      session
        .client()
        .POST(
          "/staff/v1/companies/{company_id}/positions/{position_id}/restore",
          {
            params: {
              path: { company_id: companyId, position_id: position.id },
              header: { "Idempotency-Key": key },
            },
            body,
          },
        ),
    );
}

export function saveJdCommand(
  session: MemorySessionState,
  companyId: string,
  position: Position,
  draft: {
    content: string;
    source: string;
    referenceDate: string;
    status: "draft" | "approved";
  },
): (key: string) => Promise<TransportResult> {
  return (key) =>
    read(
      session
        .client()
        .POST(
          "/staff/v1/companies/{company_id}/positions/{position_id}/jd-versions",
          {
            params: {
              path: { company_id: companyId, position_id: position.id },
              header: { "Idempotency-Key": key },
            },
            body: {
              expected_revision: position.revision,
              previous_jd_id: position.current_jd_id,
              content: draft.content,
              source: draft.source,
              reference_date: draft.referenceDate || null,
              status: draft.status,
            },
          },
        ),
    );
}

export function saveSourceCommand(
  session: MemorySessionState,
  companyId: string,
  position: Position,
  draft: SourceDraft,
  previousId: string | null,
  status: "draft" | "approved",
): (key: string) => Promise<TransportResult> {
  const body: SourceWrite = {
    ...draft,
    expected_revision: position.revision,
    previous_id: previousId,
    status,
  };
  return async (key) => {
    const saved = await read(
      session
        .client()
        .POST(
          "/staff/v1/companies/{company_id}/positions/{position_id}/job-source-versions",
          {
            params: {
              path: { company_id: companyId, position_id: position.id },
              header: { "Idempotency-Key": key },
            },
            body,
          },
        ),
    );
    if (!saved.source) throw new Error("SOURCE_COMMAND_RESPONSE_INVALID");
    return {
      positionRevision: saved.position_revision,
      source: saved.source,
    };
  };
}

function normalizeRubricDecimals(definition: Definition): Definition {
  const copy = structuredClone(definition);
  for (const criterion of copy.criteria) {
    criterion.weight = decimalInput(criterion.weight);
    for (const level of criterion.levels) {
      if (level.duration) {
        level.duration.lower = decimalInput(level.duration.lower);
        if (level.duration.upper !== null) {
          level.duration.upper = decimalInput(level.duration.upper);
        }
      }
    }
  }
  if (copy.policy) {
    for (const interval of copy.policy.intervals) {
      interval.lower = decimalInput(interval.lower);
      interval.upper = decimalInput(interval.upper);
    }
  }
  return copy;
}

export function saveRubricCommand(
  session: MemorySessionState,
  companyId: string,
  position: Position,
  params: {
    previousId: string | null;
    status: "draft" | "approved";
    definition: Definition;
    reviewedWarnings: string[];
  },
): (key: string) => Promise<TransportResult> {
  const body: RubricWrite = {
    expected_revision: position.revision,
    previous_id: params.previousId,
    status: params.status,
    definition: normalizeRubricDecimals(params.definition),
    reviewed_warnings: [...params.reviewedWarnings],
  };
  return async (key) => {
    const saved = await read(
      session
        .client()
        .POST(
          "/staff/v1/companies/{company_id}/positions/{position_id}/rubric-definitions",
          {
            params: {
              path: { company_id: companyId, position_id: position.id },
              header: { "Idempotency-Key": key },
            },
            body,
          },
        ),
    );
    if (!saved.rubric) throw new Error("RUBRIC_COMMAND_RESPONSE_INVALID");
    return {
      positionRevision: saved.position_revision,
      rubric: saved.rubric,
    };
  };
}

export function buildPositionSubmitActions({
  session,
  companyId,
  position,
  rubrics,
  draft,
  hasPendingCommand,
  send,
  setJdAsked,
  setMessage,
  clearRubricResult,
}: {
  session: MemorySessionState;
  companyId: string;
  position: Position | null;
  rubrics: Rubric[];
  draft: {
    title: string;
    jdContent: string;
    jdSource: string;
    referenceDate: string;
    sourceDraft: SourceDraft;
    sourceBase: string | null;
    definition: Definition;
    definitionBase: string | null;
    reviewed: string[];
    rubricEditor: boolean;
    setDefinition: (next: Definition) => void;
    setDefinitionBase: (id: string | null) => void;
    setReviewed: (next: string[]) => void;
    setConflict: (conflict: boolean) => void;
    setRestoreConflict: (conflict: boolean) => void;
  };
  hasPendingCommand: boolean;
  send: (
    execute?: (key: string) => Promise<TransportResult>,
    kind?: Pending["kind"],
    options?: {
      attachSource?: boolean | undefined;
      key?: string | undefined;
    },
  ) => Promise<void>;
  setJdAsked: (status: "draft" | "approved" | null) => void;
  setMessage: (message: string) => void;
  clearRubricResult: () => void;
}) {
  const saveJd = (status: "draft" | "approved") => {
    if (!position) return;
    void send(
      saveJdCommand(session, companyId, position, {
        content: draft.jdContent,
        source: jdSourceOrDefault(draft.jdSource),
        referenceDate: draft.referenceDate,
        status,
      }),
    );
  };

  return {
    retryUncertain: () => {
      void send();
    },
    submitRename: () => {
      if (!position) return;
      void send(
        renamePositionCommand(session, companyId, position, draft.title),
      );
    },
    submitArchive: () => {
      if (!position) return;
      void send(archivePositionCommand(session, companyId, position));
    },
    submitRestore: () => {
      if (!position) return;
      if (hasPendingCommand) {
        void send();
        return;
      }
      void send(
        restorePositionCommand(session, companyId, position),
        "restore",
      );
    },
    saveJd,
    requestSaveJd: (status: "draft" | "approved") => {
      if (!position) return;
      if (position.readiness.rubric_id) {
        setJdAsked(status);
        return;
      }
      saveJd(status);
    },
    submitSource: (status: "draft" | "approved") => {
      if (!position) return;
      void send(
        saveSourceCommand(
          session,
          companyId,
          position,
          draft.sourceDraft,
          draft.sourceBase,
          status,
        ),
      );
    },
    submitJdSource: async (
      sourceDraft: SourceDraft,
      options?: { key?: string | undefined },
    ) => {
      if (!position) return;
      await send(
        saveSourceCommand(
          session,
          companyId,
          position,
          sourceDraft,
          null,
          "approved",
        ),
        "write",
        {
          attachSource: true,
          ...(options?.key !== undefined ? { key: options.key } : {}),
        },
      );
    },
    submitRubric: (status: "draft" | "approved") => {
      if (!position) return;
      const keyed = withCriterionKeys(
        draft.definition,
        rubrics.flatMap((rubric) =>
          rubric.definition.criteria.map((criterion) => criterion.key),
        ),
      );
      if (keyed !== draft.definition) draft.setDefinition(keyed);
      void send(
        saveRubricCommand(session, companyId, position, {
          previousId: draft.definitionBase,
          status,
          definition: keyed,
          reviewedWarnings: draft.reviewed,
        }),
        "rubric",
      );
    },
    reapplyConflict: () => {
      if (draft.rubricEditor) {
        draft.setDefinitionBase(rubrics.at(-1)?.id ?? null);
      }
      draft.setReviewed([]);
      draft.setConflict(false);
      draft.setRestoreConflict(false);
      clearRubricResult();
      setMessage(
        "Đã chọn áp dụng lại trên phiên bản đang hiển thị. Kiểm tra nội dung rồi bấm lưu.",
      );
    },
  };
}
