import { useEffect, useRef, type RefObject } from "react";
import type { DraftSnapshot, PositionOpenRequest } from "./workspace-store";

/** Opens the position another screen asked for, under the same rules as a click in the list. */
export function usePositionOpenRequest({
  openRequest,
  onOpenRequestTaken,
  companyId,
  selectionLocked,
  selected,
  loading,
  dirty,
  restoredRef,
  focusSelectedHeadingRef,
  onBlocked,
  onOpen,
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
  focusSelectedHeadingRef: RefObject<boolean>;
  onBlocked: (message: string) => void;
  onOpen: (positionId: string) => void;
  onRefresh: () => void;
}) {
  const handled = useRef<PositionOpenRequest | null>(null);
  // Runs after every render; the ref takes each request once.
  useEffect(() => {
    if (
      openRequest === null ||
      openRequest.companyId !== companyId ||
      handled.current === openRequest
    ) {
      return;
    }
    handled.current = openRequest;
    onOpenRequestTaken?.();
    if (selectionLocked) {
      onBlocked(
        "Chưa mở được vị trí vừa chọn vì thao tác trước chưa xong. Hãy mở vị trí đó từ danh sách sau khi thao tác xong.",
      );
      return;
    }
    if (openRequest.positionId !== selected) {
      // Until the saved records are read, only the restored snapshot knows whether the draft is saved.
      const unsaved = restoredRef.current?.dirty ?? dirty;
      if (
        unsaved &&
        !window.confirm("Nội dung chưa lưu. Bạn muốn rời phần đang sửa?")
      ) {
        return;
      }
      onOpen(openRequest.positionId);
    } else if (!loading) {
      onRefresh();
    }
    focusSelectedHeadingRef.current = true;
  });
}
