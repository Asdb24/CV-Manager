import {
  useLayoutEffect,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import "./style.css";

export type ToastItem = Readonly<{
  id: string;
  threadId?: string | undefined;
  title: string;
  preview?: string | undefined;
  senderName?: string | undefined;
  createdAt?: string | undefined;
  tone?: "info" | "warning" | "urgent" | undefined;
  actionLabel?: string | undefined;
  hasAction?: boolean | undefined;
}>;

export type ToastStackProps = Readonly<{
  items: readonly ToastItem[];
  onDismiss: (id: string) => void;
  onDismissAll?: (() => void) | undefined;
  onOpen?: ((item: ToastItem) => void) | undefined;
  onPause?: ((id: string) => void) | undefined;
  onResume?: ((id: string) => void) | undefined;
  ariaLabel?: string | undefined;
}>;

export type ToastKeyDownEventLike = Readonly<{
  key: string;
  shiftKey?: boolean | undefined;
  isComposing?: boolean | undefined;
  preventDefault: () => void;
  stopPropagation: () => void;
}>;

export type HandleToastKeyDownOptions = Readonly<{
  itemId: string | null;
  hasOpenModalDialog: boolean;
  onDismiss: (id: string) => void;
  onDismissAll?: (() => void) | undefined;
}>;

export type ToastKeyDownOutcome = "dismiss-one" | "dismiss-all" | "ignored";

const DEFAULT_ARIA_LABEL = "Thông báo trong ứng dụng";

const MODAL_DIALOG_SELECTOR =
  'dialog[open], [role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"]';

const FOCUSABLE_IN_TOAST_SELECTOR =
  'button.cv-toast-action, button.cv-toast-dismiss, button, [href], [tabindex]:not([tabindex="-1"])';

export function formatToastAnnouncement(item: ToastItem | null): string {
  if (item === null) {
    return "";
  }
  const title = item.title.trim();
  const sender = item.senderName?.trim() ?? "";
  if (sender.length > 0 && title.length > 0) {
    return `Tin mới từ ${sender}: ${title}`;
  }
  if (sender.length > 0) {
    return `Tin mới từ ${sender}`;
  }
  if (title.length > 0) {
    return `Thông báo mới: ${title}`;
  }
  return "Thông báo mới";
}

export function handleToastKeyDown(
  event: ToastKeyDownEventLike,
  options: HandleToastKeyDownOptions,
): ToastKeyDownOutcome {
  if (
    event.key !== "Escape" ||
    event.isComposing === true ||
    options.hasOpenModalDialog
  ) {
    return "ignored";
  }

  if (event.shiftKey === true && options.onDismissAll !== undefined) {
    event.preventDefault();
    event.stopPropagation();
    options.onDismissAll();
    return "dismiss-all";
  }

  if (options.itemId !== null && options.itemId.length > 0) {
    event.preventDefault();
    event.stopPropagation();
    options.onDismiss(options.itemId);
    return "dismiss-one";
  }

  return "ignored";
}

// A card's auto-close timer runs again only when the pointer is off the card and
// focus is outside it: leaving one while still in the other keeps it paused.
export function shouldResumeToastTimer(state: {
  hovered: boolean;
  focusInside: boolean;
}): boolean {
  return !state.hovered && !state.focusInside;
}

// The toast to focus once `removedId` has left the stack: the next one still
// shown after it, else the one before it, else null (focus goes back outside).
export function resolveNextToastFocusTarget(
  previous: readonly ToastItem[],
  next: readonly ToastItem[],
  removedId: string,
): string | null {
  const index = previous.findIndex((item) => item.id === removedId);
  if (index === -1) {
    return null;
  }
  const remaining = new Set(next.map((item) => item.id));
  const after = previous
    .slice(index + 1)
    .find((item) => remaining.has(item.id));
  if (after !== undefined) {
    return after.id;
  }
  const before = previous
    .slice(0, index)
    .reverse()
    .find((item) => remaining.has(item.id));
  return before?.id ?? null;
}

// The newest toast that was not in the stack before, so the live region speaks
// only when a toast arrives and not when one is closed.
export function findNewestAddedToast(
  previous: readonly ToastItem[],
  next: readonly ToastItem[],
): ToastItem | null {
  const known = new Set(previous.map((item) => item.id));
  for (let index = next.length - 1; index >= 0; index -= 1) {
    const item = next[index];
    if (item !== undefined && !known.has(item.id)) {
      return item;
    }
  }
  return null;
}

// What the live region holds after the stack changes: a toast that just
// arrived, else the current text while its toast is still shown, else nothing,
// so a closed toast's text does not linger for browse-mode readers. Emptying a
// polite region is silent.
export function resolveAnnouncedToast(
  previous: readonly ToastItem[],
  next: readonly ToastItem[],
  current: ToastItem | null,
): ToastItem | null {
  const added = findNewestAddedToast(previous, next);
  if (added !== null) {
    return added;
  }
  if (current !== null && next.some((item) => item.id === current.id)) {
    return current;
  }
  return null;
}

function hasOpenModalDialogInDocument(): boolean {
  if (typeof document === "undefined") {
    return false;
  }
  return document.querySelector(MODAL_DIALOG_SELECTOR) !== null;
}

type FocusInStack = Readonly<{ toastId: string | null }>;

type Announcement = Readonly<{
  items: readonly ToastItem[];
  item: ToastItem | null;
}>;

export function ToastStack({
  items,
  onDismiss,
  onDismissAll,
  onOpen,
  onPause,
  onResume,
  ariaLabel = DEFAULT_ARIA_LABEL,
}: ToastStackProps) {
  const sectionRef = useRef<HTMLElement | null>(null);
  const lastOutsideFocusRef = useRef<HTMLElement | null>(null);
  const focusInStackRef = useRef<FocusInStack | null>(null);
  const previousItemsRef = useRef<readonly ToastItem[]>(items);

  const [announcement, setAnnouncement] = useState<Announcement>(() => ({
    items,
    item: items.length > 0 ? (items[items.length - 1] ?? null) : null,
  }));
  if (announcement.items !== items) {
    setAnnouncement({
      items,
      item: resolveAnnouncedToast(announcement.items, items, announcement.item),
    });
  }

  const focusToastCard = (id: string): boolean => {
    const cards =
      sectionRef.current?.querySelectorAll<HTMLElement>("[data-toast-id]") ??
      [];
    for (const card of cards) {
      if (card.dataset.toastId === id) {
        const focusable = card.querySelector<HTMLElement>(
          FOCUSABLE_IN_TOAST_SELECTOR,
        );
        if (focusable !== null) {
          focusable.focus();
          return true;
        }
      }
    }
    return false;
  };

  const restoreOutsideFocus = () => {
    const target = lastOutsideFocusRef.current;
    if (target !== null && target.isConnected) {
      target.focus();
    }
  };

  // Whoever removed a toast (its close button, Escape, "Đóng tất cả", the cap
  // on visible toasts or opening its thread), focus inside the stack must not
  // fall to the page body: move it to the next toast or back to where it was.
  useLayoutEffect(() => {
    const previous = previousItemsRef.current;
    previousItemsRef.current = items;
    const focusInStack = focusInStackRef.current;
    if (focusInStack === null || typeof document === "undefined") {
      return;
    }
    const active = document.activeElement;
    if (active !== null && active !== document.body && active.isConnected) {
      return;
    }
    focusInStackRef.current = null;
    const nextId =
      focusInStack.toastId !== null
        ? resolveNextToastFocusTarget(previous, items, focusInStack.toastId)
        : (items[0]?.id ?? null);
    if (nextId === null || !focusToastCard(nextId)) {
      restoreOutsideFocus();
    }
  }, [items]);

  const handleFocusCapture = (event: FocusEvent<HTMLElement>) => {
    const related = event.relatedTarget;
    if (
      related instanceof HTMLElement &&
      !sectionRef.current?.contains(related)
    ) {
      lastOutsideFocusRef.current = related;
    }
    const card =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>("[data-toast-id]")
        : null;
    focusInStackRef.current = { toastId: card?.dataset.toastId ?? null };
  };

  const handleBlurCapture = (event: FocusEvent<HTMLElement>) => {
    const related = event.relatedTarget;
    if (related instanceof Node && sectionRef.current?.contains(related)) {
      return;
    }
    if (related !== null) {
      focusInStackRef.current = null;
      return;
    }
    // No new target: the window lost focus, a blank area was clicked, or the
    // focused toast was just removed. A removal is handled by the layout effect
    // of the same commit, which runs before this microtask.
    const lost = focusInStackRef.current;
    queueMicrotask(() => {
      if (focusInStackRef.current === lost) {
        focusInStackRef.current = null;
      }
    });
  };

  const handleLocalKeyDown = (
    event: ReactKeyboardEvent<HTMLElement>,
    itemId: string | null,
  ) => {
    handleToastKeyDown(
      {
        key: event.key,
        shiftKey: event.shiftKey,
        isComposing: event.nativeEvent.isComposing,
        preventDefault: () => {
          event.preventDefault();
        },
        stopPropagation: () => {
          event.stopPropagation();
        },
      },
      {
        itemId,
        hasOpenModalDialog: hasOpenModalDialogInDocument(),
        onDismiss,
        onDismissAll,
      },
    );
  };

  return (
    <>
      <div
        className="cv-toast-live-region"
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        {announcement.item !== null ? (
          <span key={announcement.item.id}>
            {formatToastAnnouncement(announcement.item)}
          </span>
        ) : null}
      </div>
      {items.length > 0 ? (
        <section
          ref={sectionRef}
          className="cv-toast-stack"
          aria-label={ariaLabel}
          onFocusCapture={handleFocusCapture}
          onBlurCapture={handleBlurCapture}
          onKeyDown={(event) => {
            handleLocalKeyDown(event, null);
          }}
        >
          {items.length > 1 && onDismissAll !== undefined ? (
            <div className="cv-toast-header-bar">
              <button
                type="button"
                className="cv-toast-dismiss-all"
                title="Đóng tất cả thông báo (Shift+Esc)"
                onClick={onDismissAll}
              >
                Đóng tất cả
              </button>
            </div>
          ) : null}
          {items.map((item) => {
            const tone = item.tone ?? "info";
            return (
              <article
                key={item.id}
                className="cv-toast-card"
                data-toast-id={item.id}
                data-tone={tone}
                onKeyDown={(event) => {
                  handleLocalKeyDown(event, item.id);
                }}
                onMouseEnter={() => {
                  onPause?.(item.id);
                }}
                onMouseLeave={(event) => {
                  const activeEl =
                    typeof document !== "undefined"
                      ? document.activeElement
                      : null;
                  const focusInside =
                    activeEl !== null && event.currentTarget.contains(activeEl);
                  if (shouldResumeToastTimer({ hovered: false, focusInside })) {
                    onResume?.(item.id);
                  }
                }}
                onFocus={() => {
                  onPause?.(item.id);
                }}
                onBlur={(event) => {
                  const related = event.relatedTarget;
                  const focusInside =
                    related instanceof Node &&
                    event.currentTarget.contains(related);
                  const hovered = event.currentTarget.matches(":hover");
                  if (shouldResumeToastTimer({ hovered, focusInside })) {
                    onResume?.(item.id);
                  }
                }}
              >
                <div className="cv-toast-header">
                  <div className="cv-toast-heading">
                    <p className="cv-toast-title">{item.title}</p>
                    {item.senderName ? (
                      <p className="cv-toast-sender">{item.senderName}</p>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    className="cv-toast-dismiss"
                    aria-label="Đóng thông báo"
                    onClick={() => {
                      onDismiss(item.id);
                    }}
                  >
                    <span aria-hidden="true">×</span>
                  </button>
                </div>

                {item.preview ? (
                  <p className="cv-toast-preview">{item.preview}</p>
                ) : null}

                {onOpen !== undefined && item.hasAction === true ? (
                  <div className="cv-toast-actions">
                    <button
                      type="button"
                      className="cv-toast-action"
                      onClick={() => {
                        onOpen(item);
                      }}
                    >
                      {item.actionLabel ?? "Xem ngay"}
                    </button>
                  </div>
                ) : null}
              </article>
            );
          })}
        </section>
      ) : null}
    </>
  );
}
