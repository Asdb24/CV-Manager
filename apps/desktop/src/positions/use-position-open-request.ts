import { useEffect, useRef, useState, type RefObject } from "react";
import type { PositionTab } from "./use-position-tab";
import type { DraftSnapshot, PositionOpenRequest } from "./workspace-store";
import type { OpenedPositionFocus } from "./next-step-focus";

/**
 * Opens the position another screen asked for, under the same rules as a click in the list.
 * Returns true while a refused request is still unanswered: the user has opened no position since.
 */
export function usePositionOpenRequest({
  openRequest,
  onOpenRequestTaken,
  companyId,
  selectionLocked,
  selected,
  loading,
  dirty,
  restoredRef,
  focusOpenedRef,
  handoffHandledPositionRef,
  onOpen,
  onSelectTab,
  onRefresh,
}: {
  openRequest: PositionOpenRequest | null;
  onOpenRequestTaken: (() => void) | undefined;
  companyId: string;
  selectionLocked: boolean;
  selected: string | null;
  loading: boolean;
  dirty: boolean;
  restoredRef: RefObject<DraftSnapshot | undefined>;
  focusOpenedRef: RefObject<OpenedPositionFocus | null>;
  handoffHandledPositionRef?: RefObject<string | null> | undefined;
  onOpen: (positionId: string, tab: PositionTab | null) => void;
  onSelectTab?: ((tab: PositionTab | null) => void) | undefined;
  onRefresh: () => void;
}): boolean {
  // Its own state: a load or a settled command clears the shared message.
  const [refusedOn, setRefusedOn] = useState<{
    selected: string | null;
  } | null>(null);
  const handled = useRef<PositionOpenRequest | null>(null);
  // Runs after every render; the ref takes each request once.
  useEffect(() => {
    const handoffPositionId = handoffHandledPositionRef?.current ?? null;
    if (handoffHandledPositionRef) {
      handoffHandledPositionRef.current = null;
    }
    if (
      openRequest === null ||
      openRequest.companyId !== companyId ||
      handled.current === openRequest
    ) {
      return;
    }
    handled.current = openRequest;
    onOpenRequestTaken?.();
    if (handoffPositionId === openRequest.positionId) {
      return;
    }
    if (selectionLocked) {
      setRefusedOn({ selected });
      return;
    }
    setRefusedOn(null);
    if (openRequest.positionId !== selected) {
      // Until the saved records are read, only the restored snapshot knows whether the draft is saved.
      const unsaved = restoredRef.current?.dirty ?? dirty;
      if (
        unsaved &&
        !window.confirm("Nội dung chưa lưu. Bạn muốn rời phần đang sửa?")
      ) {
        return;
      }
      onOpen(openRequest.positionId, openRequest.tab ?? null);
    } else {
      if (openRequest.tab) onSelectTab?.(openRequest.tab);
      if (!loading) onRefresh();
    }
    focusOpenedRef.current = "heading";
  });
  return refusedOn !== null && refusedOn.selected === selected;
}
