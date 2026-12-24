import { useCallback, useEffect, useId, useRef, useState } from "react";
import { CompanyRepository } from "@cv/api-client/company";
import {
  canCreateCompanyInQuickPosition,
  createQuickCreateCheckpoint,
  isQuickCreateStaleFailure,
  QUICK_CREATE_JD_ERROR,
  QUICK_CREATE_POSITION_ERROR,
  QuickCreateApiError,
  QuickCreateStaleError,
  readQuickCreateErrorMessage,
  runQuickCreateFlow,
  type QuickCreateCheckpoint,
  type QuickCreateConstraints,
  type QuickCreateField,
  type QuickCreateTransport,
} from "./quick-create-flow";
import {
  SAVED_COMPANY_UNAVAILABLE_ANNOUNCEMENT,
  type QuickPositionCreated,
  type QuickPositionDialogProps,
  type QuickPositionDraft,
  type QuickPositionError,
  type QuickPositionFormContentProps,
} from "./quick-create-types";
import { useQuickCompanyList } from "./use-quick-company-list";

export function useQuickPositionDialog({
  session,
  permissions,
  defaultCompanyId = null,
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
  const companySelectRef = useRef<HTMLButtonElement>(null);
  const newCompanyNameRef = useRef<HTMLInputElement>(null);
  const newCompanyLocationRef = useRef<HTMLInputElement>(null);
  const positionTitleRef = useRef<HTMLInputElement>(null);
  const jdContentRef = useRef<HTMLTextAreaElement>(null);
  const jdSourceRef = useRef<HTMLInputElement>(null);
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

  const [newCompanyName, setNewCompanyName] = useState(
    draft?.newCompanyName ?? "",
  );
  const [newCompanyLocation, setNewCompanyLocation] = useState(
    draft?.newCompanyLocation ?? "",
  );
  const [title, setTitle] = useState(draft?.title ?? "");
  const [jdContent, setJdContent] = useState(draft?.jdContent ?? "");
  const [jdSource, setJdSource] = useState(draft?.jdSource ?? "");
  const [referenceDate, setReferenceDate] = useState(
    draft?.referenceDate ?? "",
  );
  const [jdStatus, setJdStatus] = useState<"approved" | "draft">(
    draft?.jdStatus ?? "approved",
  );

  const [pending, setPending] = useState(false);
  const [error, setError] = useState<QuickPositionError | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [closeConfirmVisible, setCloseConfirmVisible] = useState(false);
  const [successAnnouncement, setSuccessAnnouncement] = useState("");

  const companyList = useQuickCompanyList({
    session,
    defaultCompanyId,
    canCreateCompany,
    companyStepLocked,
    draft,
    pending,
    mountedRef,
  });

  const hasPartialCreation =
    checkpoint.companyId !== null || checkpoint.positionId !== null;
  const effectiveCompanyMode: "existing" | "new" =
    canCreateCompany || checkpoint.companyId !== null
      ? companyList.companyMode
      : "existing";
  const searchHasNoMatches =
    effectiveCompanyMode === "existing" &&
    checkpoint.companyId === null &&
    !companyList.companiesLoading &&
    companyList.companiesError === null &&
    companyList.debouncedCompanySearch.trim() !== "" &&
    companyList.companies.length === 0;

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
      referenceDate,
      jdStatus,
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
    referenceDate,
    jdStatus,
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
      dialog.contains(active)
    )
      return;
    const target = companyStepLocked
      ? positionTitleRef.current
      : effectiveCompanyMode === "new"
        ? newCompanyNameRef.current
        : (companySelectRef.current ??
          dialog.querySelector<HTMLInputElement>('input[type="search"]'));
    target?.focus();
    if (!dialog.contains(document.activeElement)) titleRef.current?.focus();
  }, [
    companyList.companiesError,
    companyList.companiesLoading,
    effectiveCompanyMode,
    companyStepLocked,
  ]);

  const mergedConstraints: QuickCreateConstraints = {
    companyNameMaxLength: companyList.companyConstraints?.name_characters,
    companyLocationMaxLength:
      companyList.companyConstraints?.location_characters,
    titleMaxLength: constraints?.title_characters,
    jdContentMaxLength: constraints?.jd_content_characters,
    jdSourceMaxLength: constraints?.jd_source_characters,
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
    requestAnimationFrame(() => {
      if (!mountedRef.current) return;
      if (
        field === "companyLocation" &&
        nextCheckpoint.companyId === null &&
        effectiveCompanyMode === "new"
      ) {
        newCompanyLocationRef.current?.focus();
        return;
      }
      if (
        field === "companyName" &&
        nextCheckpoint.companyId === null &&
        effectiveCompanyMode === "new"
      ) {
        newCompanyNameRef.current?.focus();
        return;
      }
      if (
        field === "existingCompany" &&
        nextCheckpoint.companyId === null &&
        effectiveCompanyMode === "existing"
      ) {
        if (companySelectRef.current && !companySelectRef.current.disabled) {
          companySelectRef.current.focus();
          return;
        }
      }
      if (field === "title" && nextCheckpoint.positionId === null) {
        if (positionTitleRef.current && !positionTitleRef.current.disabled) {
          positionTitleRef.current.focus();
          return;
        }
      }
      if (field === "referenceDate" && !nextCheckpoint.jdSaved) {
        if (advancedDetailsRef.current) {
          advancedDetailsRef.current.open = true;
        }
        if (referenceDateRef.current && !referenceDateRef.current.disabled) {
          referenceDateRef.current.focus();
          return;
        }
      }
      if (field === "jdSource" && !nextCheckpoint.jdSaved) {
        if (advancedDetailsRef.current) {
          advancedDetailsRef.current.open = true;
        }
        if (jdSourceRef.current && !jdSourceRef.current.disabled) {
          jdSourceRef.current.focus();
          return;
        }
      }
      if (field === "jdContent" && !nextCheckpoint.jdSaved) {
        if (jdContentRef.current && !jdContentRef.current.disabled) {
          jdContentRef.current.focus();
          return;
        }
      }
      errorSummaryRef.current?.focus();
    });
  }

  async function handleSubmit() {
    if (pending || submittingRef.current || searchHasNoMatches) return;
    submittingRef.current = true;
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
    const repo = new CompanyRepository(session);
    const selectedCompanyName =
      companyList.companies.find(
        (item) => item.id === companyList.existingCompanyId,
      )?.name ??
      (companyList.selectedCompanyOption?.id === companyList.existingCompanyId
        ? companyList.selectedCompanyOption.name
        : undefined);

    const transport: QuickCreateTransport = {
      createCompany: async (body, key) => {
        const result = await repo.create(
          {
            name: body.name,
            office_location: body.office_location,
          },
          key,
          new AbortController().signal,
        );
        return { id: result.company.id, name: result.company.name };
      },
      createPosition: async (companyId, body, key) => {
        const result = await session
          .client()
          .POST("/staff/v1/companies/{company_id}/positions", {
            params: {
              path: { company_id: companyId },
              header: { "Idempotency-Key": key },
            },
            body: { title: body.title },
          });
        if (!result.response.ok || !result.data) {
          throw new QuickCreateApiError(
            readQuickCreateErrorMessage(
              { record: result.error },
              QUICK_CREATE_POSITION_ERROR,
            ),
          );
        }
        return {
          id: result.data.position.id,
          revision: result.data.position.revision,
        };
      },
      createJd: async (companyId, positionId, body, key) => {
        const result = await session
          .client()
          .POST(
            "/staff/v1/companies/{company_id}/positions/{position_id}/jd-versions",
            {
              params: {
                path: { company_id: companyId, position_id: positionId },
                header: { "Idempotency-Key": key },
              },
              body,
            },
          );
        if (!result.response.ok || !result.data) {
          const message = readQuickCreateErrorMessage(
            { record: result.error },
            QUICK_CREATE_JD_ERROR,
          );
          throw isQuickCreateStaleFailure(result.response.status, result.error)
            ? new QuickCreateStaleError(message)
            : new QuickCreateApiError(message);
        }
        return result.data;
      },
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
      referenceDate,
      jdStatus,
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
        {
          companyMode: effectiveCompanyMode,
          existingCompanyId: companyList.existingCompanyId,
          existingCompanyName: selectedCompanyName,
          newCompanyName,
          newCompanyLocation,
          title,
          jdContent,
          jdSource,
          referenceDate,
          jdStatus,
        },
        checkpoint,
        transport,
        permissions,
        mergedConstraints,
        undefined,
        keepProgress,
      );
      if (!session.isCurrent(ticket)) return;
      const created: QuickPositionCreated | null = outcome.ok
        ? {
            companyId: outcome.companyId,
            companyName: outcome.companyName,
            positionId: outcome.positionId,
            jdId: outcome.jdId,
            hasJd: outcome.hasJd,
            jdStatus: outcome.jdStatus,
          }
        : null;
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
    if (hasPartialCreation) {
      setCloseConfirmVisible(true);
      requestAnimationFrame(() => {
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
    setReferenceDate("");
    setJdStatus("approved");
    setAdvancedOpen(false);
    companyList.resetCompanySelection();
    onDraftChange?.(null);
    requestAnimationFrame(() => {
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
        newCompanyName.trim(),
      positionId: checkpoint.positionId,
      jdId: checkpoint.jdId,
      hasJd: checkpoint.jdSaved,
      jdStatus: checkpoint.jdSaved ? jdStatus : "blank",
    });
  }

  const statusAnnouncement = pending
    ? "Đang lưu thông tin vị trí..."
    : successAnnouncement !== ""
      ? successAnnouncement
      : companyStepLocked
        ? ""
        : companyList.companiesLoading
          ? "Đang tải danh sách công ty..."
          : companyList.loadingMoreCompanies
            ? "Đang tải thêm danh sách công ty..."
            : (companyList.companiesError ??
              (companyList.savedCompanyUnavailable &&
              companyList.announceUnavailableCompany
                ? SAVED_COMPANY_UNAVAILABLE_ANNOUNCEMENT[effectiveCompanyMode]
                : ""));

  const formProps: QuickPositionFormContentProps = {
    titleId,
    descriptionId,
    canCreateCompany,
    companies: companyList.companies,
    companiesLoading: companyList.companiesLoading,
    companiesError: companyList.companiesError,
    companySearch: companyList.companySearch,
    searchHasNoMatches,
    companiesNextAfter: companyList.companiesNextAfter,
    loadingMoreCompanies: companyList.loadingMoreCompanies,
    loadMoreError: companyList.loadMoreError,
    savedCompanyUnavailable: companyList.savedCompanyUnavailable,
    defaultCompanyId,
    companyMode: effectiveCompanyMode,
    existingCompanyId: companyList.existingCompanyId,
    newCompanyName,
    newCompanyLocation,
    title,
    jdContent,
    jdSource,
    referenceDate,
    jdStatus,
    checkpoint,
    pending,
    error,
    advancedOpen,
    closeConfirmVisible,
    statusAnnouncement,
    constraints: mergedConstraints,
    companySelectRef,
    newCompanyNameRef,
    newCompanyLocationRef,
    positionTitleRef,
    jdContentRef,
    jdSourceRef,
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
    onCompanySearchChange: (value) => {
      companyList.setCompanySearch(value);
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
    onReferenceDateChange: (value) => {
      setReferenceDate(value);
      if (
        error?.step === "jd" &&
        (!checkpoint.positionId || error.field === "referenceDate")
      ) {
        setError(null);
      }
    },
    onJdStatusChange: setJdStatus,
    onAdvancedOpenChange: setAdvancedOpen,
  };

  return {
    titleId,
    descriptionId,
    contentRef,
    pending,
    hasPartialCreation,
    handleRequestClose,
    restoreFocusOnClose,
    formProps,
  };
}
