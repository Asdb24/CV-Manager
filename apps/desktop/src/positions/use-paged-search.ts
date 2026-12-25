import { useCallback, useEffect, useRef, useState } from "react";
import type { MemorySessionState } from "@cv/api-client/session";
import { readQuickCreateErrorMessage } from "./quick-create-flow";
import { COMPANY_SEARCH_DEBOUNCE_MS } from "./quick-create-types";
import { RequestFailure } from "./workspace-store";

export type SearchPage<T> = {
  items: T[];
  next_after: string | null;
  constraints: { search_characters: number };
};

export function usePagedSearch<T>(
  session: MemorySessionState,
  load: (
    query: string,
    after: string | null,
    signal: AbortSignal,
  ) => Promise<SearchPage<T>>,
  failure: string,
): {
  query: string;
  setQuery: (value: string) => void;
  maxLength: number | undefined;
  items: T[];
  loading: boolean;
  error: string;
  hasMore: boolean;
  more: () => void;
  retry: () => void;
} {
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [maxLength, setMaxLength] = useState<number | undefined>(undefined);
  const [items, setItems] = useState<T[]>([]);
  const [nextAfter, setNextAfter] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const controllerRef = useRef<AbortController | null>(null);
  const failedRef = useRef<{
    query: string;
    after: string | null;
    append: boolean;
  } | null>(null);

  const run = useCallback(
    (searchQuery: string, after: string | null, append: boolean) => {
      controllerRef.current?.abort();
      const controller = new AbortController();
      controllerRef.current = controller;
      const ticket = session.ticket();
      failedRef.current = null;
      if (!append) setNextAfter(null);
      setLoading(true);
      setError("");

      void (async () => {
        try {
          const page = await load(searchQuery, after, controller.signal);
          if (controller.signal.aborted || !session.isCurrent(ticket)) return;
          setItems((old) => (append ? [...old, ...page.items] : page.items));
          setNextAfter(page.next_after);
          setMaxLength(page.constraints.search_characters);
          setLoading(false);
        } catch (reason: unknown) {
          if (controller.signal.aborted || !session.isCurrent(ticket)) return;
          failedRef.current = { query: searchQuery, after, append };
          setError(
            reason instanceof RequestFailure
              ? reason.message
              : readQuickCreateErrorMessage(reason, failure),
          );
          setLoading(false);
        }
      })();
    },
    [session, load, failure],
  );

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed === debounced) return;
    const timer = setTimeout(() => {
      setDebounced(trimmed);
    }, COMPANY_SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [query, debounced]);

  useEffect(() => {
    run(debounced, null, false);
    return () => {
      controllerRef.current?.abort();
    };
  }, [debounced, run]);

  const more = useCallback(() => {
    if (loading || nextAfter === null) return;
    run(debounced, nextAfter, true);
  }, [loading, nextAfter, debounced, run]);

  const retry = useCallback(() => {
    const failed = failedRef.current;
    if (failed) {
      run(failed.query, failed.after, failed.append);
      return;
    }
    run(debounced, null, false);
  }, [debounced, run]);

  return {
    query,
    setQuery,
    maxLength,
    items,
    loading,
    error,
    hasMore: nextAfter !== null,
    more,
    retry,
  };
}
