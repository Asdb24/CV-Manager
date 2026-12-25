import { sourceDraftFromJd } from "./jd-source";
import {
  QuickCreateStaleError,
  readQuickCreateErrorMessage,
  type PermissionCollection,
} from "./quick-create-handoff";
import {
  DEFAULT_JD_SOURCE,
  QUICK_CREATE_JD_ERROR,
  QUICK_CREATE_POSITION_ERROR,
  QUICK_CREATE_SOURCE_ERROR,
  prepareStepIdempotencyKey,
  validateQuickCreateInput,
  type QuickCreateCheckpoint,
  type QuickCreateCompanyBody,
  type QuickCreateConstraints,
  type QuickCreateInput,
  type QuickCreateJdBody,
  type QuickCreateOutcome,
  type QuickCreatePositionBody,
  type QuickCreateSourceBody,
  type QuickCreateTransport,
} from "./quick-create-validation";

export {
  QUICK_POSITION_HANDOFF_TTL_MS,
  QuickCreateApiError,
  QuickCreateStaleError,
  canCreateCompanyInQuickPosition,
  canOpenQuickPosition,
  clearQuickPositionHandoff,
  consumeQuickPositionHandoff,
  isQuickCreateStaleFailure,
  readQuickCreateErrorMessage,
  saveQuickPositionHandoff,
  type PermissionCollection,
  type QuickPositionHandoff,
} from "./quick-create-handoff";

export {
  DEFAULT_JD_SOURCE,
  QUICK_CREATE_JD_ERROR,
  QUICK_CREATE_POSITION_ERROR,
  QUICK_CREATE_SOURCE_ERROR,
  createQuickCreateCheckpoint,
  prepareStepIdempotencyKey,
  validateQuickCreateInput,
  type QuickCreateCheckpoint,
  type QuickCreateCompanyBody,
  type QuickCreateConstraints,
  type QuickCreateField,
  type QuickCreateInput,
  type QuickCreateJdBody,
  type QuickCreateOutcome,
  type QuickCreatePositionBody,
  type QuickCreateSourceBody,
  type QuickCreateStep,
  type QuickCreateTransport,
} from "./quick-create-validation";

function readJdResponse(value: unknown): {
  jdId: string | null;
  jdVersion: number | null;
  jdSource: string | null;
  positionRevision: number | null;
} {
  if (typeof value !== "object" || value === null) {
    return {
      jdId: null,
      jdVersion: null,
      jdSource: null,
      positionRevision: null,
    };
  }
  const record = value as {
    jdId?: unknown;
    positionRevision?: unknown;
    jd?: unknown;
    position?: unknown;
  };
  let jdId: string | null = null;
  let jdVersion: number | null = null;
  let jdSource: string | null = null;
  if (typeof record.jdId === "string" && record.jdId.trim() !== "") {
    jdId = record.jdId.trim();
  }
  if (typeof record.jd === "object" && record.jd !== null) {
    const jdObj = record.jd as {
      id?: unknown;
      version?: unknown;
      source?: unknown;
    };
    if (jdId === null && typeof jdObj.id === "string") {
      const nestedId = jdObj.id.trim();
      if (nestedId !== "") jdId = nestedId;
    }
    if (
      typeof jdObj.version === "number" &&
      Number.isInteger(jdObj.version) &&
      jdObj.version >= 1
    ) {
      jdVersion = jdObj.version;
    }
    if (typeof jdObj.source === "string" && jdObj.source.trim() !== "") {
      jdSource = jdObj.source.trim();
    }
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

  return { jdId, jdVersion, jdSource, positionRevision };
}

function readSourceResponse(value: unknown): {
  sourceId: string | null;
  positionRevision: number | null;
} {
  if (typeof value !== "object" || value === null) {
    return { sourceId: null, positionRevision: null };
  }
  const record = value as {
    sourceId?: unknown;
    positionRevision?: unknown;
    position_revision?: unknown;
    source?: unknown;
  };
  let sourceId: string | null = null;
  if (typeof record.sourceId === "string" && record.sourceId.trim() !== "") {
    sourceId = record.sourceId.trim();
  } else if (
    typeof record.source === "object" &&
    record.source !== null &&
    "id" in record.source &&
    typeof (record.source as { id?: unknown }).id === "string"
  ) {
    const nestedId = (record.source as { id: string }).id.trim();
    if (nestedId !== "") sourceId = nestedId;
  }

  let positionRevision: number | null = null;
  if (
    typeof record.position_revision === "number" &&
    Number.isInteger(record.position_revision)
  ) {
    positionRevision = record.position_revision;
  } else if (
    typeof record.positionRevision === "number" &&
    Number.isInteger(record.positionRevision)
  ) {
    positionRevision = record.positionRevision;
  }

  return { sourceId, positionRevision };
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
 * Runs the steps still open (company -> position -> approved JD -> approved source).
 * `onCheckpoint` receives a copy of the checkpoint as soon as each step completes,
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
      status: "approved",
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
      next.jdVersion = parsedJd.jdVersion ?? 1;
      next.jdSource = parsedJd.jdSource ?? jdBody.source;
      if (parsedJd.jdId !== null) {
        next.jdId = parsedJd.jdId;
      }
      if (parsedJd.positionRevision !== null) {
        positionRevision = parsedJd.positionRevision;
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

  if (hasJd && next.jdSaved && !next.sourceSaved) {
    const derivedSource = sourceDraftFromJd(
      {
        version: next.jdVersion ?? 1,
        source: next.jdSource ?? (input.jdSource.trim() || DEFAULT_JD_SOURCE),
      },
      input.jdUsageRight,
    );
    const sourceBody: QuickCreateSourceBody = {
      expected_revision: positionRevision,
      previous_id: null,
      ...derivedSource,
      status: "approved",
    };
    const preparedSource = prepareStepIdempotencyKey(
      next,
      "source",
      sourceBody,
      generateKey,
    );
    next = preparedSource.checkpoint;
    try {
      const sourceResult = await transport.createSource(
        companyId,
        positionId,
        sourceBody,
        preparedSource.key,
      );
      const parsedSource = readSourceResponse(sourceResult);
      next.sourceSaved = true;
      if (parsedSource.sourceId !== null) {
        next.sourceId = parsedSource.sourceId;
      }
      if (parsedSource.positionRevision !== null) {
        positionRevision = parsedSource.positionRevision;
        next.positionRevision = parsedSource.positionRevision;
      }
    } catch (error: unknown) {
      return {
        ok: false,
        step: "source",
        message: readQuickCreateErrorMessage(error, QUICK_CREATE_SOURCE_ERROR),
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
    sourceId: next.sourceId,
    hasJd,
    sourceSaved: next.sourceSaved,
    checkpoint: next,
  };
}
