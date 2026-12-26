import { useCallback, useEffect, useId, useRef, useState } from "react";
import { QUICK_CREATE_JD_USAGE_RIGHT } from "./jd-source";
import { runQuickCreateFlow } from "./quick-create-flow";
import { canCreateCompanyInQuickPosition } from "./quick-create-handoff";
import {
  createQuickCreateCheckpoint,
  type QuickCreateCheckpoint,
  type QuickCreateConstraints,
  type QuickCreateField,
  type QuickCreateInput,
} from "./quick-create-validation";
import {
  afterPaint,
  dialogContains,
  focusQuickCreateErrorTarget,
  quickCreateOutcomeToCreated,
} from "./quick-create-focus";
import { createQuickCreateTransport } from "./quick-create-transport";
import {
  companyListAnnouncement,
  type QuickPositionCreated,
  type QuickPositionDialogProps,
  type QuickPositionDraft,
  type QuickPositionError,
  type QuickPositionFormContentProps,
} from "./quick-create-types";
import {
  useQuickCompanyList,
  useQuickPositionConstraints,
} from "./use-quick-company-list";

export function useQuickPositionDialog({
  session,
  permissions,
  defaultCompanyId = null,
  defaultCompany = null,
  constraints = null,
  checkpoint: checkpointProp,
  onCheckpointChange,
  draft = null,
  onDraftChange,
  onOpenChange,
  onPartialClose,
  onOpenCreatedCompany,
  onCreated,
  progressStore,
  returnFocusFallback,
}: Omit<QuickPositionDialogProps, "open">) {
  const idPrefix = useId();
  const titleId = `${idPrefix}-dialog-title`;
  const descriptionId = `${idPrefix}-dialog-description`;
  const contentRef = useRef<HTMLDivElement>(null);
  const companyInputRef = useRef<HTMLInputElement>(null);
  const newCompanyNameRef = useRef<HTMLInputElement>(null);
  const newCompanyLocationRef = useRef<HTMLInputElement>(null);
  const positionTitleRef = useRef<HTMLInputElement>(null);
  const jdContentRef = useRef<HTMLTextAreaElement>(null);
  const jdSourceRef = useRef<HTMLInputElement>(null);
  const jdUsageRightRef = useRef<HTMLInputElement>(null);
  const referenceDateRef = useRef<HTMLInputElement>(null);
  const advancedDetailsRef = useRef<HTMLDetailsElement>(null);
  const submitButtonRef = useRef<HTMLButtonElement>(null);
  const errorSummaryRef = useRef<HTMLDivElement>(null);
  const closeConfirmRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const skipRestoreFocusRef = useRef(false);
  const invokerRef = useRef<Element | null>(
    typeof document === "undefined" ? null : document.activeElement,
  );
  const returnFocusFallbackRef = useRef(returnFocusFallback);
  returnFocusFallbackRef.current = returnFocusFallback;
  const progressStoreRef = useRef(progressStore);
  progressStoreRef.current = progressStore;
  const mountedRef = useRef(true);
  const submittingRef = useRef(false);

  const canCreateCompany = canCreateCompanyInQuickPosition(permissions);
  const effectiveDefaultCompanyId = defaultCompany?.id ?? defaultCompanyId;
  const hasCompactCompany =
    defaultCompany !== null && defaultCompany.name.trim() !== "";

  const [localCheckpoint, setLocalCheckpoint] = useState<QuickCreateCheckpoint>(
    () => createQuickCreateCheckpoint(),
  );
  const checkpoint = checkpointProp ?? localCheckpoint;
  const companyStepLocked = checkpoint.companyId !== null;
  const updateCheckpoint = (next: QuickCreateCheckpoint) => {
    if (onCheckpointChange) {
      onCheckpointChange(next);
    } else {
      setLocalCheckpoint(next);
    }
  };

  const [companyChanging, setCompanyChanging] = useState(
    () =>
      defaultCompany === null ||
      defaultCompany.name.trim() === "" ||
      (draft !== null &&
        (draft.companyMode === "new" ||
          (draft.existingCompanyId !== "" &&
            draft.existingCompanyId !== defaultCompany.id))),
  );
  const [companyListOpen, setCompanyListOpenState] = useState(false);
  const companyListOpenRef = useRef(false);
  const setCompanyListOpen = useCallback((next: boolean) => {
    companyListOpenRef.current = next;
    setCompanyListOpenState(next);
  }, []);
  const closeCompanyList = useCallback(() => {
    setCompanyListOpen(false);
  }, [setCompanyListOpen]);

  const [newCompanyName, setNewCompanyName] = useState(
    draft?.newCompanyName ?? "",
  );
  const [newCompanyLocation, setNewCompanyLocation] = useState(
    draft?.newCompanyLocation ?? "",
  );
  const [title, setTitle] = useState(draft?.title ?? "");
  const [jdContent, setJdContent] = useState(draft?.jdContent ?? "");
  const [jdSource, setJdSource] = useState(draft?.jdSource ?? "");
  const [jdUsageRight, setJdUsageRight] = useState(
    draft?.jdUsageRight ?? QUICK_CREATE_JD_USAGE_RIGHT,
  );
  const [referenceDate, setReferenceDate] = useState(
    draft?.referenceDate ?? "",
  );

  const [pending, setPending] = useState(false);
  const [error, setError] = useState<QuickPositionError | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [closeConfirmVisible, setCloseConfirmVisible] = useState(false);
  const [successAnnouncement, setSuccessAnnouncement] = useState("");

  const skipListLoad = hasCompactCompany && !companyChanging;
  const companyList = useQuickCompanyList({
    session,
    defaultCompanyId: effectiveDefaultCompanyId,
    defaultCompany,
    skipListLoad,
    canCreateCompany,
    companyStepLocked,
    draft,
    pending,
    mountedRef,
  });

  const constraintsCompanyId =
    (effectiveDefaultCompanyId !== null &&
    effectiveDefaultCompanyId.trim() !== ""
      ? effectiveDefaultCompanyId
      : null) ??
    (companyList.existingCompanyId.trim() !== ""
      ? companyList.existingCompanyId
      : null) ??
    companyList.companies[0]?.id ??
    null;
  const effectiveConstraints = useQuickPositionConstraints(
    session,
    constraints,
    constraintsCompanyId,
  );

  const hasPartialCreation =
    checkpoint.companyId !== null || checkpoint.positionId !== null;
  const effectiveCompanyMode: "existing" | "new" =
    canCreateCompany || checkpoint.companyId !== null
      ? companyList.companyMode
      : "existing";
  const compactCompanyMode =
    !companyStepLocked &&
    effectiveCompanyMode === "existing" &&
    !companyList.savedCompanyUnavailable &&
    defaultCompany !== null &&
    defaultCompany.name.trim() !== "" &&
    !companyChanging &&
    companyList.existingCompanyId === defaultCompany.id;
  const searchHasNoMatches =
    effectiveCompanyMode === "existing" &&
    checkpoint.companyId === null &&
    !compactCompanyMode &&
    !companyList.listStale &&
    companyList.companiesError === null &&
    companyList.debouncedCompanySearch.trim() !== "" &&
    companyList.companies.length === 0;
  const selectedCompanyName =
    companyList.companies.find(
      (item) => item.id === companyList.existingCompanyId,
    )?.name ??
    (companyList.selectedCompanyOption !== null &&
    companyList.selectedCompanyOption.id === companyList.existingCompanyId
      ? companyList.selectedCompanyOption.name
      : undefined) ??
    (defaultCompany !== null &&
    defaultCompany.id === companyList.existingCompanyId
      ? defaultCompany.name
      : "");

  const restoreFocusOnClose = useCallback(() => {
    if (skipRestoreFocusRef.current) return;
    const invoker = invokerRef.current;
    const target =
      invoker instanceof HTMLElement &&
      invoker !== document.body &&
      invoker.isConnected
        ? invoker
        : (returnFocusFallbackRef.current?.() ?? null);
    target?.focus();
  }, []);

  // Keep parent draft synchronized so closing and reopening after partial creation preserves inputs.
  useEffect(() => {
    if (!onDraftChange) return;
    onDraftChange({
      companyMode: companyList.companyMode,
      existingCompanyId:
        companyList.unavailableCompanyId ?? companyList.existingCompanyId,
      newCompanyName,
      newCompanyLocation,
      title,
      jdContent,
      jdSource,
      jdUsageRight,
      referenceDate,
    });
  }, [
    onDraftChange,
    companyList.companyMode,
    companyList.existingCompanyId,
    companyList.unavailableCompanyId,
    newCompanyName,
    newCompanyLocation,
    title,
    jdContent,
    jdSource,
    jdUsageRight,
    referenceDate,
  ]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (submittingRef.current) progressStoreRef.current?.leftRunning();
      restoreFocusOnClose();
    };
  }, [restoreFocusOnClose]);

  // Keep focus inside the dialog when the company list swaps its active control.
  useEffect(() => {
    const dialog = contentRef.current;
    if (!dialog) return;
    const active = document.activeElement;
    // Radix puts focus on the dialog box itself when the focused control goes away.
    if (
      active !== null &&
      active !== document.body &&
      active !== dialog &&
      dialogContains(dialog, active)
    )
      return;
    const target = companyStepLocked
      ? positionTitleRef.current
      : effectiveCompanyMode === "new"
        ? newCompanyNameRef.current
        : compactCompanyMode
          ? positionTitleRef.current
          : companyInputRef.current;
    target?.focus();
    if (!dialogContains(dialog, document.activeElement)) {
      titleRef.current?.focus();
    }
  }, [
    companyList.companiesError,
    companyList.companiesLoading,
    effectiveCompanyMode,
    companyStepLocked,
    compactCompanyMode,
  ]);

  const mergedConstraints: QuickCreateConstraints = {
    companyNameMaxLength: companyList.companyConstraints?.name_characters,
    companyLocationMaxLength:
      companyList.companyConstraints?.location_characters,
    titleMaxLength: effectiveConstraints?.title_characters,
    jdContentMaxLength: effectiveConstraints?.jd_content_characters,
    jdSourceMaxLength: effectiveConstraints?.jd_source_characters,
    jdUsageRightMaxLength: effectiveConstraints?.rubric_text_characters,
  };

  function focusErrorTarget(
    field: QuickCreateField | undefined,
    nextCheckpoint: QuickCreateCheckpoint,
  ) {
    if (field === "referenceDate" || field === "jdSource") {
      setAdvancedOpen(true);
      if (advancedDetailsRef.current) {
        advancedDetailsRef.current.open = true;
      }
    }
    if (field === "existingCompany" && !companyChanging) {
      setCompanyChanging(true);
    }
    focusQuickCreateErrorTarget({
      field,
      nextCheckpoint,
      effectiveCompanyMode,
      refs: {
        mountedRef,
        companyInputRef,
        newCompanyNameRef,
        newCompanyLocationRef,
        positionTitleRef,
        jdContentRef,
        jdSourceRef,
        jdUsageRightRef,
        referenceDateRef,
        advancedDetailsRef,
        errorSummaryRef,
      },
    });
  }

  async function handleSubmit() {
    if (pending || submittingRef.current || searchHasNoMatches) return;
    submittingRef.current = true;
    setCompanyListOpen(false);
    (
      submitButtonRef.current ??
      contentRef.current?.querySelector<HTMLButtonElement>(
        'button[type="submit"]',
      )
    )?.focus();
    setPending(true);
    setError(null);
    setCloseConfirmVisible(false);
    setSuccessAnnouncement("");

    const ticket = session.ticket();
    const chosenCompanyName = selectedCompanyName || undefined;
    const transport = createQuickCreateTransport(session);

    const submittedInput: QuickCreateInput = {
      companyMode: effectiveCompanyMode,
      existingCompanyId: companyList.existingCompanyId,
      existingCompanyName: chosenCompanyName,
      newCompanyName,
      newCompanyLocation,
      title,
      jdContent,
      jdSource,
      jdUsageRight,
      referenceDate,
    };

    const submittedDraft: QuickPositionDraft = {
      companyMode: companyList.companyMode,
      existingCompanyId:
        companyList.unavailableCompanyId ?? companyList.existingCompanyId,
      newCompanyName,
      newCompanyLocation,
      title,
      jdContent,
      jdSource,
      jdUsageRight,
      referenceDate,
    };
    const keepProgress = (next: QuickCreateCheckpoint) => {
      if (!session.isCurrent(ticket)) return;
      progressStore?.keep({ checkpoint: next, draft: submittedDraft });
    };
    let settleRun: (created: QuickPositionCreated | null) => void = () => {};
    progressStore?.track(
      new Promise<QuickPositionCreated | null>((resolve) => {
        settleRun = resolve;
      }),
    );

    try {
      const outcome = await runQuickCreateFlow(
        submittedInput,
        checkpoint,
        transport,
        permissions,
        mergedConstraints,
        undefined,
        keepProgress,
      );
      if (!session.isCurrent(ticket)) return;
      const created = quickCreateOutcomeToCreated(
        outcome,
        submittedInput,
        effectiveCompanyMode === "new"
          ? newCompanyName.trim()
          : selectedCompanyName,
      );

      if (created !== null) {
        progressStore?.keep(null);
      } else {
        keepProgress(outcome.checkpoint);
      }
      if (!mountedRef.current) {
        if (created !== null) progressStore?.createdAway(created);
        else if (!outcome.ok) progressStore?.failedAway(outcome.message);
        settleRun(created);
        return;
      }
      settleRun(created);
      updateCheckpoint(outcome.checkpoint);
      if (created !== null) {
        setSuccessAnnouncement("Đã tạo vị trí thành công.");
        skipRestoreFocusRef.current = true;
        onDraftChange?.(null);
        onCreated(created);
      } else if (!outcome.ok) {
        setError({
          step: outcome.step,
          field: outcome.field,
          message: outcome.message,
          stale: outcome.stale,
        });
        if (outcome.field === "referenceDate" || outcome.field === "jdSource") {
          setAdvancedOpen(true);
          if (advancedDetailsRef.current) {
            advancedDetailsRef.current.open = true;
          }
        }
        focusErrorTarget(outcome.field, outcome.checkpoint);
      }
    } finally {
      settleRun(null);
      submittingRef.current = false;
      if (mountedRef.current && session.isCurrent(ticket)) {
        setPending(false);
      }
    }
  }

  function handleRequestClose() {
    if (pending) return;
    setCompanyListOpen(false);
    if (hasPartialCreation) {
      setCloseConfirmVisible(true);
      afterPaint(() => {
        closeConfirmRef.current?.focus();
      });
      return;
    }
    onOpenChange(false);
  }

  function handleConfirmPartialClose() {
    if (pending) return;
    setCloseConfirmVisible(false);
    if (onPartialClose) {
      onPartialClose(checkpoint);
    } else {
      onOpenChange(false);
    }
  }

  function handleResetDraft() {
    if (pending) return;
    const fresh = createQuickCreateCheckpoint();
    updateCheckpoint(fresh);
    setError(null);
    setCloseConfirmVisible(false);
    setSuccessAnnouncement("");
    setNewCompanyName("");
    setNewCompanyLocation("");
    setTitle("");
    setJdContent("");
    setJdSource("");
    setJdUsageRight(QUICK_CREATE_JD_USAGE_RIGHT);
    setReferenceDate("");
    setAdvancedOpen(false);
    setCompanyListOpen(false);
    setCompanyChanging(!hasCompactCompany);
    companyList.resetCompanySelection();
    onDraftChange?.(null);
    afterPaint(() => {
      if (!mountedRef.current) return;
      titleRef.current?.focus();
    });
  }

  function handleOpenCreatedPosition() {
    if (pending || !checkpoint.companyId || !checkpoint.positionId) return;
    skipRestoreFocusRef.current = true;
    onDraftChange?.(null);
    onCreated({
      companyId: checkpoint.companyId,
      companyName:
        checkpoint.companyName ??
        companyList.companies.find((item) => item.id === checkpoint.companyId)
          ?.name ??
        (defaultCompany?.id === checkpoint.companyId
          ? defaultCompany.name
          : undefined) ??
        newCompanyName.trim(),
      positionId: checkpoint.positionId,
      jdId: checkpoint.jdId,
      sourceId: checkpoint.sourceId,
      hasJd: checkpoint.jdSaved,
      sourceSaved: checkpoint.sourceSaved,
      sourceFailure: null,
    });
  }

  function handleStartChangeCompany() {
    if (pending) return;
    setCompanyChanging(true);
    setCompanyListOpen(true);
    afterPaint(() => {
      if (!mountedRef.current) return;
      companyInputRef.current?.focus();
    });
  }

  const statusAnnouncement = pending
    ? "Đang lưu thông tin vị trí..."
    : successAnnouncement !== ""
      ? successAnnouncement
      : companyStepLocked || compactCompanyMode
        ? ""
        : companyListAnnouncement({
            mode: effectiveCompanyMode,
            loading: companyList.companiesLoading,
            loadingMore: companyList.loadingMoreCompanies,
            error: companyList.companiesError,
            savedCompanyGone:
              companyList.savedCompanyUnavailable &&
              companyList.announceUnavailableCompany,
            listOpen: companyListOpen,
            search: companyList.companySearch,
            count: companyList.companies.length,
            nextAfter: companyList.companiesNextAfter,
          });

  const formProps: QuickPositionFormContentProps = {
    titleId,
    descriptionId,
    canCreateCompany,
    companies: companyList.companies,
    companiesLoading: companyList.companiesLoading,
    companyListStale: companyList.listStale,
    companiesError: companyList.companiesError,
    companySearch: companyList.companySearch,
    searchHasNoMatches,
    companiesNextAfter: companyList.companiesNextAfter,
    loadingMoreCompanies: companyList.loadingMoreCompanies,
    loadMoreError: companyList.loadMoreError,
    savedCompanyUnavailable: companyList.savedCompanyUnavailable,
    defaultCompanyId: effectiveDefaultCompanyId,
    defaultCompany,
    compactCompanyMode,
    companyListOpen,
    selectedCompanyName,
    companyMode: effectiveCompanyMode,
    existingCompanyId: companyList.existingCompanyId,
    newCompanyName,
    newCompanyLocation,
    title,
    jdContent,
    jdSource,
    jdUsageRight,
    referenceDate,
    checkpoint,
    pending,
    error,
    advancedOpen,
    closeConfirmVisible,
    statusAnnouncement,
    constraints: mergedConstraints,
    companyInputRef,
    newCompanyNameRef,
    newCompanyLocationRef,
    positionTitleRef,
    jdContentRef,
    jdSourceRef,
    jdUsageRightRef,
    referenceDateRef,
    advancedDetailsRef,
    submitButtonRef,
    errorSummaryRef,
    closeConfirmRef,
    titleRef,
    onSubmit: () => {
      void handleSubmit();
    },
    onRequestClose: handleRequestClose,
    onConfirmPartialClose: handleConfirmPartialClose,
    onCancelPartialClose: () => {
      setCloseConfirmVisible(false);
    },
    onResetDraft: handleResetDraft,
    onOpenCreatedCompany: (targetCompanyId) => {
      skipRestoreFocusRef.current = true;
      onOpenCreatedCompany?.(targetCompanyId);
    },
    onOpenCreatedPosition: handleOpenCreatedPosition,
    onStartChangeCompany: handleStartChangeCompany,
    onCompanyListOpenChange: setCompanyListOpen,
    onCompanySearchChange: (value) => {
      companyList.setCompanySearch(value);
      if (value !== "") companyList.selectExistingCompany("");
      if (error?.step === "company") setError(null);
    },
    onClearCompanySearch: () => {
      companyList.clearSearch();
      if (error?.step === "company") setError(null);
    },
    onLoadMoreCompanies: () => {
      void companyList.handleLoadMoreCompanies();
    },
    onRetryCompanies: companyList.retryCompanies,
    onUseDefaultCompany: companyList.useDefaultCompany,
    onCompanyModeChange: (mode) => {
      setCompanyListOpen(false);
      companyList.changeMode(mode);
      if (error?.step === "company") setError(null);
    },
    onExistingCompanyIdChange: (value) => {
      companyList.selectExistingCompany(value);
      if (error?.step === "company") setError(null);
    },
    onNewCompanyNameChange: (value) => {
      setNewCompanyName(value);
      if (error?.step === "company") setError(null);
    },
    onNewCompanyLocationChange: (value) => {
      setNewCompanyLocation(value);
      if (error?.step === "company") setError(null);
    },
    onTitleChange: (value) => {
      setTitle(value);
      if (error?.step === "position") setError(null);
    },
    onJdContentChange: (value) => {
      setJdContent(value);
      if (
        error?.step === "jd" &&
        (!checkpoint.positionId || error.field === "jdContent")
      ) {
        setError(null);
      }
    },
    onJdSourceChange: (value) => {
      setJdSource(value);
      if (
        error?.step === "jd" &&
        (!checkpoint.positionId || error.field === "jdSource")
      ) {
        setError(null);
      }
    },
    onJdUsageRightChange: (value) => {
      setJdUsageRight(value);
      if (error?.step === "source") {
        setError(null);
      }
    },
    onReferenceDateChange: (value) => {
      setReferenceDate(value);
      if (
        error?.step === "jd" &&
        (!checkpoint.positionId || error.field === "referenceDate")
      ) {
        setError(null);
      }
    },
    onAdvancedOpenChange: setAdvancedOpen,
  };

  return {
    titleId,
    descriptionId,
    contentRef,
    companyListOpenRef,
    closeCompanyList,
    handleRequestClose,
    restoreFocusOnClose,
    formProps,
  };
}
