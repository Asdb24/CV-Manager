import type { components } from "../../../../packages/api-client/src/generated/staff";
import { positionRecord } from "@cv/api-client/position";
import type { MemorySessionState } from "@cv/api-client/session";
import { readyForApplications } from "./readiness";
import { read } from "./workspace-store";

export type AllPositionRecord = components["schemas"]["PositionListRecord"] & {
  company_archived_at?: string | null | undefined;
};
export type AllPositionsPage = Omit<
  components["schemas"]["PositionListPage"],
  "items"
> & {
  items: AllPositionRecord[];
};

export const NO_READY_POSITION_MESSAGE = "Chưa có vị trí nào nhận được CV.";
export const OPEN_POSITIONS_LABEL = "Mở vị trí tuyển dụng";

type RawAllPositionRecord = Omit<AllPositionRecord, "readiness"> & {
  readiness: Omit<AllPositionRecord["readiness"], "total_out_of_5">;
};

export function allPositionRecord(
  value: RawAllPositionRecord,
): AllPositionRecord {
  const checked = positionRecord(value);
  return {
    ...checked,
    company_name: value.company_name,
    company_archived_at: value.company_archived_at,
  };
}

export function isPositionReadyForIntake(
  position: Pick<AllPositionRecord, "archived_at" | "readiness"> & {
    company_archived_at?: string | null | undefined;
  },
): boolean {
  return (
    position.archived_at === null &&
    position.company_archived_at == null &&
    readyForApplications(position)
  );
}

/** Preselects only when the full list fits on one page and has a single ready position. */
export function singleReadyPosition<
  T extends Pick<AllPositionRecord, "id" | "archived_at" | "readiness">,
>(items: readonly T[], nextAfter: string | null): T | null {
  if (nextAfter !== null) return null;
  const ready = items.filter(isPositionReadyForIntake);
  return ready.length === 1 ? (ready[0] ?? null) : null;
}

export async function listAllPositions(
  session: MemorySessionState,
  params: {
    after: string | null;
    query: string;
    includeArchived: boolean;
    limit?: number | undefined;
  },
  signal?: AbortSignal,
): Promise<AllPositionsPage> {
  const trimmed = params.query.trim();
  const list = await read(
    session.client().GET("/staff/v1/positions", {
      ...(signal ? { signal } : {}),
      params: {
        query: {
          include_archived: params.includeArchived,
          ...(params.after ? { after: params.after } : {}),
          ...(trimmed ? { q: trimmed } : {}),
          ...(params.limit !== undefined ? { limit: params.limit } : {}),
        },
      },
    }),
  );
  return { ...list, items: list.items.map(allPositionRecord) };
}
