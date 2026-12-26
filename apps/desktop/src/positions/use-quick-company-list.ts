import { useEffect, useRef, useState, type RefObject } from "react";
import {
  CompanyRepository,
  type Company,
  type CompanyPage,
} from "@cv/api-client/company";
import type { PositionPage } from "@cv/api-client/position";
import type { MemorySessionState } from "@cv/api-client/session";
import { readQuickCreateErrorMessage } from "./quick-create-handoff";
import {
  COMPANY_SEARCH_DEBOUNCE_MS,
  deduplicateActiveCompanies,
  isCompanyUnavailable,
  type QuickPositionCompanyOption,
  type QuickPositionDraft,
} from "./quick-create-types";
import { fetchPositionPage } from "./workspace-commands";

/** Fetches position field constraints once when opened outside the positions screen. */
export function useQuickPositionConstraints(
  session: MemorySessionState,
  constraints: PositionPage["constraints"] | null,
  companyId: string | null,
): PositionPage["constraints"] | null {
  const [fetched, setFetched] = useState<PositionPage["constraints"] | null>(
    null,
  );
  const doneRef = useRef(false);

  useEffect(() => {
    if (
      constraints !== null ||
      fetched !== null ||
      doneRef.current ||
      companyId === null
    ) {
      return;
    }
    const controller = new AbortController();
    const ticket = session.ticket();
    void fetchPositionPage(
      session,
      companyId,
      { after: null, query: "", includeArchived: false },
      controller.signal,
    ).then(
      (page) => {
        if (controller.signal.aborted || !session.isCurrent(ticket)) return;
        doneRef.current = true;
        setFetched(page.constraints);
      },
      () => {
        if (controller.signal.aborted || !session.isCurrent(ticket)) return;
        doneRef.current = true;
      },
    );
    return () => {
      controller.abort();
    };
  }, [session, constraints, fetched, companyId]);

  return constraints ?? fetched;
}

export interface UseQuickCompanyListParams {
  session: MemorySessionState;
  defaultCompanyId: string | null;
  defaultCompany?: QuickPositionCompanyOption | null | undefined;
  skipListLoad?: boolean | undefined;
  canCreateCompany: boolean;
  companyStepLocked: boolean;
  draft: QuickPositionDraft | null;
  pending: boolean;
  mountedRef: RefObject<boolean>;
}

export function useQuickCompanyList({
  session,
  defaultCompanyId,
  defaultCompany = null,
  skipListLoad = false,
  canCreateCompany,
  companyStepLocked,
  draft,
  pending,
  mountedRef,
}: UseQuickCompanyListParams) {
  const effectiveDefaultCompanyId = defaultCompany?.id ?? defaultCompanyId;
  const loadMoreControllerRef = useRef<AbortController | null>(null);
  const selectedCompanyRef = useRef<Company | null>(null);

  const [companies, setCompanies] = useState<Company[]>([]);
  const [companyConstraints, setCompanyConstraints] = useState<
    CompanyPage["constraints"] | null
  >(null);
  const [companySearch, setCompanySearch] = useState("");
  const [debouncedCompanySearch, setDebouncedCompanySearch] = useState("");
  const [companiesNextAfter, setCompaniesNextAfter] = useState<string | null>(
    null,
  );
  const [companiesLoading, setCompaniesLoading] = useState(
    () => !companyStepLocked && !skipListLoad,
  );
  const [loadingMoreCompanies, setLoadingMoreCompanies] = useState(false);
  const [companiesError, setCompaniesError] = useState<string | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);

  const [companyMode, setCompanyMode] = useState<"existing" | "new">(
    draft?.companyMode ?? "existing",
  );
  const [existingCompanyId, setExistingCompanyId] = useState(
    draft?.existingCompanyId ?? effectiveDefaultCompanyId ?? "",
  );
  const [selectedCompanyOption, setSelectedCompanyOption] = useState<{
    id: string;
    name: string;
  } | null>(() => {
    const initialId = draft?.existingCompanyId ?? effectiveDefaultCompanyId;
    if (defaultCompany && initialId === defaultCompany.id) {
      return { id: defaultCompany.id, name: defaultCompany.name };
    }
    return null;
  });
  const selectedCompanyOptionRef = useRef(selectedCompanyOption);
  selectedCompanyOptionRef.current = selectedCompanyOption;

  // The company a kept draft had chosen. The reopened list starts from page
  // one, so this company is read on its own until it is shown or found gone;
  // it is never swapped for another company in silence.
  const savedCompanyIdRef = useRef<string | null>(
    draft !== null && draft.existingCompanyId !== ""
      ? draft.existingCompanyId
      : null,
  );
  const [unavailableCompanyId, setUnavailableCompanyId] = useState<
    string | null
  >(null);
  const unavailableCompanyIdRef = useRef<string | null>(null);
  const [announceUnavailableCompany, setAnnounceUnavailableCompany] =
    useState(false);
  const savedCompanyUnavailable = unavailableCompanyId !== null;

  const settleSavedCompany = () => {
    savedCompanyIdRef.current = null;
    unavailableCompanyIdRef.current = null;
    setUnavailableCompanyId(null);
    setAnnounceUnavailableCompany(false);
  };

  useEffect(() => {
    return () => {
      loadMoreControllerRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    const trimmed = companySearch.trim();
    const timer = setTimeout(() => {
      setDebouncedCompanySearch(trimmed);
    }, COMPANY_SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [companySearch]);

  useEffect(() => {
    if (!canCreateCompany && companyMode === "new" && !companyStepLocked) {
      setCompanyMode("existing");
    }
  }, [canCreateCompany, companyMode, companyStepLocked]);

  useEffect(() => {
    loadMoreControllerRef.current?.abort();
    if (companyStepLocked || skipListLoad) {
      setCompaniesLoading(false);
      setCompaniesError(null);
      setLoadMoreError(null);
      setLoadingMoreCompanies(false);
      return;
    }
    const controller = new AbortController();
    const ticket = session.ticket();
    const repo = new CompanyRepository(session);
    const isStale = () =>
      controller.signal.aborted || !session.isCurrent(ticket);

    setCompaniesLoading(true);
    setLoadMoreError(null);
    setLoadingMoreCompanies(false);
    setAnnounceUnavailableCompany(false);

    void (async () => {
      try {
        const list = await repo.list(
          debouncedCompanySearch,
          false,
          null,
          controller.signal,
        );
        if (isStale()) return;
        let items = deduplicateActiveCompanies(list.items);
        const savedCompanyId =
          debouncedCompanySearch === "" ? savedCompanyIdRef.current : null;
        const savedCompanyPending = () =>
          savedCompanyId !== null &&
          savedCompanyIdRef.current === savedCompanyId;
        let savedCompany: Company | null = null;
        let savedCompanyGone = false;
        if (savedCompanyId !== null) {
          savedCompany =
            items.find((item) => item.id === savedCompanyId) ?? null;
          if (savedCompany === null) {
            try {
              const saved = await repo.get(savedCompanyId, controller.signal);
              if (isStale()) return;
              if (saved.archived_at === null) {
                savedCompany = saved;
                items = deduplicateActiveCompanies([saved, ...items]);
              } else {
                savedCompanyGone = true;
              }
            } catch (savedError: unknown) {
              if (isStale()) return;
              if (savedCompanyPending()) {
                if (!isCompanyUnavailable(savedError)) throw savedError;
                savedCompanyGone = true;
              }
            }
          }
        }
        if (
          debouncedCompanySearch === "" &&
          effectiveDefaultCompanyId &&
          !(savedCompanyGone && savedCompanyId === effectiveDefaultCompanyId) &&
          !items.some((item) => item.id === effectiveDefaultCompanyId)
        ) {
          try {
            const extra = await repo.get(
              effectiveDefaultCompanyId,
              controller.signal,
            );
            if (!isStale() && extra.archived_at === null) {
              items = deduplicateActiveCompanies([extra, ...items]);
            }
          } catch {
            /* Default company unavailable or archived; fall back to listed active companies. */
          }
        }
        if (isStale()) return;
        const pickedCompany = selectedCompanyRef.current;
        if (
          debouncedCompanySearch === "" &&
          pickedCompany !== null &&
          pickedCompany.archived_at === null &&
          !items.some((item) => item.id === pickedCompany.id)
        ) {
          items = deduplicateActiveCompanies([pickedCompany, ...items]);
        }
        setCompanies(items);
        setCompaniesError(null);
        setCompaniesNextAfter(list.next_after ?? null);
        setCompanyConstraints(list.constraints);

        if (!savedCompanyPending()) {
          savedCompany = null;
          savedCompanyGone = false;
        }
        if (savedCompany !== null) {
          savedCompanyIdRef.current = null;
          selectedCompanyRef.current = savedCompany;
          setSelectedCompanyOption({
            id: savedCompany.id,
            name: savedCompany.name,
          });
        } else if (savedCompanyGone && savedCompanyId !== null) {
          savedCompanyIdRef.current = null;
          unavailableCompanyIdRef.current = savedCompanyId;
          setUnavailableCompanyId(savedCompanyId);
          setAnnounceUnavailableCompany(true);
        }
        const restoredCompanyId = savedCompany?.id ?? null;
        const keepUnchosen = unavailableCompanyIdRef.current !== null;

        if (debouncedCompanySearch === "") {
          if (restoredCompanyId !== null) {
            setExistingCompanyId(restoredCompanyId);
          } else if (keepUnchosen) {
            setExistingCompanyId("");
            if (items.length === 0 && canCreateCompany) setCompanyMode("new");
          } else if (items.length > 0) {
            setExistingCompanyId((current) => {
              const preferredId = selectedCompanyOptionRef.current?.id;
              if (
                preferredId &&
                items.some((item) => item.id === preferredId)
              ) {
                return preferredId;
              }
              if (current && items.some((item) => item.id === current)) {
                return current;
              }
              if (
                effectiveDefaultCompanyId &&
                items.some((item) => item.id === effectiveDefaultCompanyId)
              ) {
                return effectiveDefaultCompanyId;
              }
              return items[0]?.id ?? "";
            });
          } else if (canCreateCompany) {
            setCompanyMode("new");
            setExistingCompanyId("");
          } else {
            setExistingCompanyId(
              (current) =>
                selectedCompanyOptionRef.current?.id ??
                (current || effectiveDefaultCompanyId || ""),
            );
          }
        }
        setCompaniesLoading(false);
      } catch (loadError: unknown) {
        if (controller.signal.aborted || !session.isCurrent(ticket)) return;
        setCompanies([]);
        setCompaniesNextAfter(null);
        setCompaniesError(
          readQuickCreateErrorMessage(
            loadError,
            "Chưa tải được danh sách công ty. Kiểm tra kết nối rồi thử lại.",
          ),
        );
        setCompaniesLoading(false);
      }
    })();

    return () => {
      controller.abort();
    };
  }, [
    session,
    effectiveDefaultCompanyId,
    canCreateCompany,
    debouncedCompanySearch,
    loadAttempt,
    companyStepLocked,
    skipListLoad,
  ]);

  async function handleLoadMoreCompanies() {
    if (
      !companiesNextAfter ||
      loadingMoreCompanies ||
      pending ||
      companyStepLocked
    ) {
      return;
    }
    loadMoreControllerRef.current?.abort();
    const controller = new AbortController();
    loadMoreControllerRef.current = controller;
    const ticket = session.ticket();
    const repo = new CompanyRepository(session);

    setLoadingMoreCompanies(true);
    setLoadMoreError(null);
    try {
      const list = await repo.list(
        debouncedCompanySearch,
        false,
        companiesNextAfter,
        controller.signal,
      );
      if (
        controller.signal.aborted ||
        !mountedRef.current ||
        !session.isCurrent(ticket)
      ) {
        return;
      }
      setCompanies((prev) =>
        deduplicateActiveCompanies([...prev, ...list.items]),
      );
      setCompaniesNextAfter(list.next_after ?? null);
    } catch (loadError: unknown) {
      if (
        controller.signal.aborted ||
        !mountedRef.current ||
        !session.isCurrent(ticket)
      ) {
        return;
      }
      setLoadMoreError(
        readQuickCreateErrorMessage(
          loadError,
          "Chưa tải thêm được danh sách công ty. Thử lại sau.",
        ),
      );
    } finally {
      if (
        !controller.signal.aborted &&
        mountedRef.current &&
        session.isCurrent(ticket)
      ) {
        setLoadingMoreCompanies(false);
      }
    }
  }

  function retryCompanies() {
    setLoadAttempt((value) => value + 1);
  }

  function clearSearch() {
    setCompanySearch("");
    setDebouncedCompanySearch("");
  }

  function useDefaultCompany() {
    setCompaniesError(null);
    setCompanyMode("existing");
    setSelectedCompanyOption(
      defaultCompany
        ? { id: defaultCompany.id, name: defaultCompany.name }
        : null,
    );
    selectedCompanyRef.current = null;
    settleSavedCompany();
    setExistingCompanyId(effectiveDefaultCompanyId ?? "");
  }

  function changeMode(mode: "existing" | "new") {
    setCompanyMode(mode);
    setAnnounceUnavailableCompany(false);
    if (
      mode === "existing" &&
      !existingCompanyId &&
      !savedCompanyUnavailable &&
      companies[0]
    ) {
      setExistingCompanyId(companies[0].id);
    }
  }

  function selectExistingCompany(value: string) {
    setExistingCompanyId(value);
    if (value === "") {
      setSelectedCompanyOption(null);
      selectedCompanyRef.current = null;
    } else {
      settleSavedCompany();
      const picked =
        companies.find((item) => item.id === value) ??
        (selectedCompanyRef.current?.id === value
          ? selectedCompanyRef.current
          : null);
      if (picked) {
        selectedCompanyRef.current = picked;
        setSelectedCompanyOption({ id: picked.id, name: picked.name });
      }
    }
  }

  function resetCompanySelection() {
    setSelectedCompanyOption(
      defaultCompany
        ? { id: defaultCompany.id, name: defaultCompany.name }
        : null,
    );
    selectedCompanyRef.current = null;
    settleSavedCompany();
    setCompanyMode("existing");
    setCompanySearch("");
    setDebouncedCompanySearch("");
    setCompaniesLoading(!skipListLoad);
    setExistingCompanyId(effectiveDefaultCompanyId ?? "");
    setLoadAttempt((value) => value + 1);
  }

  const listStale =
    companiesLoading || companySearch.trim() !== debouncedCompanySearch;

  return {
    companies,
    companyConstraints,
    companySearch,
    setCompanySearch,
    debouncedCompanySearch,
    companiesNextAfter,
    companiesLoading,
    listStale,
    loadingMoreCompanies,
    companiesError,
    loadMoreError,
    companyMode,
    existingCompanyId,
    unavailableCompanyId,
    selectedCompanyOption,
    savedCompanyUnavailable,
    announceUnavailableCompany,
    handleLoadMoreCompanies,
    retryCompanies,
    clearSearch,
    useDefaultCompany,
    changeMode,
    selectExistingCompany,
    resetCompanySelection,
  };
}
