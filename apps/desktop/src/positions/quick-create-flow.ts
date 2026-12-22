import type { CompanyCreate } from "@cv/api-client/company";

export const DEFAULT_JD_SOURCE = "Nhân viên nhập trực tiếp";

export const QUICK_POSITION_HANDOFF_TTL_MS = 15_000;

export const QUICK_CREATE_POSITION_ERROR =
  "Chưa tạo được vị trí tuyển dụng. Bấm thử lại để tiếp tục.";

export const QUICK_CREATE_JD_ERROR =
  "Đã tạo vị trí, nhưng chưa lưu được mô tả công việc.";

export type PermissionCollection = readonly string[] | ReadonlySet<string>;

export type QuickCreateStep = "company" | "position" | "jd";

export type QuickCreateField =
  | "companyMode"
  | "existingCompany"
  | "companyName"
  | "companyLocation"
  | "title"
  | "jdContent"
  | "jdSource"
  | "referenceDate";

export type QuickCreateConstraints = {
  companyNameMaxLength?: number | undefined;
  companyLocationMaxLength?: number | undefined;
  titleMaxLength?: number | undefined;
  jdContentMaxLength?: number | undefined;
  jdSourceMaxLength?: number | undefined;
};

export type QuickCreateCheckpoint = {
  companyId: string | null;
  companyName: string | null;
  positionId: string | null;
  positionRevision: number | null;
  jdId: string | null;
  jdSaved: boolean;
  keys: {
    company: string;
    position: string;
    jd: string;
  };
  submittedFingerprints: Partial<Record<QuickCreateStep, string>>;
};

export type QuickCreateInput = {
  companyMode: "existing" | "new";
  existingCompanyId: string;
  existingCompanyName?: string | undefined;
  newCompanyName: string;
  newCompanyLocation: string;
  title: string;
  jdContent: string;
  jdSource: string;
  referenceDate: string;
  jdStatus: "approved" | "draft";
};

export type QuickCreateCompanyBody = Pick<CompanyCreate, "name"> & {
  office_location: string | null;
};

export type QuickCreatePositionBody = {
  title: string;
};

export type QuickCreateJdBody = {
  expected_revision: number;
  previous_jd_id: null;
  content: string;
  source: string;
  reference_date: string | null;
  status: "approved" | "draft";
};

export type QuickCreateTransport = {
  createCompany: (
    body: QuickCreateCompanyBody,
    key: string,
  ) => Promise<{ id: string; name: string }>;
  createPosition: (
    companyId: string,
    body: QuickCreatePositionBody,
    key: string,
  ) => Promise<{ id: string; revision: number }>;
  createJd: (
    companyId: string,
    positionId: string,
    body: QuickCreateJdBody,
    key: string,
  ) => Promise<unknown>;
};

export type QuickCreateOutcome =
  | {
      ok: true;
      companyId: string;
      companyName: string;
      positionId: string;
      jdId: string | null;
      hasJd: boolean;
      jdStatus: "approved" | "draft" | "blank";
      checkpoint: QuickCreateCheckpoint;
    }
  | {
      ok: false;
      step: QuickCreateStep;
      field?: QuickCreateField | undefined;
      message: string;
      /** The created position can no longer take this step: retrying cannot succeed. */
      stale?: boolean | undefined;
      checkpoint: QuickCreateCheckpoint;
    };

/**
 * Thrown by a transport when the step's target was archived, removed or changed
 * since it was created, so the same request with the same key keeps failing.
 */
export class QuickCreateStaleError extends Error {}

const STALE_CONFLICT_CODES = new Set([
  "POSITION_REVISION_CONFLICT",
  "JD_LINEAGE_CONFLICT",
  "POSITION_ARCHIVED",
  "POSITION_PARENT_ARCHIVED",
]);

/** A 404, or a 409 that names an archived or changed position, cannot be retried as is. */
export function isQuickCreateStaleFailure(
  status: number,
  error: unknown,
): boolean {
  if (status === 404 || status === 410) return true;
  if (status !== 409 || typeof error !== "object" || error === null)
    return false;
  const record =
    "record" in error &&
    typeof (error as { record?: unknown }).record === "object" &&
    (error as { record?: unknown }).record !== null
      ? (error as { record: object }).record
      : error;
  const code = (record as { code?: unknown }).code;
  return typeof code === "string" && STALE_CONFLICT_CODES.has(code);
}

export type QuickPositionHandoff = {
  authority: string;
  companyId: string;
  positionId: string;
  message: string;
  createdAtMs?: number | undefined;
};

type StoredQuickPositionHandoff = QuickPositionHandoff & {
  createdAtMs: number;
};

let fallbackCounter = 0;
let pendingHandoff: StoredQuickPositionHandoff | null = null;

function hasPermission(
  permissions: PermissionCollection,
  permission: string,
): boolean {
  return "has" in permissions
    ? permissions.has(permission)
    : permissions.includes(permission);
}

/**
 * Opening the quick position dialog requires `position.write` (never admin-only).
 */
export function canOpenQuickPosition(
  permissions: PermissionCollection,
): boolean {
  return hasPermission(permissions, "position.write");
}

/**
 * Creating a new company inline inside the quick position dialog requires both
 * `position.write` and `company.write`.
 */
export function canCreateCompanyInQuickPosition(
  permissions: PermissionCollection,
): boolean {
  return (
    hasPermission(permissions, "position.write") &&
    hasPermission(permissions, "company.write")
  );
}

/**
 * Stores a one-shot in-memory handoff for cross-company navigation after
 * quick position creation (never persisted to localStorage or sessionStorage).
 * Scoped to the active session authority and expires after
 * `QUICK_POSITION_HANDOFF_TTL_MS`.
 */
export function saveQuickPositionHandoff(
  handoff: QuickPositionHandoff,
  nowMs = Date.now(),
): void {
  const authority = handoff.authority.trim();
  const companyId = handoff.companyId.trim();
  const positionId = handoff.positionId.trim();
  if (authority === "" || companyId === "" || positionId === "") {
    return;
  }
  const createdAtMs =
    typeof handoff.createdAtMs === "number" &&
    Number.isFinite(handoff.createdAtMs)
      ? handoff.createdAtMs
      : nowMs;
  pendingHandoff = {
    authority,
    companyId,
    positionId,
    message: handoff.message,
    createdAtMs,
  };
}

/**
 * Consumes and clears the pending in-memory handoff if it is still within TTL
 * and matches both `authority` and `companyId`. Clears any expired or
 * different-authority handoff so stale/cross-session state never leaks.
 */
export function consumeQuickPositionHandoff(
  authority: string | null,
  companyId: string,
  nowMs = Date.now(),
): QuickPositionHandoff | null {
  if (pendingHandoff === null) {
    return null;
  }
  if (
    nowMs < pendingHandoff.createdAtMs ||
    nowMs - pendingHandoff.createdAtMs > QUICK_POSITION_HANDOFF_TTL_MS
  ) {
    pendingHandoff = null;
    return null;
  }
  const normalizedAuthority = authority?.trim() ?? "";
  if (
    normalizedAuthority === "" ||
    pendingHandoff.authority !== normalizedAuthority
  ) {
    pendingHandoff = null;
    return null;
  }
  const normalizedCompanyId = companyId.trim();
  if (pendingHandoff.companyId !== normalizedCompanyId) {
    return null;
  }
  const matched = pendingHandoff;
  pendingHandoff = null;
  return matched;
}

/**
 * Clears any pending in-memory quick-position handoff.
 */
export function clearQuickPositionHandoff(): void {
  pendingHandoff = null;
}

function defaultKey(): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return crypto.randomUUID();
  }
  fallbackCounter += 1;
  return `quick-create-${String(Date.now())}-${String(fallbackCounter)}`;
}

function canonicalizeValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeValue);
  }
  if (typeof value === "object" && value !== null) {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      const entry = record[key];
      if (entry !== undefined) {
        sorted[key] = canonicalizeValue(entry);
      }
    }
    return sorted;
  }
  return value;
}

function fingerprintStepPayload(payload: unknown): string {
  return JSON.stringify(
    canonicalizeValue(payload === undefined ? null : payload),
  );
}

/**
 * Reuses the current idempotency key for exact retries of a step, and rotates
 * ONLY that step's key when the submitted payload has changed since a previous
 * attempt (preventing 409 IDEMPOTENCY_CONFLICT without affecting other steps).
 */
export function prepareStepIdempotencyKey(
  checkpoint: QuickCreateCheckpoint,
  step: QuickCreateStep,
  payload: unknown,
  generateKey?: () => string,
): {
  key: string;
  rotated: boolean;
  checkpoint: QuickCreateCheckpoint;
} {
  const fingerprint = fingerprintStepPayload(payload);
  const previousFingerprint = checkpoint.submittedFingerprints[step];
  const rotated =
    previousFingerprint !== undefined && previousFingerprint !== fingerprint;
  const nextKey = rotated
    ? (generateKey ?? defaultKey)()
    : checkpoint.keys[step];

  const nextCheckpoint: QuickCreateCheckpoint = {
    ...checkpoint,
    keys: {
      ...checkpoint.keys,
      [step]: nextKey,
    },
    submittedFingerprints: {
      ...checkpoint.submittedFingerprints,
      [step]: fingerprint,
    },
  };

  return {
    key: nextKey,
    rotated,
    checkpoint: nextCheckpoint,
  };
}

function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false;
  const parts = value.split("-");
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

function readJdResponse(value: unknown): {
  jdId: string | null;
  positionRevision: number | null;
} {
  if (typeof value !== "object" || value === null) {
    return { jdId: null, positionRevision: null };
  }
  const record = value as {
    jdId?: unknown;
    positionRevision?: unknown;
    jd?: unknown;
    position?: unknown;
  };
  let jdId: string | null = null;
  if (typeof record.jdId === "string" && record.jdId.trim() !== "") {
    jdId = record.jdId.trim();
  } else if (
    typeof record.jd === "object" &&
    record.jd !== null &&
    "id" in record.jd &&
    typeof (record.jd as { id?: unknown }).id === "string"
  ) {
    const nestedId = (record.jd as { id: string }).id.trim();
    if (nestedId !== "") jdId = nestedId;
  }

  let positionRevision: number | null = null;
  if (
    typeof record.positionRevision === "number" &&
    Number.isInteger(record.positionRevision)
  ) {
    positionRevision = record.positionRevision;
  } else if (
    typeof record.position === "object" &&
    record.position !== null &&
    "revision" in record.position &&
    typeof (record.position as { revision?: unknown }).revision === "number" &&
    Number.isInteger((record.position as { revision: number }).revision)
  ) {
    positionRevision = (record.position as { revision: number }).revision;
  }

  return { jdId, positionRevision };
}

export function readQuickCreateErrorMessage(
  error: unknown,
  fallback: string,
): string {
  if (typeof error === "object" && error !== null && "record" in error) {
    const record = (error as { record?: unknown }).record;
    if (
      typeof record === "object" &&
      record !== null &&
      "message" in record &&
      typeof (record as { message?: unknown }).message === "string"
    ) {
      const recordMessage = (record as { message: string }).message.trim();
      if (recordMessage !== "") return recordMessage;
    }
  }
  if (error instanceof Error && error.message.trim() !== "") {
    return error.message.trim();
  }
  if (
    typeof error === "object" &&
    error !== null &&
    "message" in error &&
    typeof (error as { message?: unknown }).message === "string"
  ) {
    const message = (error as { message: string }).message.trim();
    if (message !== "") return message;
  }
  return fallback;
}

export function createQuickCreateCheckpoint(
  generateKey?: () => string,
): QuickCreateCheckpoint {
  const nextKey = generateKey ?? defaultKey;
  return {
    companyId: null,
    companyName: null,
    positionId: null,
    positionRevision: null,
    jdId: null,
    jdSaved: false,
    keys: {
      company: nextKey(),
      position: nextKey(),
      jd: nextKey(),
    },
    submittedFingerprints: {},
  };
}

export function validateQuickCreateInput(
  input: QuickCreateInput,
  checkpoint: QuickCreateCheckpoint,
  permissions?: PermissionCollection,
  constraints?: QuickCreateConstraints,
): { step: QuickCreateStep; field: QuickCreateField; message: string } | null {
  if (permissions !== undefined && !canOpenQuickPosition(permissions)) {
    return {
      step: "position",
      field: "companyMode",
      message: "Bạn chưa có quyền tạo vị trí tuyển dụng.",
    };
  }
  if (
    permissions !== undefined &&
    input.companyMode === "new" &&
    !checkpoint.companyId &&
    !canCreateCompanyInQuickPosition(permissions)
  ) {
    return {
      step: "company",
      field: "companyMode",
      message: "Bạn chưa có quyền tạo công ty mới.",
    };
  }
  if (input.companyMode === "new" && !checkpoint.companyId) {
    const trimmedCompanyName = input.newCompanyName.trim();
    if (trimmedCompanyName === "") {
      return {
        step: "company",
        field: "companyName",
        message: "Vui lòng nhập tên công ty.",
      };
    }
    if (
      constraints?.companyNameMaxLength !== undefined &&
      constraints.companyNameMaxLength > 0 &&
      trimmedCompanyName.length > constraints.companyNameMaxLength
    ) {
      return {
        step: "company",
        field: "companyName",
        message: `Tên công ty tối đa ${String(constraints.companyNameMaxLength)} ký tự.`,
      };
    }
    const trimmedLocation = input.newCompanyLocation.trim();
    if (
      constraints?.companyLocationMaxLength !== undefined &&
      constraints.companyLocationMaxLength > 0 &&
      trimmedLocation.length > constraints.companyLocationMaxLength
    ) {
      return {
        step: "company",
        field: "companyLocation",
        message: `Địa điểm văn phòng tối đa ${String(constraints.companyLocationMaxLength)} ký tự.`,
      };
    }
  }
  if (
    input.companyMode === "existing" &&
    !checkpoint.companyId &&
    input.existingCompanyId.trim() === ""
  ) {
    return {
      step: "company",
      field: "existingCompany",
      message: "Vui lòng chọn công ty.",
    };
  }
  if (!checkpoint.positionId) {
    const trimmedTitle = input.title.trim();
    if (trimmedTitle === "") {
      return {
        step: "position",
        field: "title",
        message: "Vui lòng nhập tên vị trí tuyển dụng.",
      };
    }
    if (
      constraints?.titleMaxLength !== undefined &&
      constraints.titleMaxLength > 0 &&
      trimmedTitle.length > constraints.titleMaxLength
    ) {
      return {
        step: "position",
        field: "title",
        message: `Tên vị trí tuyển dụng tối đa ${String(constraints.titleMaxLength)} ký tự.`,
      };
    }
  }
  if (!checkpoint.jdSaved) {
    const trimmedDate = input.referenceDate.trim();
    if (trimmedDate !== "" && !isValidIsoDate(trimmedDate)) {
      return {
        step: "jd",
        field: "referenceDate",
        message: "Ngày tham chiếu cần đúng định dạng YYYY-MM-DD.",
      };
    }
    const trimmedJdContent = input.jdContent.trim();
    if (
      constraints?.jdContentMaxLength !== undefined &&
      constraints.jdContentMaxLength > 0 &&
      trimmedJdContent.length > constraints.jdContentMaxLength
    ) {
      return {
        step: "jd",
        field: "jdContent",
        message: `Nội dung mô tả công việc tối đa ${String(constraints.jdContentMaxLength)} ký tự.`,
      };
    }
    const trimmedJdSource = input.jdSource.trim();
    if (
      constraints?.jdSourceMaxLength !== undefined &&
      constraints.jdSourceMaxLength > 0 &&
      trimmedJdSource.length > constraints.jdSourceMaxLength
    ) {
      return {
        step: "jd",
        field: "jdSource",
        message: `Nguồn mô tả công việc tối đa ${String(constraints.jdSourceMaxLength)} ký tự.`,
      };
    }
  }
  return null;
}

function copyCheckpoint(
  checkpoint: QuickCreateCheckpoint,
): QuickCreateCheckpoint {
  return {
    ...checkpoint,
    keys: { ...checkpoint.keys },
    submittedFingerprints: { ...checkpoint.submittedFingerprints },
  };
}

/**
 * Runs the steps still open. `onCheckpoint` receives a copy of the checkpoint
 * as soon as each step completes (its key, submitted payload and created id),
 * so a caller can keep it even when the run outlives the screen that started it.
 */
export async function runQuickCreateFlow(
  input: QuickCreateInput,
  checkpoint: QuickCreateCheckpoint,
  transport: QuickCreateTransport,
  permissions?: PermissionCollection,
  constraints?: QuickCreateConstraints,
  generateKey?: () => string,
  onCheckpoint?: (checkpoint: QuickCreateCheckpoint) => void,
): Promise<QuickCreateOutcome> {
  let next: QuickCreateCheckpoint = copyCheckpoint(checkpoint);
  const reportStep = () => {
    onCheckpoint?.(copyCheckpoint(next));
  };

  const invalid = validateQuickCreateInput(
    input,
    next,
    permissions,
    constraints,
  );
  if (invalid) {
    return {
      ok: false,
      step: invalid.step,
      field: invalid.field,
      message: invalid.message,
      checkpoint: next,
    };
  }

  let companyId: string;
  let existingCompanyName: string | null = null;
  if (next.companyId) {
    companyId = next.companyId;
  } else if (input.companyMode === "existing") {
    companyId = input.existingCompanyId.trim();
    const trimmedExistingName = input.existingCompanyName?.trim() ?? "";
    existingCompanyName =
      trimmedExistingName !== "" ? trimmedExistingName : null;
  } else {
    const companyBody: QuickCreateCompanyBody = {
      name: input.newCompanyName.trim(),
      office_location: input.newCompanyLocation.trim() || null,
    };
    const preparedCompany = prepareStepIdempotencyKey(
      next,
      "company",
      companyBody,
      generateKey,
    );
    next = preparedCompany.checkpoint;
    try {
      const createdCompany = await transport.createCompany(
        companyBody,
        preparedCompany.key,
      );
      companyId = createdCompany.id;
      next.companyId = createdCompany.id;
      next.companyName = createdCompany.name;
    } catch (error: unknown) {
      return {
        ok: false,
        step: "company",
        message: readQuickCreateErrorMessage(
          error,
          "Chưa tạo được công ty. Kiểm tra thông tin và thử lại.",
        ),
        checkpoint: next,
      };
    }
    reportStep();
  }

  let positionId: string;
  let positionRevision: number;
  if (next.positionId && next.positionRevision !== null) {
    positionId = next.positionId;
    positionRevision = next.positionRevision;
    if (!next.companyId) next.companyId = companyId;
  } else {
    const positionBody: QuickCreatePositionBody = {
      title: input.title.trim(),
    };
    const preparedPosition = prepareStepIdempotencyKey(
      next,
      "position",
      { companyId, ...positionBody },
      generateKey,
    );
    next = preparedPosition.checkpoint;
    try {
      const createdPosition = await transport.createPosition(
        companyId,
        positionBody,
        preparedPosition.key,
      );
      positionId = createdPosition.id;
      positionRevision = createdPosition.revision;
      next.companyId = companyId;
      if (next.companyName === null && existingCompanyName !== null) {
        next.companyName = existingCompanyName;
      }
      next.positionId = createdPosition.id;
      next.positionRevision = createdPosition.revision;
    } catch (error: unknown) {
      return {
        ok: false,
        step: "position",
        message: readQuickCreateErrorMessage(
          error,
          QUICK_CREATE_POSITION_ERROR,
        ),
        checkpoint: next,
      };
    }
    reportStep();
  }

  const trimmedJd = input.jdContent.trim();
  const hasJd = next.jdSaved || trimmedJd !== "";

  if (!next.jdSaved && trimmedJd !== "") {
    const jdBody: QuickCreateJdBody = {
      expected_revision: positionRevision,
      previous_jd_id: null,
      content: trimmedJd,
      source: input.jdSource.trim() || DEFAULT_JD_SOURCE,
      reference_date: input.referenceDate.trim() || null,
      status: input.jdStatus,
    };
    const preparedJd = prepareStepIdempotencyKey(
      next,
      "jd",
      jdBody,
      generateKey,
    );
    next = preparedJd.checkpoint;
    try {
      const jdResult = await transport.createJd(
        companyId,
        positionId,
        jdBody,
        preparedJd.key,
      );
      const parsedJd = readJdResponse(jdResult);
      next.jdSaved = true;
      if (parsedJd.jdId !== null) {
        next.jdId = parsedJd.jdId;
      }
      if (parsedJd.positionRevision !== null) {
        next.positionRevision = parsedJd.positionRevision;
      }
    } catch (error: unknown) {
      return {
        ok: false,
        step: "jd",
        message: readQuickCreateErrorMessage(error, QUICK_CREATE_JD_ERROR),
        ...(error instanceof QuickCreateStaleError ? { stale: true } : {}),
        checkpoint: next,
      };
    }
    reportStep();
  }

  const resolvedCompanyName =
    next.companyName ??
    (input.companyMode === "new"
      ? input.newCompanyName.trim()
      : (input.existingCompanyName?.trim() ?? ""));

  return {
    ok: true,
    companyId,
    companyName: resolvedCompanyName,
    positionId,
    jdId: next.jdId,
    hasJd,
    jdStatus: hasJd ? input.jdStatus : "blank",
    checkpoint: next,
  };
}
