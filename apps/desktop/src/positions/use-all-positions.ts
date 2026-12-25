import { useCallback, useEffect, useState } from "react";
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

  const currentAfter = filter.cursorStack[filter.pageIndex] ?? null;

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
        ? { ...prev, loading: true, error: "", denied: false }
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
        setRawFetch((prev) =>
          prev.authority === expectedAuthority
            ? {
                ...prev,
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
    filter.query,
    filter.includeArchived,
    reloadSerial,
  ]);

  const setSearch = useCallback(
    (value: string) => {
      setFilter((prev) => ({ ...prev, search: value }));
    },
    [setFilter],
  );

  const setIncludeArchived = useCallback(
    (value: boolean) => {
      setFilter((prev) => ({
        ...prev,
        includeArchived: value,
        cursorStack: [null],
        pageIndex: 0,
      }));
    },
    [setFilter],
  );

  const submit = useCallback(() => {
    setFilter((prev) => ({
      ...prev,
      cursorStack: [null],
      pageIndex: 0,
      query: prev.search.trim(),
    }));
    setReloadSerial((n) => n + 1);
  }, [setFilter]);

  const clear = useCallback(() => {
    setFilter((prev) => ({
      ...prev,
      search: "",
      query: "",
      cursorStack: [null],
      pageIndex: 0,
    }));
    setReloadSerial((n) => n + 1);
  }, [setFilter]);

  const next = useCallback(() => {
    const nextAfter = fetchState.page?.next_after ?? null;
    if (!nextAfter) return;
    setFilter((prev) => ({
      ...prev,
      cursorStack: [
        ...prev.cursorStack.slice(0, prev.pageIndex + 1),
        nextAfter,
      ],
      pageIndex: prev.pageIndex + 1,
    }));
  }, [fetchState.page?.next_after, setFilter]);

  const previous = useCallback(() => {
    setFilter((prev) => ({
      ...prev,
      pageIndex: Math.max(0, prev.pageIndex - 1),
    }));
  }, [setFilter]);

  const retry = useCallback(() => {
    setReloadSerial((n) => n + 1);
  }, []);

  return {
    search: filter.search,
    setSearch,
    query: filter.query,
    includeArchived: filter.includeArchived,
    setIncludeArchived,
    pageIndex: filter.pageIndex,
    page: fetchState.page,
    loading: fetchState.loading,
    error: fetchState.error,
    denied: fetchState.denied,
    hasPrevious: filter.pageIndex > 0,
    hasNext: Boolean(fetchState.page?.next_after),
    submit,
    clear,
    next,
    previous,
    retry,
  };
}
