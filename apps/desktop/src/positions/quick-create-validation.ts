import { jdLengthProblem } from "./jd-source";
import type { CompanyCreate } from "@cv/api-client/company";
import {
  canCreateCompanyInQuickPosition,
  canOpenQuickPosition,
  type PermissionCollection,
} from "./quick-create-handoff";

export const QUICK_CREATE_POSITION_ERROR =
  "Chưa tạo được vị trí tuyển dụng. Bấm thử lại để tiếp tục.";

export const QUICK_CREATE_JD_ERROR =
  "Đã tạo vị trí, nhưng chưa lưu được mô tả công việc.";

export const QUICK_CREATE_SOURCE_INCOMPLETE_TITLE =
  "Đã tạo vị trí và duyệt mô tả công việc, nhưng chưa ghi được nguồn";

export const QUICK_CREATE_SOURCE_ERROR = `${QUICK_CREATE_SOURCE_INCOMPLETE_TITLE}.`;

export function partialQuickCreateStatus(
  checkpoint: Pick<
    QuickCreateCheckpoint,
    "companyId" | "positionId" | "jdSaved" | "sourceSaved"
  >,
): string {
  if (
    checkpoint.positionId !== null &&
    checkpoint.jdSaved &&
    !checkpoint.sourceSaved
  ) {
    return "Vị trí và JD đã lưu nhưng chưa ghi nguồn.";
  }
  if (checkpoint.positionId !== null && !checkpoint.jdSaved) {
    return "Vị trí đã tạo nhưng chưa lưu JD.";
  }
  if (checkpoint.companyId !== null && checkpoint.positionId === null) {
    return "Công ty đã tạo nhưng chưa tạo vị trí.";
  }
  return "";
}

// resources.rubric_text_characters of the shipped configuration; used before position
// constraints are loaded so step 4 never fails validation after steps 1–3 succeed.
export const DEFAULT_RUBRIC_TEXT_CHARACTERS = 4000;

const FORBIDDEN_SOURCE_CHAR = /(?![\n\t])[\p{Cc}\p{Cf}\p{Cs}]/u;

export type QuickCreateStep = "company" | "position" | "jd" | "source";

export type QuickCreateField =
  | "companyMode"
  | "existingCompany"
  | "companyName"
  | "companyLocation"
  | "title"
  | "jdContent"
  | "jdSource"
  | "jdUsageRight"
  | "referenceDate";

export type QuickCreateConstraints = {
  companyNameMaxLength?: number | undefined;
  companyLocationMaxLength?: number | undefined;
  titleMaxLength?: number | undefined;
  jdContentMaxLength?: number | undefined;
  jdSourceMaxLength?: number | undefined;
  jdUsageRightMaxLength?: number | undefined;
};

export type QuickCreateCheckpoint = {
  companyId: string | null;
  companyName: string | null;
  positionId: string | null;
  positionRevision: number | null;
  jdId: string | null;
  jdVersion: number | null;
  jdSource: string | null;
  jdSaved: boolean;
  sourceId: string | null;
  sourceSaved: boolean;
  keys: {
    company: string;
    position: string;
    jd: string;
    source: string;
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
  jdUsageRight: string;
  referenceDate: string;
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
  status: "approved";
};

export type QuickCreateSourceBody = {
  expected_revision: number;
  previous_id: null;
  title: string;
  content: string;
  provenance: string;
  license: string;
  status: "approved";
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
  createSource: (
    companyId: string,
    positionId: string,
    body: QuickCreateSourceBody,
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
      sourceId: string | null;
      hasJd: boolean;
      sourceSaved: boolean;
      checkpoint: QuickCreateCheckpoint;
    }
  | {
      ok: false;
      step: QuickCreateStep;
      field?: QuickCreateField | undefined;
      message: string;
      status?: number | undefined;
      /** The created position can no longer take this step: retrying cannot succeed. */
      stale?: boolean | undefined;
      checkpoint: QuickCreateCheckpoint;
    };

let fallbackCounter = 0;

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
    jdVersion: null,
    jdSource: null,
    jdSaved: false,
    sourceId: null,
    sourceSaved: false,
    keys: {
      company: nextKey(),
      position: nextKey(),
      jd: nextKey(),
      source: nextKey(),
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
  const trimmedJdContent = input.jdContent.trim();
  if (!checkpoint.jdSaved) {
    const trimmedDate = input.referenceDate.trim();
    if (trimmedDate !== "" && !isValidIsoDate(trimmedDate)) {
      return {
        step: "jd",
        field: "referenceDate",
        message: "Ngày tham chiếu cần đúng định dạng YYYY-MM-DD.",
      };
    }
    const lengthProblem = jdLengthProblem(
      trimmedJdContent,
      constraints?.jdContentMaxLength,
    );
    if (lengthProblem !== null) {
      return { step: "jd", field: "jdContent", message: lengthProblem };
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
  const hasJd = checkpoint.jdSaved || trimmedJdContent !== "";
  if (hasJd && !checkpoint.sourceSaved) {
    const trimmedUsageRight = input.jdUsageRight.trim();
    if (trimmedUsageRight === "") {
      return {
        step: "source",
        field: "jdUsageRight",
        message: "Vui lòng nhập quyền sử dụng JD.",
      };
    }
    const usageRightMaxLength =
      constraints?.jdUsageRightMaxLength !== undefined &&
      constraints.jdUsageRightMaxLength > 0
        ? constraints.jdUsageRightMaxLength
        : DEFAULT_RUBRIC_TEXT_CHARACTERS;
    if (trimmedUsageRight.length > usageRightMaxLength) {
      return {
        step: "source",
        field: "jdUsageRight",
        message: `Quyền sử dụng JD tối đa ${String(usageRightMaxLength)} ký tự.`,
      };
    }
    if (FORBIDDEN_SOURCE_CHAR.test(input.jdUsageRight)) {
      return {
        step: "source",
        field: "jdUsageRight",
        message: "Quyền sử dụng JD có ký tự ẩn không hợp lệ. Xóa rồi nhập lại.",
      };
    }
  }
  return null;
}
