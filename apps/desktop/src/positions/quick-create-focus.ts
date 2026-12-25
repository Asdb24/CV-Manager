import type { RefObject } from "react";
import type {
  QuickCreateCheckpoint,
  QuickCreateField,
  QuickCreateInput,
  QuickCreateOutcome,
} from "./quick-create-validation";
import type { QuickPositionCreated } from "./quick-create-types";

export function afterPaint(fn: () => void): void {
  if (typeof requestAnimationFrame === "function") {
    requestAnimationFrame(fn);
  } else {
    fn();
  }
}

export function dialogContains(
  dialog: HTMLDivElement,
  node: Element | null,
): boolean {
  return (
    node !== null &&
    typeof dialog.contains === "function" &&
    dialog.contains(node)
  );
}

/**
 * Converts a quick-create outcome into a QuickPositionCreated result when the
 * position exists (full success, or steps 1–3 succeeded and only step 4 failed).
 */
export function quickCreateOutcomeToCreated(
  outcome: QuickCreateOutcome,
  submittedInput: QuickCreateInput,
  fallbackCompanyName: string,
): QuickPositionCreated | null {
  if (outcome.ok) {
    return {
      companyId: outcome.companyId,
      companyName: outcome.companyName,
      positionId: outcome.positionId,
      jdId: outcome.jdId,
      sourceId: outcome.sourceId,
      hasJd: outcome.hasJd,
      sourceSaved: outcome.sourceSaved,
      sourceFailure: null,
    };
  }
  if (
    outcome.step === "source" &&
    outcome.status !== 422 &&
    outcome.field === undefined &&
    outcome.checkpoint.companyId !== null &&
    outcome.checkpoint.positionId !== null &&
    outcome.checkpoint.jdSaved
  ) {
    return {
      companyId: outcome.checkpoint.companyId,
      companyName: outcome.checkpoint.companyName ?? fallbackCompanyName,
      positionId: outcome.checkpoint.positionId,
      jdId: outcome.checkpoint.jdId,
      sourceId: null,
      hasJd: true,
      sourceSaved: false,
      sourceFailure: {
        message: outcome.message,
        checkpoint: outcome.checkpoint,
        input: submittedInput,
      },
    };
  }
  return null;
}

export interface QuickCreateFocusRefs {
  mountedRef: RefObject<boolean>;
  companyInputRef: RefObject<HTMLInputElement | null>;
  newCompanyNameRef: RefObject<HTMLInputElement | null>;
  newCompanyLocationRef: RefObject<HTMLInputElement | null>;
  positionTitleRef: RefObject<HTMLInputElement | null>;
  jdContentRef: RefObject<HTMLTextAreaElement | null>;
  jdSourceRef: RefObject<HTMLInputElement | null>;
  jdUsageRightRef: RefObject<HTMLInputElement | null>;
  referenceDateRef: RefObject<HTMLInputElement | null>;
  advancedDetailsRef: RefObject<HTMLDetailsElement | null>;
  errorSummaryRef: RefObject<HTMLDivElement | null>;
}

export function focusQuickCreateErrorTarget({
  field,
  nextCheckpoint,
  effectiveCompanyMode,
  refs,
}: {
  field: QuickCreateField | undefined;
  nextCheckpoint: QuickCreateCheckpoint;
  effectiveCompanyMode: "existing" | "new";
  refs: QuickCreateFocusRefs;
}): void {
  afterPaint(() => {
    if (!refs.mountedRef.current) return;
    if (
      field === "companyLocation" &&
      nextCheckpoint.companyId === null &&
      effectiveCompanyMode === "new"
    ) {
      refs.newCompanyLocationRef.current?.focus();
      return;
    }
    if (
      field === "companyName" &&
      nextCheckpoint.companyId === null &&
      effectiveCompanyMode === "new"
    ) {
      refs.newCompanyNameRef.current?.focus();
      return;
    }
    if (
      field === "existingCompany" &&
      nextCheckpoint.companyId === null &&
      effectiveCompanyMode === "existing"
    ) {
      if (
        refs.companyInputRef.current &&
        !refs.companyInputRef.current.disabled
      ) {
        refs.companyInputRef.current.focus();
        return;
      }
    }
    if (field === "title" && nextCheckpoint.positionId === null) {
      if (
        refs.positionTitleRef.current &&
        !refs.positionTitleRef.current.disabled
      ) {
        refs.positionTitleRef.current.focus();
        return;
      }
    }
    if (field === "referenceDate" && !nextCheckpoint.jdSaved) {
      if (refs.advancedDetailsRef.current) {
        refs.advancedDetailsRef.current.open = true;
      }
      if (
        refs.referenceDateRef.current &&
        !refs.referenceDateRef.current.disabled
      ) {
        refs.referenceDateRef.current.focus();
        return;
      }
    }
    if (field === "jdSource" && !nextCheckpoint.jdSaved) {
      if (refs.advancedDetailsRef.current) {
        refs.advancedDetailsRef.current.open = true;
      }
      if (refs.jdSourceRef.current && !refs.jdSourceRef.current.disabled) {
        refs.jdSourceRef.current.focus();
        return;
      }
    }
    if (field === "jdContent" && !nextCheckpoint.jdSaved) {
      if (refs.jdContentRef.current && !refs.jdContentRef.current.disabled) {
        refs.jdContentRef.current.focus();
        return;
      }
    }
    if (field === "jdUsageRight" && !nextCheckpoint.sourceSaved) {
      if (
        refs.jdUsageRightRef.current &&
        !refs.jdUsageRightRef.current.disabled
      ) {
        refs.jdUsageRightRef.current.focus();
        return;
      }
    }
    refs.errorSummaryRef.current?.focus();
  });
}
