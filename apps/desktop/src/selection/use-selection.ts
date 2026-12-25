import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DeleteTarget } from "../deletion/run";
import { readAll, withItems, type ReadPage, type Selection } from "./selection";

type SelectionAll =
  | { kind: "idle" }
  | { kind: "counting" }
  | { kind: "ready"; items: readonly DeleteTarget[] }
  | { kind: "failed" };

export type ListSelection = {
  selection: Selection;
  toggle: (items: readonly DeleteTarget[], selected: boolean) => void;
  clear: () => void;
  remove: (ids: readonly string[]) => void;
  targets: () => DeleteTarget[];
  all: SelectionAll;
  countAll: () => void;
  selectAll: () => void;
};

const EMPTY_SELECTION: Selection = new Map();
const IDLE_ALL: SelectionAll = { kind: "idle" };

type AllCountController = {
  controller: AbortController;
  scopeKey: string;
  page: readonly DeleteTarget[] | null;
};

export function useSelection(
  scopeKey: string,
  readPage: ReadPage,
  page: readonly DeleteTarget[] | null,
  pageKey: string | null = null,
): ListSelection {
  const [state, setState] = useState<{
    scopeKey: string;
    selection: Selection;
  }>({ scopeKey, selection: EMPTY_SELECTION });
  const [allState, setAllState] = useState<{
    scopeKey: string;
    page: readonly DeleteTarget[] | null;
    value: SelectionAll;
  }>({ scopeKey, page, value: IDLE_ALL });

  const selection =
    state.scopeKey === scopeKey ? state.selection : EMPTY_SELECTION;
  const all =
    allState.scopeKey === scopeKey && allState.page === page
      ? allState.value
      : IDLE_ALL;

  const readPageRef = useRef(readPage);
  readPageRef.current = readPage;
  const scopeKeyRef = useRef(scopeKey);
  scopeKeyRef.current = scopeKey;
  const pageRef = useRef(page);
  pageRef.current = page;
  const allRef = useRef(all);
  allRef.current = all;
  const controllerRef = useRef<AllCountController | null>(null);
  const seenScopeRef = useRef(scopeKey);
  const seenByPageRef = useRef<Map<string | null, Set<string>>>(new Map());
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      controllerRef.current?.controller.abort();
      controllerRef.current = null;
    };
  }, []);

  useEffect(() => {
    setState((prev) =>
      prev.scopeKey === scopeKey
        ? prev
        : { scopeKey, selection: EMPTY_SELECTION },
    );
    return () => {
      controllerRef.current?.controller.abort();
      controllerRef.current = null;
    };
  }, [scopeKey]);

  useEffect(() => {
    if (seenScopeRef.current !== scopeKey) {
      seenScopeRef.current = scopeKey;
      seenByPageRef.current.clear();
    }
    if (
      controllerRef.current !== null &&
      (controllerRef.current.scopeKey !== scopeKey ||
        controllerRef.current.page !== page)
    ) {
      controllerRef.current.controller.abort();
      controllerRef.current = null;
    }
    setAllState((prev) =>
      prev.scopeKey === scopeKey && prev.page === page
        ? prev
        : { scopeKey, page, value: IDLE_ALL },
    );
    if (page === null) return;
    const byId = new Map(page.map((item) => [item.id, item]));
    const previousIds = seenByPageRef.current.get(pageKey);
    seenByPageRef.current.set(pageKey, new Set(byId.keys()));
    setState((prev) => {
      if (prev.scopeKey !== scopeKey || prev.selection.size === 0) return prev;
      let changed = false;
      const next = new Map(prev.selection);
      for (const [id, existing] of prev.selection) {
        const fresh = byId.get(id);
        if (fresh) {
          if (
            existing.label !== fresh.label ||
            existing.revision !== fresh.revision
          ) {
            next.set(id, fresh);
            changed = true;
          }
        } else if (previousIds?.has(id)) {
          next.delete(id);
          changed = true;
        }
      }
      return changed ? { scopeKey, selection: next } : prev;
    });
  }, [page, pageKey, scopeKey]);

  const toggle = useCallback(
    (items: readonly DeleteTarget[], selected: boolean) => {
      setState((prev) => ({
        scopeKey,
        selection: withItems(
          prev.scopeKey === scopeKey ? prev.selection : EMPTY_SELECTION,
          items,
          selected,
        ),
      }));
    },
    [scopeKey],
  );

  const clear = useCallback(() => {
    setState({ scopeKey, selection: EMPTY_SELECTION });
  }, [scopeKey]);

  const remove = useCallback(
    (ids: readonly string[]) => {
      if (ids.length === 0) return;
      const drop = new Set(ids);
      setState((prev) => {
        const current =
          prev.scopeKey === scopeKey ? prev.selection : EMPTY_SELECTION;
        const next = new Map(current);
        let changed = false;
        for (const id of drop) {
          if (next.delete(id)) changed = true;
        }
        return changed
          ? { scopeKey, selection: next }
          : prev.scopeKey === scopeKey
            ? prev
            : { scopeKey, selection: EMPTY_SELECTION };
      });
      controllerRef.current?.controller.abort();
      controllerRef.current = null;
      setAllState((prev) =>
        prev.scopeKey === scopeKey &&
        prev.page === pageRef.current &&
        prev.value.kind === "idle"
          ? prev
          : { scopeKey, page: pageRef.current, value: IDLE_ALL },
      );
    },
    [scopeKey],
  );

  const targets = useCallback((): DeleteTarget[] => {
    return [...selection.values()];
  }, [selection]);

  const countAll = useCallback(() => {
    const expectedScope = scopeKey;
    const expectedPage = pageRef.current;
    if (
      (controllerRef.current !== null &&
        controllerRef.current.scopeKey === expectedScope &&
        controllerRef.current.page === expectedPage) ||
      allRef.current.kind === "ready"
    )
      return;
    controllerRef.current?.controller.abort();
    const controller = new AbortController();
    const entry: AllCountController = {
      controller,
      scopeKey: expectedScope,
      page: expectedPage,
    };
    controllerRef.current = entry;
    setAllState({
      scopeKey: expectedScope,
      page: expectedPage,
      value: { kind: "counting" },
    });
    void readAll(readPageRef.current, controller.signal).then(
      (items) => {
        if (controllerRef.current === entry) controllerRef.current = null;
        if (
          controller.signal.aborted ||
          !aliveRef.current ||
          scopeKeyRef.current !== expectedScope ||
          pageRef.current !== expectedPage
        )
          return;
        setAllState({
          scopeKey: expectedScope,
          page: expectedPage,
          value: { kind: "ready", items },
        });
      },
      () => {
        if (controllerRef.current === entry) controllerRef.current = null;
        if (
          controller.signal.aborted ||
          !aliveRef.current ||
          scopeKeyRef.current !== expectedScope ||
          pageRef.current !== expectedPage
        )
          return;
        setAllState({
          scopeKey: expectedScope,
          page: expectedPage,
          value: { kind: "failed" },
        });
      },
    );
  }, [scopeKey]);

  const selectAll = useCallback(() => {
    const currentAll = allRef.current;
    if (currentAll.kind !== "ready") return;
    setState((prev) => ({
      scopeKey,
      selection: withItems(
        prev.scopeKey === scopeKey ? prev.selection : EMPTY_SELECTION,
        currentAll.items,
        true,
      ),
    }));
  }, [scopeKey]);

  return useMemo(
    () => ({
      selection,
      toggle,
      clear,
      remove,
      targets,
      all,
      countAll,
      selectAll,
    }),
    [selection, toggle, clear, remove, targets, all, countAll, selectAll],
  );
}
