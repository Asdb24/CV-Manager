import { useCallback, useEffect, useRef, useState } from "react";
import { staffAuthorityKey } from "@cv/api-client/company";
import type { MemorySessionState } from "@cv/api-client/session";
import { useScreenMemory } from "../screen-memory";
import {
  listAllPositions,
  type AllPositionsPage,
} from "./all-positions-client";
import { RequestFailure } from "./workspace-store";

const LOAD_ERROR_MESSAGE =
  "Chưa tải được danh sách vị trí. Kiểm tra quyền và kết nối.";
const LOADING_MESSAGE = "Đang tải danh sách vị trí…";

interface AllPositionsFilter {
  search: string;
  query: string;
  includeArchived: boolean;
  cursorStack: readonly (string | null)[];
  pageIndex: number;
}

const INITIAL_FILTER: AllPositionsFilter = {
  search: "",
  query: "",
  includeArchived: false,
  cursorStack: [null],
  pageIndex: 0,
};

interface FetchState {
  authority: string | null;
  pageKey: string | null;
  page: AllPositionsPage | null;
  loading: boolean;
  error: string;
  denied: boolean;
}

function initialFetchState(
  authority: string | null,
  loading: boolean,
): FetchState {
  return {
    authority,
    pageKey: null,
    page: null,
    loading,
    error: "",
    denied: false,
  };
}

/** Shared search, archive filter, and cursor pagination for GET /staff/v1/positions. */
export function useAllPositions(
  session: MemorySessionState,
  enabled: boolean,
  options?: { memoryKey?: string },
) {
  const authority = staffAuthorityKey(session);
  const memoryKey = options?.memoryKey;
  const [filter, setFilter] = useScreenMemory<AllPositionsFilter>(
    memoryKey !== undefined ? session : undefined,
    memoryKey ?? "",
    INITIAL_FILTER,
  );
  const [reloadSerial, setReloadSerial] = useState(0);
  const [rawFetch, setRawFetch] = useState<FetchState>(() =>
    initialFetchState(authority, enabled),
  );
  const fetchState =
    rawFetch.authority === authority
      ? rawFetch
      : initialFetchState(authority, enabled);
  const loadingRef = useRef(fetchState.loading);
  loadingRef.current = fetchState.loading;

  const currentAfter = filter.cursorStack[filter.pageIndex] ?? null;
  const requestKey = JSON.stringify([
    authority,
    filter.query,
    filter.includeArchived,
    filter.pageIndex,
    currentAfter,
  ]);
  const page = fetchState.pageKey === requestKey ? fetchState.page : null;

  const startLoading = useCallback(() => {
    if (!enabled || authority === null) return;
    loadingRef.current = true;
    setRawFetch((prev) =>
      prev.authority === authority
        ? prev.loading && prev.error === "" && !prev.denied
          ? prev
          : { ...prev, loading: true, error: "", denied: false }
        : initialFetchState(authority, true),
    );
  }, [authority, enabled]);

  useEffect(() => {
    const expectedAuthority = staffAuthorityKey(session);
    if (
      !enabled ||
      expectedAuthority === null ||
      expectedAuthority !== authority
    ) {
      setRawFetch((prev) =>
        prev.authority === authority
          ? prev.loading
            ? { ...prev, loading: false }
            : prev
          : initialFetchState(authority, false),
      );
      return;
    }

    const ticket = session.ticket();
    const controller = new AbortController();

    setRawFetch((prev) =>
      prev.authority === expectedAuthority
        ? prev.loading && prev.error === "" && !prev.denied
          ? prev
          : { ...prev, loading: true, error: "", denied: false }
        : initialFetchState(expectedAuthority, true),
    );

    async function load() {
      try {
        const result = await listAllPositions(
          session,
          {
            after: currentAfter,
            query: filter.query,
            includeArchived: filter.includeArchived,
          },
          controller.signal,
        );
        if (
          controller.signal.aborted ||
          !session.isCurrent(ticket) ||
          staffAuthorityKey(session) !== expectedAuthority
        ) {
          return;
        }
        if (result.items.length === 0 && filter.pageIndex > 0) {
          const targetIndex = filter.pageIndex - 1;
          setFilter((prev) =>
            prev.pageIndex === filter.pageIndex
              ? {
                  ...prev,
                  cursorStack: prev.cursorStack.slice(0, targetIndex + 1),
                  pageIndex: targetIndex,
                }
              : prev,
          );
          return;
        }
        setRawFetch((prev) =>
          prev.authority === expectedAuthority
            ? {
                ...prev,
                pageKey: requestKey,
                page: result,
                loading: false,
                error: "",
                denied: false,
              }
            : prev,
        );
      } catch (err: unknown) {
        if (
          controller.signal.aborted ||
          !session.isCurrent(ticket) ||
          staffAuthorityKey(session) !== expectedAuthority
        ) {
          return;
        }
        if (err instanceof RequestFailure && err.status === 403) {
          setRawFetch((prev) =>
            prev.authority === expectedAuthority
              ? {
                  ...prev,
                  pageKey: null,
                  page: null,
                  loading: false,
                  error: "",
                  denied: true,
                }
              : prev,
          );
          return;
        }
        const message =
          err instanceof RequestFailure ? err.message : LOAD_ERROR_MESSAGE;
        setRawFetch((prev) =>
          prev.authority === expectedAuthority
            ? {
                ...prev,
                pageKey: null,
                page: null,
                loading: false,
                error: message,
                denied: false,
              }
            : prev,
        );
      }
    }

    void load();
    return () => {
      controller.abort();
    };
  }, [
    session,
    authority,
    enabled,
    currentAfter,
    requestKey,
    filter.query,
    filter.includeArchived,
    filter.pageIndex,
    reloadSerial,
    setFilter,
  ]);

  const setSearch = useCallback(
    (value: string) => {
      setFilter((prev) => ({ ...prev, search: value }));
    },
    [setFilter],
  );

  const setIncludeArchived = useCallback(
    (value: boolean) => {
      if (value === filter.includeArchived && filter.pageIndex === 0) return;
      startLoading();
      setFilter((prev) => ({
        ...prev,
        includeArchived: value,
        cursorStack: [null],
        pageIndex: 0,
      }));
    },
    [filter.includeArchived, filter.pageIndex, setFilter, startLoading],
  );

  const submit = useCallback(() => {
    startLoading();
    setFilter((prev) => ({
      ...prev,
      cursorStack: [null],
      pageIndex: 0,
      query: prev.search.trim(),
    }));
    setReloadSerial((n) => n + 1);
  }, [setFilter, startLoading]);

  const clear = useCallback(() => {
    startLoading();
    setFilter((prev) => ({
      ...prev,
      search: "",
      query: "",
      cursorStack: [null],
      pageIndex: 0,
    }));
    setReloadSerial((n) => n + 1);
  }, [setFilter, startLoading]);

  const next = useCallback(() => {
    if (!enabled || loadingRef.current) return;
    const nextAfter = page?.next_after ?? null;
    if (!nextAfter) return;
    startLoading();
    setFilter((prev) => ({
      ...prev,
      cursorStack: [
        ...prev.cursorStack.slice(0, prev.pageIndex + 1),
        nextAfter,
      ],
      pageIndex: prev.pageIndex + 1,
    }));
  }, [enabled, page?.next_after, setFilter, startLoading]);

  const previous = useCallback(() => {
    if (!enabled || loadingRef.current || filter.pageIndex <= 0) return;
    startLoading();
    setFilter((prev) => {
      const nextIndex = Math.max(0, prev.pageIndex - 1);
      return {
        ...prev,
        cursorStack: prev.cursorStack.slice(0, nextIndex + 1),
        pageIndex: nextIndex,
      };
    });
  }, [enabled, filter.pageIndex, setFilter, startLoading]);

  const retry = useCallback(() => {
    startLoading();
    setReloadSerial((n) => n + 1);
  }, [startLoading]);

  const pageNumber = String(filter.pageIndex + 1);
  const statusText = fetchState.loading
    ? LOADING_MESSAGE
    : page !== null
      ? `Trang ${pageNumber}: ${String(page.items.length)} vị trí`
      : "";

  return {
    search: filter.search,
    setSearch,
    query: filter.query,
    includeArchived: filter.includeArchived,
    setIncludeArchived,
    pageIndex: filter.pageIndex,
    page,
    loading: fetchState.loading,
    error: fetchState.error,
    denied: fetchState.denied,
    statusText,
    hasPrevious: filter.pageIndex > 0,
    hasNext: Boolean(page?.next_after),
    submit,
    clear,
    next,
    previous,
    retry,
  };
}
