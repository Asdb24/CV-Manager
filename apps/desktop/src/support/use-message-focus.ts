import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { focusLost } from "../focus";
import type {
  LoadStatus,
  SupportControllerContext,
  SupportScrollPlan,
} from "./controller";
import {
  nextFocusTargetAfterDelete,
  scrollTopAfterPrepend,
  type DeleteFocusTarget,
  type SupportMessageRecord,
  type SupportThreadActivityStatus,
} from "./model";

function findMessageCard(
  container: HTMLElement | null,
  messageId: string,
): HTMLElement | null {
  if (!container) return null;
  const cards = container.querySelectorAll<HTMLElement>("[data-message-id]");
  return [...cards].find((el) => el.dataset.messageId === messageId) ?? null;
}

function focusMessageCardOrComposer(
  container: HTMLElement | null,
  messageId: string | null,
  composer: HTMLTextAreaElement | null,
  preventScroll = false,
): void {
  if (messageId) {
    const card = findMessageCard(container, messageId);
    if (card) {
      card.focus({ preventScroll });
      return;
    }
  }
  const fallback = container?.querySelector<HTMLElement>("[data-message-id]");
  if (fallback) {
    fallback.focus({ preventScroll });
    return;
  }
  composer?.focus();
}

interface UseMessageFocusParams {
  readonly resolvedAccess: SupportControllerContext["accessState"];
  readonly selectedThreadId: string | null;
  readonly activeThreadId: string | null;
  readonly activeThreadStatus: SupportThreadActivityStatus;
  readonly threadsStatus: LoadStatus;
  readonly messagesStatus: LoadStatus;
  readonly messagesItems: readonly SupportMessageRecord[];
  readonly onStreamNearBottomChange: (nearBottom: boolean) => void;
}

export interface SupportMessageFocus {
  readonly streamRef: RefObject<HTMLDivElement | null>;
  readonly composerRef: RefObject<HTMLTextAreaElement | null>;
  readonly threadListHeadingRef: RefObject<HTMLHeadingElement | null>;
  readonly chatHeadingRef: RefObject<HTMLHeadingElement | null>;
  readonly getVisibilityState: () => string;
  readonly getIsNearBottom: () => boolean;
  readonly captureStreamScrollHeight: () => number | null;
  readonly captureStreamScrollTop: () => number | null;
  readonly scheduleScrollPlan: (plan: SupportScrollPlan) => void;
  readonly focusComposer: () => void;
  readonly clearPendingComposerFocus: () => void;
  readonly preparePickerPick: (threadId: string, isNew: boolean) => void;
  readonly captureDialogOpener: () => void;
  readonly rememberFocusAfterDelete: (
    beforeItems: readonly SupportMessageRecord[],
    deletedMessageId: string,
  ) => void;
  readonly focusChatHeadingIfListHidden: () => void;
  readonly focusThreadListHeading: () => void;
  readonly onStreamScroll: () => void;
  readonly onDeleteDialogCloseAutoFocus: (event: Event) => void;
  readonly onPickerDialogCloseAutoFocus: (event: Event) => void;
}

export function useMessageFocus({
  resolvedAccess,
  selectedThreadId,
  activeThreadId,
  activeThreadStatus,
  threadsStatus,
  messagesStatus,
  messagesItems,
  onStreamNearBottomChange,
}: UseMessageFocusParams): SupportMessageFocus {
  const [scrollPlanSeq, setScrollPlanSeq] = useState(0);

  const streamRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const threadListHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const chatHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const isNearBottomRef = useRef(true);
  const scrollPlanCounterRef = useRef(0);
  const pendingScrollPlanRef = useRef<{
    plan: SupportScrollPlan;
    seq: number;
  } | null>(null);

  const dialogOpenerRef = useRef<HTMLElement | null>(null);
  const focusAfterDeleteRef = useRef<DeleteFocusTarget | null>(null);
  const pendingComposerFocusRef = useRef<{
    threadId: string;
    waitingForClose: boolean;
  } | null>(null);

  const onStreamNearBottomChangeRef = useRef(onStreamNearBottomChange);
  onStreamNearBottomChangeRef.current = onStreamNearBottomChange;

  const activeThreadStateRef = useRef({
    activeThreadId,
    activeThreadStatus,
    messagesStatus,
    threadsStatus,
  });
  activeThreadStateRef.current = {
    activeThreadId,
    activeThreadStatus,
    messagesStatus,
    threadsStatus,
  };

  // Someone at the newest message stays there when the frame changes size: the pane comes back
  // from behind the list, a notice or a taller composer takes room, or the window shrinks.
  useEffect(() => {
    const el = streamRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (el.clientHeight === 0 || !isNearBottomRef.current) return;
      el.scrollTop = el.scrollHeight;
      onStreamNearBottomChangeRef.current(true);
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
    };
  }, [activeThreadId, resolvedAccess]);

  useLayoutEffect(() => {
    const entry = pendingScrollPlanRef.current;
    const el = streamRef.current;
    if (!entry || !el) return;
    pendingScrollPlanRef.current = null;
    if (entry.plan.kind === "bottom") {
      el.scrollTop = el.scrollHeight;
      isNearBottomRef.current = true;
      if (entry.plan.focusNewestMessage) {
        const cards = el.querySelectorAll<HTMLElement>("[data-message-id]");
        const newest = cards[cards.length - 1];
        if (newest) newest.focus();
      }
      return;
    }
    if (entry.plan.beforeScrollHeight !== null) {
      el.scrollTop = scrollTopAfterPrepend(
        entry.plan.beforeScrollTop,
        entry.plan.beforeScrollHeight,
        el.scrollHeight,
      );
    }
    if (entry.plan.focusMessageId) {
      focusMessageCardOrComposer(
        el,
        entry.plan.focusMessageId,
        composerRef.current,
        true,
      );
    }
  }, [messagesItems, scrollPlanSeq]);

  useEffect(() => {
    const pending = pendingComposerFocusRef.current;
    if (!pending || pending.waitingForClose) return;
    if (
      activeThreadId === selectedThreadId &&
      activeThreadId !== pending.threadId
    ) {
      pendingComposerFocusRef.current = null;
      return;
    }
    if (activeThreadId !== pending.threadId) return;
    if (activeThreadStatus === "active") {
      pendingComposerFocusRef.current = null;
      if (
        typeof document !== "undefined" &&
        (document.activeElement === chatHeadingRef.current ||
          focusLost(document.activeElement, document.body))
      ) {
        composerRef.current?.focus();
      }
      return;
    }
    if (
      activeThreadStatus === "inactive" ||
      messagesStatus === "error" ||
      threadsStatus === "error"
    ) {
      pendingComposerFocusRef.current = null;
      if (
        typeof document !== "undefined" &&
        focusLost(document.activeElement, document.body)
      ) {
        chatHeadingRef.current?.focus();
      }
    }
  }, [
    activeThreadId,
    activeThreadStatus,
    selectedThreadId,
    messagesStatus,
    threadsStatus,
  ]);

  return {
    streamRef,
    composerRef,
    threadListHeadingRef,
    chatHeadingRef,
    getVisibilityState: () => {
      // One column with the list in front: the messages are on screen for nobody, so an
      // arrival must stay unread.
      if (streamRef.current?.clientHeight === 0) return "hidden";
      return typeof document !== "undefined"
        ? document.visibilityState
        : "visible";
    },
    getIsNearBottom: () => isNearBottomRef.current,
    captureStreamScrollHeight: () => streamRef.current?.scrollHeight ?? null,
    captureStreamScrollTop: () => streamRef.current?.scrollTop ?? null,
    scheduleScrollPlan: (plan) => {
      if (plan.kind === "bottom") {
        isNearBottomRef.current = true;
      }
      scrollPlanCounterRef.current += 1;
      pendingScrollPlanRef.current = {
        plan,
        seq: scrollPlanCounterRef.current,
      };
      setScrollPlanSeq(scrollPlanCounterRef.current);
    },
    focusComposer: () => {
      composerRef.current?.focus();
    },
    clearPendingComposerFocus: () => {
      pendingComposerFocusRef.current = null;
    },
    preparePickerPick: (threadId, isNew) => {
      pendingComposerFocusRef.current = isNew
        ? { threadId, waitingForClose: true }
        : null;
    },
    captureDialogOpener: () => {
      dialogOpenerRef.current =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
    },
    rememberFocusAfterDelete: (beforeItems, deletedMessageId) => {
      focusAfterDeleteRef.current = nextFocusTargetAfterDelete(
        beforeItems,
        deletedMessageId,
      );
    },
    focusChatHeadingIfListHidden: () => {
      requestAnimationFrame(() => {
        // One column: the button just pressed is hidden with the list.
        if (threadListHeadingRef.current?.offsetParent === null)
          chatHeadingRef.current?.focus();
      });
    },
    focusThreadListHeading: () => {
      requestAnimationFrame(() => {
        threadListHeadingRef.current?.focus();
      });
    },
    onStreamScroll: () => {
      const el = streamRef.current;
      if (!el) return;
      const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight <= 64;
      isNearBottomRef.current = nearBottom;
      onStreamNearBottomChangeRef.current(nearBottom);
    },
    onDeleteDialogCloseAutoFocus: (event) => {
      event.preventDefault();
      const target = focusAfterDeleteRef.current;
      focusAfterDeleteRef.current = null;
      const opener = dialogOpenerRef.current;
      dialogOpenerRef.current = null;
      if (target) {
        if (target.kind === "composer") {
          composerRef.current?.focus();
        } else {
          focusMessageCardOrComposer(
            streamRef.current,
            target.id,
            composerRef.current,
          );
        }
        return;
      }
      if (opener && opener.isConnected) {
        opener.focus();
      } else {
        composerRef.current?.focus();
      }
    },
    onPickerDialogCloseAutoFocus: (event) => {
      event.preventDefault();
      const opener = dialogOpenerRef.current;
      dialogOpenerRef.current = null;
      const pending = pendingComposerFocusRef.current;
      if (pending) {
        const current = activeThreadStateRef.current;
        if (
          current.activeThreadId === pending.threadId &&
          current.activeThreadStatus === "active"
        ) {
          pendingComposerFocusRef.current = null;
          (composerRef.current ?? chatHeadingRef.current)?.focus();
          return;
        }
        if (
          current.activeThreadId === pending.threadId &&
          (current.activeThreadStatus === "inactive" ||
            current.messagesStatus === "error" ||
            current.threadsStatus === "error")
        ) {
          pendingComposerFocusRef.current = null;
          chatHeadingRef.current?.focus();
          return;
        }
        pending.waitingForClose = false;
        chatHeadingRef.current?.focus();
        return;
      }
      // In one column the opener is still there but hidden with the list.
      if (opener?.isConnected && opener.offsetParent !== null) {
        opener.focus();
      } else {
        (composerRef.current ?? chatHeadingRef.current)?.focus();
      }
    },
  };
}
