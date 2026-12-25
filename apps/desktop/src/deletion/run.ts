import { outcomeUnknown } from "@cv/api-client/retry";

export type DeleteTarget = {
  id: string;
  label: string;
  revision?: number | undefined;
};

export type DeleteOutcome =
  | { kind: "deleted"; filesPending: boolean }
  | { kind: "kept"; reason: string }
  | { kind: "interrupted"; reason: string };

export type DeleteRun = {
  targets: readonly DeleteTarget[];
  position: number;
  kept: readonly { target: DeleteTarget; reason: string }[];
  filesPending: number;
  interruption: string | null;
  stopped: boolean;
};

export const DELETE_FAILED =
  "Chưa xóa được dữ liệu. Kiểm tra kết nối rồi thử lại.";

const CANDIDATE_KEPT_CODES = new Set([
  "ERASURE_POLICY_REQUIRED",
  "ERASURE_AUTH_REVOKED",
  "CANDIDATE_REVISION_CONFLICT",
]);

export function newRun(targets: readonly DeleteTarget[]): DeleteRun {
  return {
    targets,
    position: 0,
    kept: [],
    filesPending: 0,
    interruption: null,
    stopped: false,
  };
}

export function finished(run: DeleteRun): boolean {
  return run.position === run.targets.length;
}

export function deletedIds(run: DeleteRun): string[] {
  const keptIds = new Set(run.kept.map((item) => item.target.id));
  const ids: string[] = [];
  for (let i = 0; i < run.position; i += 1) {
    const target = run.targets[i];
    if (target && !keptIds.has(target.id)) ids.push(target.id);
  }
  return ids;
}

export function outcomeOf(
  failure: { status: number; code: string; message: string },
  kind?: "candidate" | "company",
): DeleteOutcome {
  if (failure.status === 404) return { kind: "deleted", filesPending: false };
  if (
    outcomeUnknown(failure.status) ||
    failure.status === 401 ||
    failure.status === 403 ||
    failure.code === "RETRY_TRANSACTION"
  )
    return { kind: "interrupted", reason: failure.message };
  if (kind === "candidate") {
    return CANDIDATE_KEPT_CODES.has(failure.code)
      ? { kind: "kept", reason: failure.message }
      : { kind: "interrupted", reason: failure.message };
  }
  if (kind === "company") {
    return failure.status === 409
      ? { kind: "kept", reason: failure.message }
      : { kind: "interrupted", reason: failure.message };
  }
  if (failure.code === "SCOPE_DENIED")
    return { kind: "interrupted", reason: failure.message };
  if (CANDIDATE_KEPT_CODES.has(failure.code) || failure.status === 409)
    return { kind: "kept", reason: failure.message };
  return { kind: "interrupted", reason: failure.message };
}

export async function advance(
  run: DeleteRun,
  remove: (target: DeleteTarget) => Promise<DeleteOutcome>,
  stopRequested: () => boolean,
  onChange: (run: DeleteRun) => void,
): Promise<DeleteRun> {
  let current: DeleteRun =
    run.interruption !== null || run.stopped
      ? { ...run, interruption: null, stopped: false }
      : run;
  if (current !== run) onChange(current);

  while (current.position < current.targets.length) {
    if (stopRequested()) {
      current = { ...current, interruption: null, stopped: true };
      onChange(current);
      return current;
    }
    const target = current.targets[current.position];
    if (!target) break;
    let outcome: DeleteOutcome;
    try {
      outcome = await remove(target);
    } catch {
      outcome = { kind: "interrupted", reason: DELETE_FAILED };
    }
    if (outcome.kind === "deleted") {
      current = {
        ...current,
        position: current.position + 1,
        filesPending: current.filesPending + (outcome.filesPending ? 1 : 0),
        interruption: null,
        stopped: false,
      };
      onChange(current);
    } else if (outcome.kind === "kept") {
      current = {
        ...current,
        position: current.position + 1,
        kept: [...current.kept, { target, reason: outcome.reason }],
        interruption: null,
        stopped: false,
      };
      onChange(current);
    } else {
      current = {
        ...current,
        interruption: outcome.reason,
        stopped: false,
      };
      onChange(current);
      return current;
    }
  }
  if (stopRequested()) {
    current = { ...current, interruption: null, stopped: true };
    onChange(current);
  }
  return current;
}
