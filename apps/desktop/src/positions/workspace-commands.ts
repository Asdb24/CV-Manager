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
import {
  read,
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
      params: {
        path: { company_id: companyId },
        query: {
          after: params.after,
          q: params.query,
          include_archived: params.includeArchived,
        },
      },
      signal: signal ?? null,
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
  signal?: AbortSignal,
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
          signal: signal ?? null,
        },
      ),
  );
  return {
    items: result.items.map(rubricRecord),
    next_after_version: result.next_after_version,
  };
}

export async function fetchRubricById(
  session: MemorySessionState,
  companyId: string,
  positionId: string,
  rubricId: string,
  signal?: AbortSignal,
): Promise<Rubric> {
  const result = await read(
    session
      .client()
      .GET(
        "/staff/v1/companies/{company_id}/positions/{position_id}/rubric-definitions/{rubric_id}",
        {
          params: {
            path: {
              company_id: companyId,
              position_id: positionId,
              rubric_id: rubricId,
            },
          },
          signal: signal ?? null,
        },
      ),
  );
  return rubricRecord(result);
}

export function createPositionCommand(
  session: MemorySessionState,
  companyId: string,
  title: string,
): (key: string) => Promise<TransportResult> {
  return async (key) => {
    const saved = await read(
      session.client().POST("/staff/v1/companies/{company_id}/positions", {
        params: {
          path: { company_id: companyId },
          header: { "Idempotency-Key": key },
        },
        body: { title },
      }),
    );
    return { position: saved.position, created: true };
  };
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
    definition: structuredClone(params.definition),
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
