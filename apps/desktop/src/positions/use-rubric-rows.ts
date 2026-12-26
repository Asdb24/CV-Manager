import { useCallback, useEffect, useRef, useState } from "react";

interface RubricRows {
  ids: readonly string[];
  openId: string | null;
  isSeen: (id: string) => boolean;
  /** Opens the row of a criterion and puts the cursor in its first field. */
  openAndFocus: (index: number) => void;
  registerFirstInput: (id: string, node: HTMLInputElement | null) => void;
  toggle: (id: string) => void;
  added: () => void;
  removed: (index: number) => void;
  movedUp: (index: number) => void;
}

/** Tracks stable row ids, the single expanded criterion, and rows staff have opened. */
export function useRubricRows(count: number, startFolded = false): RubricRows {
  const seq = useRef(0);
  const nextId = () => `criterion-${String(++seq.current)}`;

  const [state, setState] = useState<{
    ids: string[];
    openId: string | null;
    seen: ReadonlySet<string>;
  }>(() => {
    const ids = Array.from({ length: count }, nextId);
    const first = startFolded ? null : (ids[0] ?? null);
    return {
      ids,
      openId: first,
      seen: first ? new Set([first]) : new Set(),
    };
  });

  // Keep ids aligned when the caller swaps criteria without added/removed.
  let ids = state.ids;
  if (ids.length < count) {
    const extra = Array.from({ length: count - ids.length }, nextId);
    ids = [...ids, ...extra];
    setState((old) =>
      old.ids.length < count
        ? {
            ...old,
            ids: [...old.ids, ...extra.slice(0, count - old.ids.length)],
          }
        : old,
    );
  } else if (ids.length > count) {
    const trimmed = ids.slice(0, count);
    const kept = new Set(trimmed);
    ids = trimmed;
    setState((old) =>
      old.ids.length > count
        ? {
            ids: old.ids.slice(0, count),
            openId: old.openId && kept.has(old.openId) ? old.openId : null,
            seen: new Set([...old.seen].filter((id) => kept.has(id))),
          }
        : old,
    );
  }

  const isSeen = useCallback((id: string) => state.seen.has(id), [state.seen]);

  const firstInputs = useRef(new Map<string, HTMLInputElement>());
  const pendingFocus = useRef<string | null>(null);

  const registerFirstInput = useCallback(
    (id: string, node: HTMLInputElement | null) => {
      if (node) firstInputs.current.set(id, node);
      else firstInputs.current.delete(id);
    },
    [],
  );

  useEffect(() => {
    const target = pendingFocus.current;
    if (target === null || state.openId !== target) return;
    pendingFocus.current = null;
    firstInputs.current.get(target)?.focus();
  }, [state.openId]);

  const openAndFocus = (index: number) => {
    const id = ids[index];
    if (id === undefined) return;
    if (state.openId === id) {
      firstInputs.current.get(id)?.focus();
      return;
    }
    pendingFocus.current = id;
    setState((old) => {
      const seen = new Set(old.seen);
      seen.add(id);
      return { ...old, openId: id, seen };
    });
  };

  const toggle = useCallback((id: string) => {
    setState((old) => {
      if (old.openId === id) {
        return { ...old, openId: null };
      }
      const seen = new Set(old.seen);
      seen.add(id);
      return { ...old, openId: id, seen };
    });
  }, []);

  const added = useCallback(() => {
    const id = nextId();
    pendingFocus.current = id;
    setState((old) => {
      const seen = new Set(old.seen);
      seen.add(id);
      return {
        ids: [...old.ids, id],
        openId: id,
        seen,
      };
    });
  }, []);

  const removed = useCallback((index: number) => {
    setState((old) => {
      const removedId = old.ids[index];
      if (removedId === undefined) return old;
      const nextIds = old.ids.filter((_, at) => at !== index);
      const seen = new Set(old.seen);
      seen.delete(removedId);
      return {
        ids: nextIds,
        openId: old.openId === removedId ? null : old.openId,
        seen,
      };
    });
  }, []);

  const movedUp = useCallback((index: number) => {
    if (index <= 0) return;
    setState((old) => {
      const prev = old.ids[index - 1];
      const curr = old.ids[index];
      if (prev === undefined || curr === undefined) return old;
      const nextIds = [...old.ids];
      nextIds[index - 1] = curr;
      nextIds[index] = prev;
      return { ...old, ids: nextIds };
    });
  }, []);

  return {
    ids,
    openId: state.openId,
    isSeen,
    openAndFocus,
    registerFirstInput,
    toggle,
    added,
    removed,
    movedUp,
  };
}
