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
  toggle(items: readonly DeleteTarget[], selected: boolean): void;
  clear(): void;
  remove(ids: readonly string[]): void;
  targets(): DeleteTarget[];
  all: SelectionAll;
  countAll(): void;
  selectAll(): void;
};

const EMPTY_SELECTION: Selection = new Map();
const IDLE_ALL: SelectionAll = { kind: "idle" };

export function useSelection(
  scopeKey: string,
  readPage: ReadPage,
): ListSelection {
  const [state, setState] = useState<{
    scopeKey: string;
    selection: Selection;
  }>({ scopeKey, selection: EMPTY_SELECTION });
  const [allState, setAllState] = useState<{
    scopeKey: string;
    value: SelectionAll;
  }>({ scopeKey, value: IDLE_ALL });

  const selection =
    state.scopeKey === scopeKey ? state.selection : EMPTY_SELECTION;
  const all = allState.scopeKey === scopeKey ? allState.value : IDLE_ALL;

  const readPageRef = useRef(readPage);
  readPageRef.current = readPage;
  const scopeKeyRef = useRef(scopeKey);
  scopeKeyRef.current = scopeKey;
  const allRef = useRef(all);
  allRef.current = all;
  const controllerRef = useRef<AbortController | null>(null);
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      controllerRef.current?.abort();
      controllerRef.current = null;
    };
  }, []);

  useEffect(() => {
    controllerRef.current?.abort();
    controllerRef.current = null;
    setState((prev) =>
      prev.scopeKey === scopeKey
        ? prev
        : { scopeKey, selection: EMPTY_SELECTION },
    );
    setAllState((prev) =>
      prev.scopeKey === scopeKey ? prev : { scopeKey, value: IDLE_ALL },
    );
    return () => {
      controllerRef.current?.abort();
      controllerRef.current = null;
    };
  }, [scopeKey]);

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
      setAllState((prev) =>
        prev.scopeKey === scopeKey && prev.value.kind === "ready"
          ? { scopeKey, value: IDLE_ALL }
          : prev,
      );
    },
    [scopeKey],
  );

  const targets = useCallback((): DeleteTarget[] => {
    return [...selection.values()];
  }, [selection]);

  const countAll = useCallback(() => {
    if (controllerRef.current !== null || allRef.current.kind === "ready")
      return;
    const expectedScope = scopeKey;
    const controller = new AbortController();
    controllerRef.current = controller;
    setAllState({ scopeKey: expectedScope, value: { kind: "counting" } });
    void readAll(readPageRef.current, controller.signal).then(
      (items) => {
        if (controllerRef.current === controller) controllerRef.current = null;
        if (
          controller.signal.aborted ||
          !aliveRef.current ||
          scopeKeyRef.current !== expectedScope
        )
          return;
        setAllState({
          scopeKey: expectedScope,
          value: { kind: "ready", items },
        });
      },
      () => {
        if (controllerRef.current === controller) controllerRef.current = null;
        if (
          controller.signal.aborted ||
          !aliveRef.current ||
          scopeKeyRef.current !== expectedScope
        )
          return;
        setAllState({ scopeKey: expectedScope, value: { kind: "failed" } });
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
