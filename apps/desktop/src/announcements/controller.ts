import { newIdempotencyKey as defaultNewIdempotencyKey } from "../support/model";
import {
  announcementPageOverlaps,
  classifyAnnouncementError,
  nextFocusTargetAfterAnnouncementRemoval,
  prependFreshAnnouncements,
  reconcileFirstAnnouncementPage,
  resolvePublishOperation,
  validateAnnouncementBody,
  validateAnnouncementTitle,
  type AnnouncementCursor,
  type AnnouncementDeletion,
  type AnnouncementFocusTarget,
  type AnnouncementList,
  type AnnouncementReceipts,
  type AnnouncementRecord,
  type AnnouncementResult,
  type PendingPublish,
} from "./model";

export interface AnnouncementsApiClient {
  list(
    options: {
      includeArchived: boolean;
      limit?: number;
      before?: AnnouncementCursor | null;
    },
    signal: AbortSignal,
  ): Promise<AnnouncementList>;
  create(
    payload: { title: string; body: string },
    idempotencyKey: string,
    signal: AbortSignal,
  ): Promise<AnnouncementResult>;
  markRead(
    announcementId: string,
    signal: AbortSignal,
  ): Promise<AnnouncementRecord>;
  listReceipts(
    announcementId: string,
    signal: AbortSignal,
  ): Promise<AnnouncementReceipts>;
  archive(
    announcementId: string,
    idempotencyKey: string,
    signal: AbortSignal,
  ): Promise<AnnouncementResult>;
  remove(
    announcementId: string,
    idempotencyKey: string,
    signal: AbortSignal,
  ): Promise<AnnouncementDeletion>;
}

export interface AnnouncementsControllerContext {
  readonly authority: string;
  readonly accessState: "loading" | "ready" | "denied" | "error";
  readonly canRead: boolean;
  readonly canManage: boolean;
  readonly blocked: boolean;
  readonly unreadAnnouncementsCount?: number | undefined;
}

export interface AnnouncementsComposeState {
  readonly title: string;
  readonly body: string;
  readonly submitting: boolean;
  readonly error: string;
}

export interface AnnouncementsControllerState {
  readonly includeArchived: boolean;
  readonly listState: "loading" | "ready" | "error";
  readonly refreshing: boolean;
  readonly listError: string;
  readonly items: readonly AnnouncementRecord[];
  readonly hasMore: boolean;
  readonly loadingMore: boolean;
  readonly markingId: string | null;
  readonly notice: string;
  readonly compose: AnnouncementsComposeState;
  readonly publishStatus: string;
  readonly publishStatusNonce: number;
}

export type ConfirmAnnouncementActionResult =
  | Readonly<{
      ok: true;
      removed: boolean;
      focusTarget: AnnouncementFocusTarget | null;
    }>
  | Readonly<{ ok: false; error: string }>;

export interface AnnouncementsControllerDeps {
  readonly client: AnnouncementsApiClient;
  readonly newIdempotencyKey?: () => string;
  readonly onStateChange: (state: AnnouncementsControllerState) => void;
  readonly onAccessProblem?: (status: number) => void;
  readonly onUnreadChanged?: () => void;
  readonly onFocusAnnouncement?: (announcementId: string | null) => void;
  readonly onFocusAfterRemoval?: (target: AnnouncementFocusTarget) => void;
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

export class AnnouncementsController {
  private readonly deps: AnnouncementsControllerDeps;
  private readonly makeKey: () => string;
  private disposed = false;
  private initialized = false;

  private ctx: AnnouncementsControllerContext = {
    authority: "",
    accessState: "loading",
    canRead: false,
    canManage: false,
    blocked: false,
    unreadAnnouncementsCount: undefined,
  };

  private prevUnreadCount: number | undefined = undefined;
  private includeArchived = false;
  private listState: "loading" | "ready" | "error" = "loading";
  private refreshing = false;
  private listError = "";
  private items: AnnouncementRecord[] = [];
  private hasMore = false;
  private nextBefore: AnnouncementCursor | null = null;
  private usedLoadMore = false;
  // Items this controller published and prepended itself, not yet seen in
  // a server page. They do not prove the shown history joins a fresh page.
  private publishedLocally = new Set<string>();
  private loadingMore = false;
  private markingId: string | null = null;
  private notice = "";

  private title = "";
  private body = "";
  private submitting = false;
  private composeError = "";
  private publishStatus = "";
  private publishStatusNonce = 0;

  private pendingPublish: PendingPublish | null = null;
  private actionKey: { actionId: string; key: string } | null = null;

  private listCtrl: AbortController | null = null;
  private listGen = 0;
  private backgroundRerun = false;
  private loadMoreCtrl: AbortController | null = null;
  private loadMoreGen = 0;
  private mutationGen = 0;
  private auxCtrls = new Set<AbortController>();

  constructor(deps: AnnouncementsControllerDeps) {
    this.deps = deps;
    this.makeKey = deps.newIdempotencyKey ?? defaultNewIdempotencyKey;
  }

  isDisposed(): boolean {
    return this.disposed;
  }

  getState(): AnnouncementsControllerState {
    return {
      includeArchived: this.includeArchived,
      listState: this.listState,
      refreshing: this.refreshing,
      listError: this.listError,
      items: this.items,
      hasMore: this.hasMore,
      loadingMore: this.loadingMore,
      markingId: this.markingId,
      notice: this.notice,
      compose: {
        title: this.title,
        body: this.body,
        submitting: this.submitting,
        error: this.composeError,
      },
      publishStatus: this.publishStatus,
      publishStatusNonce: this.publishStatusNonce,
    };
  }

  private emit(): void {
    if (this.disposed) return;
    this.deps.onStateChange(this.getState());
  }

  private isRunStale(
    signal: AbortSignal,
    authority: string,
    gen?: number,
    currentGen?: number,
  ): boolean {
    if (this.disposed || signal.aborted || this.ctx.authority !== authority) {
      return true;
    }
    if (gen !== undefined && currentGen !== undefined && gen !== currentGen) {
      return true;
    }
    return false;
  }

  private clearLoadMoreIfMatch(gen: number, authority: string): void {
    if (
      this.disposed ||
      this.ctx.authority !== authority ||
      gen !== this.loadMoreGen ||
      !this.loadingMore
    ) {
      return;
    }
    this.loadingMore = false;
    this.emit();
  }

  private hasMutationSince(startGen: number): boolean {
    return this.mutationGen !== startGen;
  }

  private isListReady(): boolean {
    return this.listState === "ready";
  }

  private takeBackgroundRerun(gen: number, authority: string): boolean {
    if (
      this.disposed ||
      gen !== this.listGen ||
      this.ctx.authority !== authority ||
      !this.backgroundRerun
    ) {
      return false;
    }
    this.backgroundRerun = false;
    return true;
  }

  private abortAll(): void {
    this.listCtrl?.abort();
    this.listCtrl = null;
    this.backgroundRerun = false;
    this.listGen += 1;
    this.loadMoreCtrl?.abort();
    this.loadMoreCtrl = null;
    this.loadMoreGen += 1;
    this.loadingMore = false;
    for (const ctrl of this.auxCtrls) ctrl.abort();
    this.auxCtrls.clear();
  }

  private resetAuthorityState(): void {
    this.abortAll();
    this.mutationGen += 1;
    this.prevUnreadCount = undefined;
    this.includeArchived = false;
    this.listState = "loading";
    this.refreshing = false;
    this.listError = "";
    this.items = [];
    this.publishedLocally.clear();
    this.hasMore = false;
    this.nextBefore = null;
    this.usedLoadMore = false;
    this.loadingMore = false;
    this.markingId = null;
    this.notice = "";
    this.title = "";
    this.body = "";
    this.submitting = false;
    this.composeError = "";
    this.publishStatus = "";
    this.pendingPublish = null;
    this.actionKey = null;
  }

  syncContext(nextCtx: AnnouncementsControllerContext): void {
    if (this.disposed) return;
    const prevCtx = this.ctx;
    const authorityChanged =
      !this.initialized || nextCtx.authority !== prevCtx.authority;
    if (authorityChanged) {
      this.resetAuthorityState();
    }

    this.initialized = true;
    this.ctx = nextCtx;

    let filterReset = false;
    if (!this.ctx.canManage && this.includeArchived) {
      this.includeArchived = false;
      this.abortListRequests();
      this.items = [];
      this.publishedLocally.clear();
      this.hasMore = false;
      this.nextBefore = null;
      this.usedLoadMore = false;
      this.loadingMore = false;
      this.listError = "";
      this.listState = "loading";
      filterReset = true;
    }

    const prevReadyRead =
      !authorityChanged && prevCtx.accessState === "ready" && prevCtx.canRead;
    const nextReadyRead = this.ctx.accessState === "ready" && this.ctx.canRead;
    const prevUnread = this.prevUnreadCount;
    this.prevUnreadCount = nextCtx.unreadAnnouncementsCount;

    this.emit();

    if (!nextReadyRead) return;

    if (!prevReadyRead || filterReset) {
      void this.loadFirstPage({ background: false, preserveItems: false });
      return;
    }

    if (
      !this.ctx.blocked &&
      typeof nextCtx.unreadAnnouncementsCount === "number" &&
      typeof prevUnread === "number" &&
      nextCtx.unreadAnnouncementsCount > prevUnread
    ) {
      // While a list request is in flight this only queues a rerun after
      // it, so an announcement published after that request read the list
      // is still fetched once it answers.
      void this.refreshBackground();
    }
  }

  private abortListRequests(): void {
    this.listCtrl?.abort();
    this.listCtrl = null;
    this.backgroundRerun = false;
    this.listGen += 1;
    this.loadMoreCtrl?.abort();
    this.loadMoreCtrl = null;
    this.loadMoreGen += 1;
    this.loadingMore = false;
  }

  setIncludeArchived(checked: boolean): void {
    if (this.disposed) return;
    const effective = checked && this.ctx.canManage;
    if (this.includeArchived === effective) return;
    this.includeArchived = effective;
    this.abortListRequests();
    this.items = [];
    this.publishedLocally.clear();
    this.hasMore = false;
    this.nextBefore = null;
    this.usedLoadMore = false;
    this.loadingMore = false;
    this.refreshing = false;
    this.listError = "";
    this.notice = "";
    this.listState = "loading";
    this.emit();
    if (this.ctx.accessState === "ready" && this.ctx.canRead) {
      void this.loadFirstPage({ background: false, preserveItems: false });
    }
  }

  refresh(): void {
    if (
      this.disposed ||
      this.ctx.accessState !== "ready" ||
      !this.ctx.canRead
    ) {
      return;
    }
    this.notice = "";
    void this.loadFirstPage({
      background: false,
      preserveItems: this.items.length > 0,
    });
  }

  async refreshBackground(): Promise<void> {
    await this.loadFirstPage({ background: true, preserveItems: true });
  }

  private async loadFirstPage(options: {
    background: boolean;
    preserveItems: boolean;
    rerun?: boolean;
  }): Promise<void> {
    if (
      this.disposed ||
      this.ctx.accessState !== "ready" ||
      !this.ctx.canRead
    ) {
      return;
    }

    if (options.background && this.listCtrl !== null) {
      this.backgroundRerun = true;
      return;
    }
    if (!options.background && !options.rerun) {
      this.abortListRequests();
    }

    const authority = this.ctx.authority;
    const archived = this.includeArchived && this.ctx.canManage;
    const startMutationGen = this.mutationGen;
    const gen = ++this.listGen;
    const ctrl = new AbortController();
    this.listCtrl = ctrl;

    if (!options.background) {
      this.listError = "";
      if (options.preserveItems && this.items.length > 0) {
        this.refreshing = true;
      } else {
        this.listState = "loading";
        this.refreshing = false;
      }
      this.emit();
    }

    let shouldRerun = false;
    let rerunForeground = false;
    try {
      const page = await this.deps.client.list(
        { includeArchived: archived },
        ctrl.signal,
      );
      if (this.isRunStale(ctrl.signal, authority, gen, this.listGen)) {
        return;
      }
      if (this.hasMutationSince(startMutationGen)) {
        // A publish, mark-read or archive landed after this page was read:
        // drop the page and read again. A user refresh reads again in the
        // foreground so a failure is still shown.
        if (options.background) this.backgroundRerun = true;
        else rerunForeground = true;
      } else {
        if (
          options.background &&
          (this.usedLoadMore || this.loadingMore) &&
          (!page.has_more ||
            announcementPageOverlaps(
              page.items,
              this.items.filter((x) => !this.publishedLocally.has(x.id)),
            ))
        ) {
          // Older pages are shown or one is in flight from the current
          // cursor: keep the items past the fresh page so that page still
          // joins the list without a gap.
          this.items = reconcileFirstAnnouncementPage(
            page.items,
            this.items,
            page.has_more,
          );
          if (!page.has_more) {
            // The whole list fits on the first page: an older page still in
            // flight is stale and is dropped.
            this.loadMoreCtrl?.abort();
            this.loadMoreCtrl = null;
            this.loadMoreGen += 1;
            this.loadingMore = false;
            this.hasMore = false;
            this.nextBefore = null;
            this.usedLoadMore = false;
          }
        } else {
          if (this.loadingMore) {
            // A user refresh, or a background page that shares no item with
            // the list shown, starts the list over from this page. An older
            // page asked for while it loaded uses the cursor of the list it
            // replaces and would join below a different last item, so it is
            // dropped; "Xem thêm" then reads on from the fresh cursor.
            this.loadMoreCtrl?.abort();
            this.loadMoreCtrl = null;
            this.loadMoreGen += 1;
            this.loadingMore = false;
          }
          this.items = [...page.items];
          this.publishedLocally.clear();
          this.hasMore = page.has_more;
          this.nextBefore = page.next_before;
          this.usedLoadMore = false;
        }
        for (const item of page.items) this.publishedLocally.delete(item.id);
        this.listState = "ready";
        this.listError = "";
        this.refreshing = false;
        this.emit();
      }
    } catch (err) {
      if (
        isAbortError(err) ||
        this.isRunStale(ctrl.signal, authority, gen, this.listGen)
      ) {
        return;
      }
      const apiErr = readApiError(err);
      if (apiErr) {
        this.deps.onAccessProblem?.(apiErr.status);
      }
      this.refreshing = false;
      if (!options.background || this.items.length === 0) {
        this.listState = "error";
        this.listError = "Chưa tải được danh sách thông báo chung.";
        this.emit();
      }
    } finally {
      if (this.listCtrl === ctrl) {
        this.listCtrl = null;
      }
      shouldRerun = this.takeBackgroundRerun(gen, authority);
    }

    if (rerunForeground) {
      await this.loadFirstPage({
        background: false,
        preserveItems: this.items.length > 0,
        rerun: true,
      });
    } else if (shouldRerun) {
      await this.refreshBackground();
    }
  }

  async loadMore(focusOnEndOfList = true): Promise<void> {
    if (
      this.disposed ||
      this.ctx.accessState !== "ready" ||
      !this.ctx.canRead ||
      !this.nextBefore ||
      this.loadingMore
    ) {
      return;
    }

    this.loadMoreCtrl?.abort();
    const authority = this.ctx.authority;
    const gen = ++this.loadMoreGen;
    const ctrl = new AbortController();
    this.loadMoreCtrl = ctrl;
    this.loadingMore = true;
    this.notice = "";
    this.emit();

    try {
      const page = await this.deps.client.list(
        {
          includeArchived: this.includeArchived && this.ctx.canManage,
          before: this.nextBefore,
        },
        ctrl.signal,
      );
      if (this.isRunStale(ctrl.signal, authority, gen, this.loadMoreGen)) {
        return;
      }
      const previousIds = new Set(this.items.map((x) => x.id));
      const merged = prependFreshAnnouncements(this.items, page.items);
      const firstNew = merged.find((x) => !previousIds.has(x.id)) ?? null;
      this.items = merged;
      this.hasMore = page.has_more;
      this.nextBefore = page.next_before;
      this.usedLoadMore = true;
      this.loadingMore = false;
      this.listState = "ready";
      this.listError = "";
      this.emit();
      if (!page.has_more && focusOnEndOfList) {
        this.deps.onFocusAnnouncement?.(firstNew?.id ?? null);
      }
    } catch (err) {
      if (
        isAbortError(err) ||
        this.isRunStale(ctrl.signal, authority, gen, this.loadMoreGen)
      ) {
        return;
      }
      const apiErr = readApiError(err);
      if (apiErr) this.deps.onAccessProblem?.(apiErr.status);
      this.loadingMore = false;
      this.notice = "Chưa tải thêm được thông báo cũ hơn.";
      this.emit();
    } finally {
      if (this.loadMoreCtrl === ctrl) {
        this.loadMoreCtrl = null;
      }
      this.clearLoadMoreIfMatch(gen, authority);
    }
  }

  setTitle(nextTitle: string): void {
    if (this.disposed || this.submitting) return;
    this.title = nextTitle;
    this.composeError = "";
    this.publishStatus = "";
    this.pendingPublish = null;
    this.emit();
  }

  setBody(nextBody: string): void {
    if (this.disposed || this.submitting) return;
    this.body = nextBody;
    this.composeError = "";
    this.publishStatus = "";
    this.pendingPublish = null;
    this.emit();
  }

  async publish(): Promise<void> {
    if (
      this.disposed ||
      !this.ctx.canManage ||
      this.submitting ||
      this.ctx.blocked
    ) {
      return;
    }
    const tCheck = validateAnnouncementTitle(this.title);
    const bCheck = validateAnnouncementBody(this.body);
    if (!tCheck.ok || !bCheck.ok) return;

    const op = resolvePublishOperation(
      this.pendingPublish,
      tCheck.text,
      bCheck.text,
      this.makeKey,
    );
    this.pendingPublish = op;
    this.submitting = true;
    this.composeError = "";
    this.publishStatus = "";
    this.notice = "";
    this.emit();

    const authority = this.ctx.authority;
    const ctrl = new AbortController();
    this.auxCtrls.add(ctrl);
    try {
      const created = await this.deps.client.create(
        { title: tCheck.text, body: bCheck.text },
        op.key,
        ctrl.signal,
      );
      if (this.isRunStale(ctrl.signal, authority)) return;
      this.pendingPublish = null;
      this.title = "";
      this.body = "";
      this.submitting = false;
      this.mutationGen += 1;
      const shouldSyncFromServer = !this.isListReady();
      if (!shouldSyncFromServer) {
        this.items = prependFreshAnnouncements(
          [created.announcement],
          this.items,
        );
        this.publishedLocally.add(created.announcement.id);
      }
      this.publishStatus = "Đã đăng thông báo.";
      this.publishStatusNonce += 1;
      this.emit();
      this.deps.onUnreadChanged?.();
      if (shouldSyncFromServer) {
        void this.refreshBackground();
      }
    } catch (err) {
      if (isAbortError(err) || this.isRunStale(ctrl.signal, authority)) {
        return;
      }
      this.submitting = false;
      const apiErr = readApiError(err);
      if (apiErr) {
        const info = classifyAnnouncementError(apiErr.status, apiErr.code);
        if (info.clearIdempotencyKey) this.pendingPublish = null;
        this.composeError = info.message;
        this.emit();
        if (apiErr.status === 401 || apiErr.status === 403) {
          this.deps.onAccessProblem?.(apiErr.status);
        }
      } else {
        this.composeError = classifyAnnouncementError(0, null).message;
        this.emit();
      }
    } finally {
      this.auxCtrls.delete(ctrl);
      if (!this.isRunStale(ctrl.signal, authority) && this.submitting) {
        this.submitting = false;
        this.emit();
      }
    }
  }

  async markRead(item: AnnouncementRecord): Promise<void> {
    if (this.disposed || this.ctx.blocked || this.markingId !== null) return;
    this.notice = "";
    this.markingId = item.id;
    const beforeItems = this.items;
    this.emit();

    const authority = this.ctx.authority;
    const ctrl = new AbortController();
    this.auxCtrls.add(ctrl);
    try {
      const updated = await this.deps.client.markRead(item.id, ctrl.signal);
      if (this.isRunStale(ctrl.signal, authority)) return;
      this.markingId = null;
      this.mutationGen += 1;
      const stillInList = this.items.some((x) => x.id === updated.id);
      this.items = this.items.map((x) => (x.id === updated.id ? updated : x));
      this.emit();
      if (stillInList && updated.read_at !== null) {
        this.deps.onFocusAnnouncement?.(updated.id);
      }
      this.deps.onUnreadChanged?.();
    } catch (err) {
      if (isAbortError(err) || this.isRunStale(ctrl.signal, authority)) {
        return;
      }
      this.markingId = null;
      const apiErr = readApiError(err);
      if (apiErr?.status === 404) {
        const target = nextFocusTargetAfterAnnouncementRemoval(
          beforeItems,
          item.id,
        );
        this.mutationGen += 1;
        this.items = this.items.filter((x) => x.id !== item.id);
        this.notice = "Thông báo này đã bị lưu trữ hoặc xóa.";
        this.emit();
        this.deps.onFocusAfterRemoval?.(target);
        this.deps.onUnreadChanged?.();
        return;
      }
      if (apiErr && (apiErr.status === 401 || apiErr.status === 403)) {
        this.deps.onAccessProblem?.(apiErr.status);
        this.notice =
          apiErr.status === 401
            ? "Phiên làm việc đã hết hạn. Vui lòng đăng nhập lại."
            : "Không đánh dấu đã đọc được thông báo.";
        this.emit();
        return;
      }
      this.notice = "Chưa đánh dấu đã đọc được thông báo. Vui lòng thử lại.";
      this.emit();
    } finally {
      this.auxCtrls.delete(ctrl);
      if (!this.isRunStale(ctrl.signal, authority) && this.markingId !== null) {
        this.markingId = null;
        this.emit();
      }
    }
  }

  async confirmArchiveOrDelete(
    kind: "archive" | "delete",
    target: AnnouncementRecord,
  ): Promise<ConfirmAnnouncementActionResult> {
    if (this.disposed || !this.ctx.canManage) {
      return {
        ok: false,
        error: "Bạn không còn quyền thao tác thông báo này.",
      };
    }
    if (this.ctx.blocked) {
      return {
        ok: false,
        error:
          "Mất kết nối máy chủ, tạm thời chưa thực hiện được thao tác này.",
      };
    }

    const actionId = `${kind}:${target.id}`;
    if (this.actionKey?.actionId !== actionId) {
      this.actionKey = { actionId, key: this.makeKey() };
    }
    this.notice = "";
    this.emit();

    const authority = this.ctx.authority;
    const beforeItems = this.items;
    const ctrl = new AbortController();
    this.auxCtrls.add(ctrl);
    try {
      let removed = false;
      let focusTarget: AnnouncementFocusTarget | null = null;
      if (kind === "archive") {
        const res = await this.deps.client.archive(
          target.id,
          this.actionKey.key,
          ctrl.signal,
        );
        if (this.isRunStale(ctrl.signal, authority)) {
          return { ok: false, error: "Phiên làm việc đã thay đổi." };
        }
        if (this.includeArchived) {
          this.items = this.items.map((x) =>
            x.id === target.id ? res.announcement : x,
          );
          focusTarget = { kind: "announcement", id: target.id };
        } else {
          this.items = this.items.filter((x) => x.id !== target.id);
          removed = true;
          focusTarget = nextFocusTargetAfterAnnouncementRemoval(
            beforeItems,
            target.id,
          );
        }
      } else {
        await this.deps.client.remove(
          target.id,
          this.actionKey.key,
          ctrl.signal,
        );
        if (this.isRunStale(ctrl.signal, authority)) {
          return { ok: false, error: "Phiên làm việc đã thay đổi." };
        }
        this.items = this.items.filter((x) => x.id !== target.id);
        removed = true;
        focusTarget = nextFocusTargetAfterAnnouncementRemoval(
          beforeItems,
          target.id,
        );
      }
      this.mutationGen += 1;
      this.actionKey = null;
      this.emit();
      this.deps.onUnreadChanged?.();
      return { ok: true, removed, focusTarget };
    } catch (err) {
      if (isAbortError(err) || this.isRunStale(ctrl.signal, authority)) {
        return { ok: false, error: "Yêu cầu đã bị hủy." };
      }
      const apiErr = readApiError(err);
      if (apiErr) {
        if (apiErr.status === 404) {
          const focusTarget = nextFocusTargetAfterAnnouncementRemoval(
            beforeItems,
            target.id,
          );
          this.mutationGen += 1;
          this.items = this.items.filter((x) => x.id !== target.id);
          this.actionKey = null;
          this.emit();
          this.deps.onUnreadChanged?.();
          return { ok: true, removed: true, focusTarget };
        }
        if (
          apiErr.status === 403 ||
          apiErr.status === 409 ||
          apiErr.status === 422
        ) {
          this.actionKey = null;
        }
        if (apiErr.status === 401 || apiErr.status === 403) {
          this.deps.onAccessProblem?.(apiErr.status);
          return {
            ok: false,
            error:
              apiErr.status === 401
                ? "Phiên làm việc đã hết hạn. Vui lòng đăng nhập lại."
                : "Bạn không còn quyền thao tác thông báo này.",
          };
        }
      }
      return {
        ok: false,
        error: "Chưa thực hiện được thao tác. Thử lại sau.",
      };
    } finally {
      this.auxCtrls.delete(ctrl);
    }
  }

  removeAnnouncementLocally(id: string): AnnouncementFocusTarget {
    const beforeItems = this.items;
    const focusTarget = nextFocusTargetAfterAnnouncementRemoval(
      beforeItems,
      id,
    );
    this.mutationGen += 1;
    this.items = this.items.filter((x) => x.id !== id);
    this.emit();
    this.deps.onUnreadChanged?.();
    return focusTarget;
  }

  dispose(): void {
    this.disposed = true;
    this.abortAll();
  }
}

export function createAnnouncementsController(
  deps: AnnouncementsControllerDeps,
): AnnouncementsController {
  return new AnnouncementsController(deps);
}
