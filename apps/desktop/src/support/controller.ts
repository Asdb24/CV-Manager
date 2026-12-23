import {
  SUPPORT_DEFAULT_PAGE,
  applyMessagePageArrival,
  classifySendError,
  highestSeq,
  mergeOlderMessages,
  newIdempotencyKey as defaultNewIdempotencyKey,
  resolveSendOperation,
  resolveSupportThreadActivityStatus,
  sortAndDedupeMessages,
  validateChatBody,
  type PendingSendOperation,
  type SupportDeletion,
  type SupportMessagePage,
  type SupportMessageRecord,
  type SupportMessageSent,
  type SupportReadState,
  type SupportThreadList,
  type SupportThreadSummary,
} from "./model";

export type LoadStatus = "idle" | "loading" | "ready" | "error";

export interface SupportThreadsViewState {
  readonly status: LoadStatus;
  readonly items: readonly SupportThreadSummary[];
}

export interface SupportMessagesViewState {
  readonly status: LoadStatus;
  readonly error: string;
  readonly items: readonly SupportMessageRecord[];
  readonly hasMore: boolean;
  readonly loadingMore: boolean;
  readonly hasNewBelow: boolean;
  readonly announcement: string;
  readonly announcementNonce: number;
}

export interface SupportComposerViewState {
  readonly draft: string;
  readonly sending: boolean;
  readonly error: string;
}

export const EMPTY_MESSAGES_STATE: SupportMessagesViewState = {
  status: "idle",
  error: "",
  items: [],
  hasMore: false,
  loadingMore: false,
  hasNewBelow: false,
  announcement: "",
  announcementNonce: 0,
};

export interface SupportApiClient {
  listThreads(signal: AbortSignal): Promise<SupportThreadList>;
  listMessages(
    staffUserId: string,
    options: { before?: number | null; limit?: number },
    signal: AbortSignal,
  ): Promise<SupportMessagePage>;
  sendMessage(
    staffUserId: string,
    body: string,
    idempotencyKey: string,
    signal: AbortSignal,
  ): Promise<SupportMessageSent>;
  markRead(
    staffUserId: string,
    throughSeq: number,
    signal: AbortSignal,
  ): Promise<SupportReadState>;
  deleteMessage(
    messageId: string,
    idempotencyKey: string,
    signal: AbortSignal,
  ): Promise<SupportDeletion>;
}

export interface SupportControllerContext {
  readonly authority: string;
  readonly viewerUserId: string;
  readonly accessState: "loading" | "ready" | "denied" | "error";
  readonly canManage: boolean;
  readonly canRead: boolean;
  readonly canWrite: boolean;
  readonly selectedThreadId: string | null;
  readonly confirmedActiveThreadId?: string | null | undefined;
  readonly blocked: boolean;
}

export interface SupportControllerState {
  readonly activeThreadId: string | null;
  readonly threads: SupportThreadsViewState;
  readonly messages: SupportMessagesViewState;
  readonly draftByThread: Readonly<Record<string, string>>;
  readonly sendingByThread: Readonly<Record<string, boolean>>;
  readonly sendErrorByThread: Readonly<Record<string, string>>;
  readonly composer: SupportComposerViewState;
  readonly actionNotice: string;
  readonly nextBefore: number | null;
}

export type SupportScrollPlan =
  | Readonly<{ kind: "bottom"; focusNewestMessage: boolean }>
  | Readonly<{
      kind: "restore_older";
      beforeScrollHeight: number | null;
      beforeScrollTop: number | null;
      focusMessageId: string | null;
    }>;

export interface SupportControllerDeps {
  readonly client: SupportApiClient;
  readonly newIdempotencyKey?: () => string;
  readonly getVisibilityState?: () => string;
  readonly getIsNearBottom?: () => boolean;
  readonly captureStreamScrollHeight?: () => number | null;
  readonly captureStreamScrollTop?: () => number | null;
  readonly onStateChange: (state: SupportControllerState) => void;
  readonly onSelectThread?: (
    staffUserId: string | null,
    options?: { replace?: boolean },
  ) => void;
  readonly onAccessProblem?: (status: number, notice?: string) => void;
  readonly onUnreadChanged?: () => void;
  readonly onScrollPlan?: (plan: SupportScrollPlan) => void;
  readonly onFocusAfterSend?: () => void;
}

const isAbortError = (err: unknown): boolean =>
  err instanceof DOMException && err.name === "AbortError";

function readApiError(
  err: unknown,
): { status: number; code: string | null } | null {
  if (
    typeof err === "object" &&
    err !== null &&
    "status" in err &&
    typeof err.status === "number"
  ) {
    const rawCode = "code" in err ? err.code : undefined;
    return {
      status: err.status,
      code: typeof rawCode === "string" ? rawCode : null,
    };
  }
  return null;
}

function resolveActiveThreadId(
  ctx: SupportControllerContext,
  autoSelectedThreadId: string | null,
): string | null {
  if (ctx.canManage) {
    return ctx.selectedThreadId ?? autoSelectedThreadId;
  }
  return ctx.viewerUserId || null;
}

export class SupportController {
  private readonly deps: SupportControllerDeps;
  private readonly makeKey: () => string;
  private disposed = false;
  private initialized = false;

  private ctx: SupportControllerContext = {
    authority: "",
    viewerUserId: "",
    accessState: "loading",
    canManage: false,
    canRead: false,
    canWrite: false,
    selectedThreadId: null,
    blocked: false,
  };

  private autoSelectedThreadId: string | null = null;
  private threads: SupportThreadsViewState = { status: "idle", items: [] };
  private messages: SupportMessagesViewState = EMPTY_MESSAGES_STATE;
  private draftByThread: Record<string, string> = {};
  private sendingByThread: Record<string, boolean> = {};
  private sendErrorByThread: Record<string, string> = {};
  private pendingSendByThread: Record<string, PendingSendOperation | null> = {};
  private prevMaxSeqByThread: Record<string, number | undefined> = {};
  // Highest seq shown before a send that skipped unloaded messages, kept
  // until the next latest page is applied: the appended sent message must
  // not pass for continuous history when that page is joined.
  private historyMaxSeqByThread: Record<string, number | undefined> = {};
  private lastReadByThread: Record<string, number> = {};
  private inFlightReadByThread = new Map<
    string,
    { seq: number; ctrl: AbortController }
  >();
  private deleteKey: { messageId: string; key: string } | null = null;
  private actionNotice = "";
  private nextBefore: number | null = null;
  private nearBottom = true;

  private threadsCtrl: AbortController | null = null;
  private threadsGen = 0;
  private threadsRerun = false;
  private threadsMutationGen = 0;

  private messagesCtrl: AbortController | null = null;
  private messagesGen = 0;
  private messagesInFlightThreadId: string | null = null;
  private messagesRerun = false;
  private messageMutationGen = 0;

  private olderCtrl: AbortController | null = null;
  private olderGen = 0;

  private sendCtrls = new Map<string, AbortController>();
  private auxCtrls = new Set<AbortController>();

  constructor(deps: SupportControllerDeps) {
    this.deps = deps;
    this.makeKey = deps.newIdempotencyKey ?? defaultNewIdempotencyKey;
  }

  isDisposed(): boolean {
    return this.disposed;
  }

  getState(): SupportControllerState {
    const activeThreadId = resolveActiveThreadId(
      this.ctx,
      this.autoSelectedThreadId,
    );
    return {
      activeThreadId,
      threads: this.threads,
      messages: this.messages,
      draftByThread: this.draftByThread,
      sendingByThread: this.sendingByThread,
      sendErrorByThread: this.sendErrorByThread,
      composer: {
        draft: activeThreadId ? (this.draftByThread[activeThreadId] ?? "") : "",
        sending: activeThreadId
          ? Boolean(this.sendingByThread[activeThreadId])
          : false,
        error: activeThreadId
          ? (this.sendErrorByThread[activeThreadId] ?? "")
          : "",
      },
      actionNotice: this.actionNotice,
      nextBefore: this.nextBefore,
    };
  }

  private emit(): void {
    if (this.disposed) return;
    this.deps.onStateChange(this.getState());
  }

  private isThreadActive(staffUserId: string): boolean {
    const summary =
      this.threads.items.find((t) => t.staff_user_id === staffUserId) ?? null;
    return (
      resolveSupportThreadActivityStatus({
        canManage: this.ctx.canManage,
        activeThreadId: staffUserId,
        activeSummary: summary,
        confirmedActiveThreadId: this.ctx.confirmedActiveThreadId ?? null,
      }) === "active"
    );
  }

  private getVisibilityState(): string {
    if (this.deps.getVisibilityState) return this.deps.getVisibilityState();
    return typeof document !== "undefined"
      ? document.visibilityState
      : "visible";
  }

  private getIsNearBottom(): boolean {
    if (this.deps.getIsNearBottom) return this.deps.getIsNearBottom();
    return this.nearBottom;
  }

  private isRunStale(
    signal: AbortSignal,
    authority: string,
    gen?: number,
    currentGen?: number,
    expectedThreadId?: string,
  ): boolean {
    if (this.disposed || signal.aborted || this.ctx.authority !== authority) {
      return true;
    }
    if (gen !== undefined && currentGen !== undefined && gen !== currentGen) {
      return true;
    }
    if (
      expectedThreadId !== undefined &&
      resolveActiveThreadId(this.ctx, this.autoSelectedThreadId) !==
        expectedThreadId
    ) {
      return true;
    }
    return false;
  }

  private takeThreadsRerun(gen: number, authority: string): boolean {
    if (
      this.disposed ||
      gen !== this.threadsGen ||
      this.ctx.authority !== authority ||
      !this.threadsRerun
    ) {
      return false;
    }
    this.threadsRerun = false;
    return true;
  }

  private takeMessagesRerun(
    gen: number,
    authority: string,
    staffUserId: string,
  ): boolean {
    if (
      this.disposed ||
      gen !== this.messagesGen ||
      this.ctx.authority !== authority ||
      !this.messagesRerun ||
      resolveActiveThreadId(this.ctx, this.autoSelectedThreadId) !== staffUserId
    ) {
      return false;
    }
    this.messagesRerun = false;
    return true;
  }

  private abortAllRequests(): void {
    this.threadsCtrl?.abort();
    this.threadsCtrl = null;
    this.threadsRerun = false;
    this.threadsGen += 1;

    this.messagesCtrl?.abort();
    this.messagesCtrl = null;
    this.messagesInFlightThreadId = null;
    this.messagesRerun = false;
    this.messagesGen += 1;

    this.olderCtrl?.abort();
    this.olderCtrl = null;
    this.olderGen += 1;

    for (const ctrl of this.sendCtrls.values()) ctrl.abort();
    this.sendCtrls.clear();

    for (const ctrl of this.auxCtrls) ctrl.abort();
    this.auxCtrls.clear();
    this.inFlightReadByThread.clear();
  }

  private resetAuthorityState(): void {
    this.abortAllRequests();
    this.autoSelectedThreadId = null;
    this.threads = { status: "idle", items: [] };
    this.messages = EMPTY_MESSAGES_STATE;
    this.draftByThread = {};
    this.sendingByThread = {};
    this.sendErrorByThread = {};
    this.pendingSendByThread = {};
    this.prevMaxSeqByThread = {};
    this.historyMaxSeqByThread = {};
    this.lastReadByThread = {};
    this.deleteKey = null;
    this.actionNotice = "";
    this.nextBefore = null;
    this.nearBottom = true;
  }

  syncContext(nextCtx: SupportControllerContext): void {
    if (this.disposed) return;
    const prevCtx = this.ctx;
    const prevActiveThreadId = this.initialized
      ? resolveActiveThreadId(prevCtx, this.autoSelectedThreadId)
      : null;

    const authorityChanged =
      !this.initialized || nextCtx.authority !== prevCtx.authority;
    if (authorityChanged) {
      this.resetAuthorityState();
    }

    this.initialized = true;
    this.ctx = nextCtx;

    const prevReadyManage =
      !authorityChanged && prevCtx.accessState === "ready" && prevCtx.canManage;
    const nextReadyManage =
      this.ctx.accessState === "ready" && this.ctx.canManage;
    const returnedToThreadIndex =
      !authorityChanged &&
      nextReadyManage &&
      prevCtx.selectedThreadId !== null &&
      this.ctx.selectedThreadId === null;
    let latchFromCachedThreads: string | null = null;
    if (returnedToThreadIndex) {
      const topId = this.threads.items[0]?.staff_user_id ?? null;
      if (topId !== null) {
        this.autoSelectedThreadId = topId;
        latchFromCachedThreads = topId;
      } else {
        this.autoSelectedThreadId = null;
      }
    }

    const nextActiveThreadId = resolveActiveThreadId(
      this.ctx,
      this.autoSelectedThreadId,
    );
    const prevReadyRead =
      !authorityChanged && prevCtx.accessState === "ready" && prevCtx.canRead;
    const nextReadyRead = this.ctx.accessState === "ready" && this.ctx.canRead;

    if (nextActiveThreadId !== prevActiveThreadId) {
      this.messagesCtrl?.abort();
      this.messagesCtrl = null;
      this.messagesInFlightThreadId = null;
      this.messagesRerun = false;
      this.messagesGen += 1;
      this.olderCtrl?.abort();
      this.olderCtrl = null;
      this.olderGen += 1;
      this.actionNotice = "";
      this.messages = EMPTY_MESSAGES_STATE;
      this.nextBefore = null;
      this.nearBottom = true;
    }

    this.emit();

    if (latchFromCachedThreads !== null) {
      this.deps.onSelectThread?.(latchFromCachedThreads, { replace: true });
    }

    if (
      nextReadyManage &&
      (!prevReadyManage ||
        this.threads.status === "idle" ||
        (returnedToThreadIndex && latchFromCachedThreads === null))
    ) {
      void this.loadThreads(false);
    }

    if (
      nextReadyRead &&
      nextActiveThreadId &&
      (!prevReadyRead ||
        nextActiveThreadId !== prevActiveThreadId ||
        this.messages.status === "idle")
    ) {
      void this.loadLatestMessages(nextActiveThreadId, true);
    }
  }

  async loadThreads(background: boolean): Promise<void> {
    if (
      this.disposed ||
      this.ctx.accessState !== "ready" ||
      !this.ctx.canManage
    ) {
      return;
    }

    if (background && this.threadsCtrl !== null) {
      this.threadsRerun = true;
      return;
    }
    if (!background && this.threadsCtrl !== null) {
      this.threadsCtrl.abort();
      this.threadsRerun = false;
    }

    const authority = this.ctx.authority;
    const startMutationGen = this.threadsMutationGen;
    const gen = ++this.threadsGen;
    const ctrl = new AbortController();
    this.threadsCtrl = ctrl;

    if (!background && this.threads.items.length === 0) {
      this.threads = { ...this.threads, status: "loading" };
      this.emit();
    }

    let shouldRerun = false;
    let rerunForeground = false;
    try {
      const res = await this.deps.client.listThreads(ctrl.signal);
      if (this.isRunStale(ctrl.signal, authority, gen, this.threadsGen)) {
        return;
      }

      if (this.threadsMutationGen !== startMutationGen) {
        // A mark-read landed after this list was read: its unread counts
        // are older than the ones shown. Read the list again the same way,
        // so a foreground read that fails still shows its error.
        if (background) this.threadsRerun = true;
        else rerunForeground = true;
      } else {
        this.threads = { status: "ready", items: res.items };
        for (const item of res.items) {
          this.lastReadByThread[item.staff_user_id] = Math.max(
            this.lastReadByThread[item.staff_user_id] ?? 0,
            item.read_seq,
          );
        }

        const firstId = res.items[0]?.staff_user_id ?? null;
        const shouldAutoLatch =
          this.ctx.selectedThreadId === null &&
          this.autoSelectedThreadId === null &&
          firstId !== null;

        if (shouldAutoLatch) {
          this.autoSelectedThreadId = firstId;
          this.emit();
          this.deps.onSelectThread?.(firstId, { replace: true });
          if (this.messages.status === "idle") {
            void this.loadLatestMessages(firstId, true);
          }
        } else {
          this.emit();
        }
      }
    } catch (err) {
      if (
        isAbortError(err) ||
        this.isRunStale(ctrl.signal, authority, gen, this.threadsGen)
      ) {
        return;
      }
      const apiErr = readApiError(err);
      if (apiErr) {
        this.deps.onAccessProblem?.(apiErr.status);
      }
      if (!background || this.threads.items.length === 0) {
        this.threads = { ...this.threads, status: "error" };
        this.emit();
      }
    } finally {
      if (this.threadsCtrl === ctrl) {
        this.threadsCtrl = null;
      }
      shouldRerun = this.takeThreadsRerun(gen, authority);
    }

    if (rerunForeground) {
      await this.loadThreads(false);
    } else if (shouldRerun) {
      await this.loadThreads(true);
    }
  }

  async loadLatestMessages(
    staffUserId: string,
    initial: boolean,
  ): Promise<void> {
    if (
      this.disposed ||
      this.ctx.accessState !== "ready" ||
      !this.ctx.canRead ||
      resolveActiveThreadId(this.ctx, this.autoSelectedThreadId) !== staffUserId
    ) {
      return;
    }

    if (
      !initial &&
      this.messagesCtrl !== null &&
      this.messagesInFlightThreadId === staffUserId
    ) {
      this.messagesRerun = true;
      return;
    }
    if (initial && this.messagesCtrl !== null) {
      this.messagesCtrl.abort();
      this.messagesRerun = false;
    }

    const authority = this.ctx.authority;
    const startMutationGen = this.messageMutationGen;
    const gen = ++this.messagesGen;
    const ctrl = new AbortController();
    this.messagesCtrl = ctrl;
    this.messagesInFlightThreadId = staffUserId;

    if (initial) {
      this.messages = {
        ...EMPTY_MESSAGES_STATE,
        status: "loading",
        announcementNonce: this.messages.announcementNonce,
      };
      this.emit();
    }

    let shouldRerun = false;
    let rerunAfterMutation = false;
    try {
      const page = await this.deps.client.listMessages(
        staffUserId,
        { limit: SUPPORT_DEFAULT_PAGE },
        ctrl.signal,
      );
      if (
        this.isRunStale(
          ctrl.signal,
          authority,
          gen,
          this.messagesGen,
          staffUserId,
        )
      ) {
        return;
      }

      if (this.messageMutationGen !== startMutationGen) {
        // A send or delete landed after this page was read: the page may
        // miss the sent message or still hold the deleted one. Read again.
        rerunAfterMutation = true;
      } else {
        const arrival = applyMessagePageArrival({
          previousItems: initial ? [] : this.messages.items,
          previousMaxSeq: initial
            ? undefined
            : this.prevMaxSeqByThread[staffUserId],
          page,
          initial,
          viewerUserId: this.ctx.viewerUserId,
          isNearBottom: this.getIsNearBottom(),
          visibilityState: this.getVisibilityState(),
          prevHasNewBelow: initial ? false : this.messages.hasNewBelow,
          historyMaxSeq: initial
            ? undefined
            : this.historyMaxSeqByThread[staffUserId],
        });
        this.prevMaxSeqByThread[staffUserId] = arrival.nextMaxSeq;
        this.historyMaxSeqByThread[staffUserId] = undefined;

        if (arrival.shouldAutoScroll) {
          this.nearBottom = true;
        }

        const nextAnnouncementNonce =
          arrival.announcement.length > 0
            ? this.messages.announcementNonce + 1
            : this.messages.announcementNonce;

        this.messages = {
          status: "ready",
          error: "",
          items: arrival.items,
          hasMore: arrival.resetCursor ? page.has_more : this.messages.hasMore,
          loadingMore: arrival.resetCursor ? false : this.messages.loadingMore,
          hasNewBelow: arrival.hasNewBelow,
          announcement: arrival.announcement,
          announcementNonce: nextAnnouncementNonce,
        };
        if (arrival.resetCursor) {
          // The history cursor starts over: an older page still in flight was
          // read from the old cursor and would leave a hidden gap if merged.
          this.olderCtrl?.abort();
          this.olderCtrl = null;
          this.olderGen += 1;
          this.nextBefore = page.next_before;
        }
        this.emit();

        if (arrival.shouldAutoScroll) {
          this.deps.onScrollPlan?.({
            kind: "bottom",
            focusNewestMessage: false,
          });
        }
        // Every page read retries an acknowledgement still owed, not only one
        // that scrolls: a mark-read that failed while the newest message was
        // in view would otherwise wait for the next message or scroll. The
        // call itself checks visibility, the bottom and what was acknowledged.
        await this.markReadIfBottomAndVisible(staffUserId, arrival.items);
      }
    } catch (err) {
      if (
        isAbortError(err) ||
        this.isRunStale(
          ctrl.signal,
          authority,
          gen,
          this.messagesGen,
          staffUserId,
        )
      ) {
        return;
      }
      const apiErr = readApiError(err);
      if (apiErr) {
        this.deps.onAccessProblem?.(apiErr.status);
        if (apiErr.status === 404) {
          this.messages = {
            ...EMPTY_MESSAGES_STATE,
            status: "error",
            error:
              "Không tìm thấy cuộc trò chuyện hoặc tài khoản không hợp lệ.",
            announcementNonce: this.messages.announcementNonce,
          };
          this.emit();
          return;
        }
      }
      if (initial) {
        this.messages = {
          ...EMPTY_MESSAGES_STATE,
          status: "error",
          error: "Chưa tải được tin nhắn. Vui lòng thử lại.",
          announcementNonce: this.messages.announcementNonce,
        };
        this.emit();
      }
    } finally {
      if (this.messagesCtrl === ctrl) {
        this.messagesCtrl = null;
        this.messagesInFlightThreadId = null;
      }
      shouldRerun = this.takeMessagesRerun(gen, authority, staffUserId);
    }

    if (rerunAfterMutation) {
      await this.loadLatestMessages(staffUserId, initial);
    } else if (shouldRerun) {
      await this.loadLatestMessages(staffUserId, false);
    }
  }

  async loadOlder(focusOnEndOfHistory = true): Promise<void> {
    const targetThreadId = resolveActiveThreadId(
      this.ctx,
      this.autoSelectedThreadId,
    );
    if (
      this.disposed ||
      !targetThreadId ||
      !this.messages.hasMore ||
      this.nextBefore === null ||
      this.messages.loadingMore
    ) {
      return;
    }

    this.olderCtrl?.abort();
    const authority = this.ctx.authority;
    const gen = ++this.olderGen;
    const ctrl = new AbortController();
    this.olderCtrl = ctrl;

    this.messages = { ...this.messages, loadingMore: true };
    this.actionNotice = "";
    this.emit();

    try {
      const page = await this.deps.client.listMessages(
        targetThreadId,
        { before: this.nextBefore, limit: SUPPORT_DEFAULT_PAGE },
        ctrl.signal,
      );
      if (
        this.isRunStale(
          ctrl.signal,
          authority,
          gen,
          this.olderGen,
          targetThreadId,
        )
      ) {
        return;
      }

      const beforeScrollHeight =
        this.deps.captureStreamScrollHeight?.() ?? null;
      const beforeScrollTop = this.deps.captureStreamScrollTop?.() ?? null;
      const previousIds = new Set(this.messages.items.map((m) => m.id));
      const merged = mergeOlderMessages(this.messages.items, page.items);
      const newlyPrepended = merged.find((m) => !previousIds.has(m.id));
      const focusMessageId =
        !page.has_more && focusOnEndOfHistory
          ? (newlyPrepended?.id ?? merged[0]?.id ?? null)
          : null;

      this.messages = {
        ...this.messages,
        items: merged,
        hasMore: page.has_more,
        loadingMore: false,
      };
      this.nextBefore = page.next_before;
      this.emit();
      this.deps.onScrollPlan?.({
        kind: "restore_older",
        beforeScrollHeight,
        beforeScrollTop,
        focusMessageId,
      });
    } catch (err) {
      if (
        isAbortError(err) ||
        this.isRunStale(
          ctrl.signal,
          authority,
          gen,
          this.olderGen,
          targetThreadId,
        )
      ) {
        return;
      }
      const apiErr = readApiError(err);
      if (apiErr) this.deps.onAccessProblem?.(apiErr.status);
      this.messages = { ...this.messages, loadingMore: false };
      this.actionNotice = "Chưa tải thêm được tin nhắn cũ hơn.";
      this.emit();
    } finally {
      if (this.olderCtrl === ctrl) {
        this.olderCtrl = null;
      }
    }
  }

  pollTick(): void {
    if (
      this.disposed ||
      this.ctx.accessState !== "ready" ||
      !this.ctx.canRead
    ) {
      return;
    }
    if (this.ctx.canManage) {
      void this.loadThreads(true);
    }
    const activeThreadId = resolveActiveThreadId(
      this.ctx,
      this.autoSelectedThreadId,
    );
    if (activeThreadId) {
      void this.loadLatestMessages(activeThreadId, false);
    }
  }

  handleStreamScroll(nearBottom: boolean): void {
    if (this.disposed) return;
    const activeThreadId = resolveActiveThreadId(
      this.ctx,
      this.autoSelectedThreadId,
    );
    if (!activeThreadId) return;
    this.nearBottom = nearBottom;
    if (nearBottom) {
      if (this.messages.hasNewBelow) {
        this.messages = {
          ...this.messages,
          hasNewBelow: false,
          announcement: "",
        };
        this.emit();
      }
      void this.markReadIfBottomAndVisible(activeThreadId, this.messages.items);
    }
  }

  jumpToLatest(): void {
    if (this.disposed) return;
    const activeThreadId = resolveActiveThreadId(
      this.ctx,
      this.autoSelectedThreadId,
    );
    this.nearBottom = true;
    this.messages = {
      ...this.messages,
      hasNewBelow: false,
      announcement: "",
    };
    this.emit();
    this.deps.onScrollPlan?.({ kind: "bottom", focusNewestMessage: true });
    if (activeThreadId) {
      void this.markReadIfBottomAndVisible(activeThreadId, this.messages.items);
      if (this.messages.items.length > SUPPORT_DEFAULT_PAGE) {
        void this.loadLatestMessages(activeThreadId, false);
      }
    }
  }

  handleVisibilityVisible(): void {
    if (this.disposed) return;
    const activeThreadId = resolveActiveThreadId(
      this.ctx,
      this.autoSelectedThreadId,
    );
    if (!activeThreadId || !this.getIsNearBottom()) return;
    void this.markReadIfBottomAndVisible(activeThreadId, this.messages.items);
  }

  async markReadIfBottomAndVisible(
    staffUserId: string,
    list: readonly SupportMessageRecord[],
  ): Promise<void> {
    if (this.disposed || this.getVisibilityState() === "hidden") return;
    if (!this.getIsNearBottom()) return;
    // While a sent message sits past history not yet read, only the history
    // read without a break has been seen: acknowledge no further than that.
    const gapCap = this.historyMaxSeqByThread[staffUserId];
    const maxSeq =
      gapCap === undefined
        ? highestSeq(list)
        : Math.min(highestSeq(list), gapCap);
    const acknowledgedOrInFlight = Math.max(
      this.lastReadByThread[staffUserId] ?? 0,
      this.inFlightReadByThread.get(staffUserId)?.seq ?? 0,
    );
    if (maxSeq <= 0 || maxSeq <= acknowledgedOrInFlight) {
      return;
    }

    const authority = this.ctx.authority;
    const ctrl = new AbortController();
    this.auxCtrls.add(ctrl);
    this.inFlightReadByThread.set(staffUserId, { seq: maxSeq, ctrl });
    try {
      const res = await this.deps.client.markRead(
        staffUserId,
        maxSeq,
        ctrl.signal,
      );
      if (this.isRunStale(ctrl.signal, authority)) {
        return;
      }
      this.lastReadByThread[staffUserId] = Math.max(
        this.lastReadByThread[staffUserId] ?? 0,
        res.read_seq,
      );
      this.threadsMutationGen += 1;
      this.threads = {
        ...this.threads,
        items: this.threads.items.map((t) =>
          t.staff_user_id === staffUserId
            ? { ...t, read_seq: res.read_seq, unread: res.unread }
            : t,
        ),
      };
      this.emit();
      this.deps.onUnreadChanged?.();
    } catch (err) {
      if (isAbortError(err) || this.isRunStale(ctrl.signal, authority)) {
        return;
      }
      const apiErr = readApiError(err);
      if (apiErr) this.deps.onAccessProblem?.(apiErr.status);
    } finally {
      this.auxCtrls.delete(ctrl);
      if (this.inFlightReadByThread.get(staffUserId)?.ctrl === ctrl) {
        this.inFlightReadByThread.delete(staffUserId);
      }
    }
  }

  setDraft(next: string): void {
    if (this.disposed) return;
    const activeThreadId = resolveActiveThreadId(
      this.ctx,
      this.autoSelectedThreadId,
    );
    if (!activeThreadId) return;
    this.draftByThread = { ...this.draftByThread, [activeThreadId]: next };
    if (this.sendErrorByThread[activeThreadId]) {
      this.sendErrorByThread = {
        ...this.sendErrorByThread,
        [activeThreadId]: "",
      };
    }
    const check = validateChatBody(next);
    const pending = this.pendingSendByThread[activeThreadId] ?? null;
    if (pending && (!check.ok || pending.normalizedBody !== check.text)) {
      this.pendingSendByThread = {
        ...this.pendingSendByThread,
        [activeThreadId]: null,
      };
    }
    this.emit();
  }

  async send(): Promise<void> {
    const targetThreadId = resolveActiveThreadId(
      this.ctx,
      this.autoSelectedThreadId,
    );
    if (
      this.disposed ||
      !this.ctx.canWrite ||
      !targetThreadId ||
      this.sendingByThread[targetThreadId] ||
      this.ctx.blocked ||
      !this.isThreadActive(targetThreadId)
    ) {
      return;
    }

    const draft = this.draftByThread[targetThreadId] ?? "";
    const check = validateChatBody(draft);
    if (!check.ok) return;

    const op = resolveSendOperation(
      this.pendingSendByThread[targetThreadId] ?? null,
      targetThreadId,
      check.text,
      this.makeKey,
    );
    this.pendingSendByThread = {
      ...this.pendingSendByThread,
      [targetThreadId]: op,
    };
    this.sendingByThread = { ...this.sendingByThread, [targetThreadId]: true };
    this.sendErrorByThread = {
      ...this.sendErrorByThread,
      [targetThreadId]: "",
    };
    this.emit();

    const authority = this.ctx.authority;
    const ctrl = new AbortController();
    this.sendCtrls.set(targetThreadId, ctrl);

    try {
      const sent = await this.deps.client.sendMessage(
        targetThreadId,
        check.text,
        op.key,
        ctrl.signal,
      );
      if (this.isRunStale(ctrl.signal, authority)) {
        return;
      }

      this.pendingSendByThread = {
        ...this.pendingSendByThread,
        [targetThreadId]: null,
      };
      this.sendingByThread = {
        ...this.sendingByThread,
        [targetThreadId]: false,
      };

      const latestDraft = this.draftByThread[targetThreadId] ?? "";
      const latestCheck = validateChatBody(latestDraft);
      if (latestCheck.ok && latestCheck.text === op.normalizedBody) {
        this.draftByThread = { ...this.draftByThread, [targetThreadId]: "" };
      }

      let nextItemsForRead: readonly SupportMessageRecord[] | null = null;
      let hasUnloadedBeforeSent = false;
      if (
        resolveActiveThreadId(this.ctx, this.autoSelectedThreadId) ===
        targetThreadId
      ) {
        const currentItems = this.messages.items;
        const prevDisplayedMax = highestSeq(currentItems);
        hasUnloadedBeforeSent = sent.message.seq > prevDisplayedMax + 1;
        if (hasUnloadedBeforeSent) {
          this.historyMaxSeqByThread[targetThreadId] ??= prevDisplayedMax;
        }
        const nextItems = sortAndDedupeMessages(
          currentItems.some((m) => m.id === sent.message.id)
            ? currentItems
            : [...currentItems, sent.message],
        );
        nextItemsForRead = currentItems;
        this.messageMutationGen += 1;
        this.prevMaxSeqByThread[targetThreadId] = hasUnloadedBeforeSent
          ? prevDisplayedMax
          : Math.max(
              this.prevMaxSeqByThread[targetThreadId] ?? 0,
              sent.message.seq,
            );
        this.nearBottom = true;
        this.messages = {
          ...this.messages,
          items: nextItems,
          hasNewBelow: false,
        };
      }

      this.emit();

      if (nextItemsForRead !== null) {
        this.deps.onScrollPlan?.({
          kind: "bottom",
          focusNewestMessage: false,
        });
        this.deps.onFocusAfterSend?.();
        await this.markReadIfBottomAndVisible(targetThreadId, nextItemsForRead);
        if (hasUnloadedBeforeSent) {
          void this.loadLatestMessages(targetThreadId, false);
        }
      }
      if (this.ctx.canManage) void this.loadThreads(true);
      this.deps.onUnreadChanged?.();
    } catch (err) {
      if (isAbortError(err) || this.isRunStale(ctrl.signal, authority)) {
        return;
      }
      const apiErr = readApiError(err);
      this.sendingByThread = {
        ...this.sendingByThread,
        [targetThreadId]: false,
      };
      if (apiErr) {
        const info = classifySendError(apiErr.status, apiErr.code);
        if (info.clearIdempotencyKey) {
          this.pendingSendByThread = {
            ...this.pendingSendByThread,
            [targetThreadId]: null,
          };
        }
        this.sendErrorByThread = {
          ...this.sendErrorByThread,
          [targetThreadId]: info.message,
        };
        this.emit();
        if (apiErr.status === 401 || apiErr.status === 403) {
          this.deps.onAccessProblem?.(apiErr.status, info.message);
        }
      } else {
        this.sendErrorByThread = {
          ...this.sendErrorByThread,
          [targetThreadId]: classifySendError(0, null).message,
        };
        this.emit();
      }
    } finally {
      if (this.sendCtrls.get(targetThreadId) === ctrl) {
        this.sendCtrls.delete(targetThreadId);
      }
      if (
        !this.isRunStale(ctrl.signal, authority) &&
        this.sendingByThread[targetThreadId]
      ) {
        this.sendingByThread = {
          ...this.sendingByThread,
          [targetThreadId]: false,
        };
        this.emit();
      }
    }
  }

  async deleteMessage(
    targetThreadId: string,
    messageId: string,
  ): Promise<Readonly<{ ok: true } | { ok: false; error: string }>> {
    if (this.disposed || !this.ctx.canManage) {
      return { ok: false, error: "Bạn không còn quyền xóa tin nhắn." };
    }
    if (this.deleteKey?.messageId !== messageId) {
      this.deleteKey = { messageId, key: this.makeKey() };
    }
    const authority = this.ctx.authority;
    const ctrl = new AbortController();
    this.auxCtrls.add(ctrl);
    try {
      await this.deps.client.deleteMessage(
        messageId,
        this.deleteKey.key,
        ctrl.signal,
      );
      if (this.isRunStale(ctrl.signal, authority)) {
        return { ok: false, error: "Phiên làm việc đã thay đổi." };
      }
      this.finalizeDelete(targetThreadId, messageId);
      return { ok: true };
    } catch (err) {
      if (isAbortError(err) || this.isRunStale(ctrl.signal, authority)) {
        return { ok: false, error: "Yêu cầu đã bị hủy." };
      }
      const apiErr = readApiError(err);
      if (apiErr) {
        if (apiErr.status === 404) {
          this.finalizeDelete(targetThreadId, messageId);
          return { ok: true };
        }
        if (apiErr.status === 401 || apiErr.status === 403) {
          this.deps.onAccessProblem?.(
            apiErr.status,
            "Bạn không còn quyền xóa tin nhắn.",
          );
        }
      }
      return {
        ok: false,
        error: "Chưa xóa được tin nhắn. Vui lòng thử lại.",
      };
    } finally {
      this.auxCtrls.delete(ctrl);
    }
  }

  private finalizeDelete(targetThreadId: string, deletedId: string): void {
    this.deleteKey = null;
    if (
      resolveActiveThreadId(this.ctx, this.autoSelectedThreadId) ===
      targetThreadId
    ) {
      this.messageMutationGen += 1;
      this.messages = {
        ...this.messages,
        items: this.messages.items.filter((m) => m.id !== deletedId),
      };
      this.emit();
    }
    if (this.ctx.canManage) void this.loadThreads(true);
    this.deps.onUnreadChanged?.();
  }

  setActionNotice(notice: string): void {
    if (this.disposed) return;
    this.actionNotice = notice;
    this.emit();
  }

  dispose(): void {
    this.disposed = true;
    this.abortAllRequests();
  }
}

export function createSupportController(
  deps: SupportControllerDeps,
): SupportController {
  return new SupportController(deps);
}
