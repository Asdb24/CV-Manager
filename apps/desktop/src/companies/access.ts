import { staffClient } from "@cv/api-client/staff";
import {
  MemorySessionState,
  type SessionIdentity,
  type SessionPersistence,
} from "@cv/api-client/session";
import type { ClientConfiguration } from "@cv/api-client/configuration";

/** Whether this page load reloads the same document (F5), not a new or reopened tab. */
function reloaded(): boolean {
  try {
    const entry = performance.getEntriesByType("navigation")[0] as
      PerformanceNavigationTiming | undefined;
    return entry?.type === "reload";
  } catch {
    return false;
  }
}

/**
 * Keeps the session for this window only: it survives a reload and ends with
 * the window. A browser brings sessionStorage back for a tab reopened after it
 * was closed, so only a reload may resume; anything else forgets the entry.
 * Storage can be blocked or full; every failure means "nothing kept".
 */
export function windowSessionStorage(key: string): SessionPersistence {
  return {
    read() {
      try {
        if (!reloaded()) {
          window.sessionStorage.removeItem(key);
          return null;
        }
        return window.sessionStorage.getItem(key);
      } catch {
        return null;
      }
    },
    write(value) {
      try {
        window.sessionStorage.setItem(key, value);
      } catch {
        // Not kept; the user signs in again after a reload.
      }
    },
    remove() {
      try {
        window.sessionStorage.removeItem(key);
      } catch {
        // Nothing to remove.
      }
    },
  };
}

export type AccessSnapshot = Readonly<{
  state: "idle" | "connecting" | "login" | "active" | "error";
  message: string;
  pending: boolean;
  identity?: SessionIdentity;
  /** The password was right but the account holds its maximum of sessions. */
  sessionLimit?: boolean;
}>;

/** Developer identity UI. Release device/native transport remains owned by36–37. */
export class DesktopAccess {
  readonly configuration: ClientConfiguration;
  session: MemorySessionState | undefined;
  #snapshot: AccessSnapshot = { state: "idle", message: "", pending: false };
  #listeners = new Set<() => void>();
  #request: AbortController | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #rechecking = false;
  #loggingOut = false;
  #unsub: (() => void) | undefined;

  constructor(configuration: ClientConfiguration) {
    this.configuration = configuration;
  }
  snapshot = (): AccessSnapshot => this.#snapshot;
  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };
  #publish(snapshot: AccessSnapshot): void {
    this.#snapshot = Object.freeze(snapshot);
    this.#listeners.forEach((listener) => {
      listener();
    });
  }
  async initialize(): Promise<void> {
    if (this.session || this.#request) return;
    if (!["development", "test"].includes(this.configuration.profile)) {
      this.#publish({
        state: "error",
        // The native session transport for release builds is milestone M3.
        message:
          "Bản cài đặt này chưa hỗ trợ đăng nhập. Hiện chỉ bản phát triển và bản kiểm thử đăng nhập được; đăng nhập trên bản phát hành sẽ có trong bản cập nhật sau.",
        pending: false,
      });
      return;
    }
    const operation = new AbortController();
    this.#request = operation;
    this.#publish({
      state: "connecting",
      message: "Đang mở không gian làm việc…",
      pending: false,
    });
    try {
      const result = await staffClient(
        this.configuration.api_origin,
        this.configuration.request_timeout_ms,
      ).GET("/auth/v1/instance", { signal: operation.signal });
      if (operation.signal.aborted) return;
      if (
        !result.data ||
        !result.response.ok ||
        result.data.realm_key !== this.configuration.realm_key ||
        result.data.state !== "initialized"
      ) {
        throw new Error("WORKSPACE_UNAVAILABLE");
      }
      const session = new MemorySessionState(
        {
          instanceId: result.data.instance_id,
          realmKey: this.configuration.realm_key,
          mode: this.configuration.execution_mode,
          origin: this.configuration.api_origin,
          timeoutMs: this.configuration.request_timeout_ms,
        },
        windowSessionStorage(
          `cv.session.${this.configuration.realm_key}.${result.data.instance_id}`,
        ),
      );
      this.session = session;
      this.#unsub = session.subscribe(() => {
        const identity = session.identity();
        if (!identity) {
          if (this.#timer) clearTimeout(this.#timer);
          const wasActive = this.#snapshot.state === "active";
          this.#publish({
            state: "login",
            // A deliberate logout is not an error; only an unexpected end of
            // an active session explains itself.
            message:
              wasActive && !this.#loggingOut
                ? "Phiên đã đóng hoặc quyền không còn hợp lệ. Đăng nhập lại để tiếp tục."
                : "",
            pending: false,
          });
        } else {
          this.#publish({
            state: "active",
            identity,
            message: "",
            pending: false,
          });
          this.#schedule();
        }
      });
      // A reload keeps the signed-in session when the server still accepts it.
      if (!(await session.restore()))
        this.#publish({ state: "login", message: "", pending: false });
    } catch {
      if (!operation.signal.aborted)
        this.#publish({
          state: "error",
          message:
            "Chưa mở được không gian đã cấu hình. Kiểm tra dịch vụ và thử lại.",
          pending: false,
        });
    } finally {
      if (this.#request === operation) this.#request = undefined;
    }
  }
  /**
   * Sign in. `replaceOldest` closes the account's oldest live session when the
   * limit is reached; the server honours it only after the password is proven.
   * Resolves true when the password should stay in the form for that retry.
   */
  async login(
    login: string,
    password: string,
    replaceOldest = false,
  ): Promise<boolean> {
    if (!this.session || this.#snapshot.pending || this.#request) return false;
    const session = this.session;
    const ticket = session.ticket();
    const operation = new AbortController();
    this.#request = operation;
    this.#publish({ state: "login", message: "", pending: true });
    try {
      const result = await session.client().POST("/auth/v1/login", {
        signal: operation.signal,
        body: {
          instance_id: session.context.instanceId,
          login_name: login,
          password,
          replace_oldest_session: replaceOldest,
        },
      });
      if (operation.signal.aborted) return false;
      if (
        !result.data ||
        !result.response.ok ||
        !session.accept(ticket, result.data)
      )
        return this.#refuseLogin(result.error);
    } catch {
      if (operation.signal.aborted) return false;
      // A wrong-credential 401 clears the (empty) session, which also aborts
      // reading the reply. That is a refusal, not a connection failure.
      if (!session.isCurrent(ticket)) this.#refuseLogin();
      else
        this.#publish({
          state: "login",
          message: "Không kết nối được dịch vụ để đăng nhập.",
          pending: false,
        });
    } finally {
      if (this.#request === operation) this.#request = undefined;
    }
    return false;
  }
  #refuseLogin(error?: unknown): boolean {
    if (this.session?.identity()) return false;
    const reply = error as { code?: unknown; message?: unknown } | undefined;
    // The session limit is the one refusal a staff member can resolve alone.
    // The server speaks of other devices; on one computer the open sessions
    // are usually earlier runs of this app that never logged out.
    const limited =
      reply?.code === "AUTH_SESSION_LIMIT" && typeof reply.message === "string";
    this.#publish({
      state: "login",
      message: limited
        ? "Tài khoản này đang có quá nhiều phiên mở, kể cả những lần mở ứng dụng trước mà chưa đăng xuất. Bấm “Đóng phiên cũ nhất và đăng nhập” bên dưới để tiếp tục."
        : "Không đăng nhập được. Kiểm tra tên đăng nhập và mật khẩu (phân biệt chữ hoa, chữ thường). Nếu đã nhập sai nhiều lần, chờ một phút rồi thử lại.",
      pending: false,
      sessionLimit: limited,
    });
    return limited;
  }
  #schedule(): void {
    if (this.#timer) clearTimeout(this.#timer);
    const identity = this.session?.identity();
    if (!identity) return;
    const delay = Math.min(
      this.configuration.company_ui.session_recheck_ms,
      Date.parse(identity.expires_at) - Date.now(),
    );
    this.#timer = setTimeout(
      () => {
        void this.recheck();
      },
      Math.max(0, delay),
    );
  }
  async recheck(): Promise<boolean> {
    const session = this.session;
    if (!session?.identity()) return false;
    if (this.#rechecking) return false;
    this.#rechecking = true;
    const ticket = session.ticket();
    try {
      const result = await session.client().GET("/auth/v1/session");
      if (!session.isCurrent(ticket)) return false;
      if (!result.data || !result.response.ok) {
        // Only 401 proves the session is dead (the client already cleared it).
        // 429/5xx/other are outages: keep the session and retry on schedule.
        if (result.response.status === 401) session.clear();
        else if (session.isCurrent(ticket))
          this.#publish({
            ...this.#snapshot,
            message: "Kết nối gián đoạn. Chưa thể xác nhận quyền hiện tại.",
            pending: false,
          });
        return false;
      }
      const previous = this.#snapshot.identity;
      if (
        !previous ||
        result.data.user_id !== previous.user_id ||
        result.data.tenant_id !== previous.tenant_id ||
        result.data.instance_id !== session.context.instanceId ||
        result.data.session_id !== previous.session_id ||
        result.data.role !== previous.role ||
        result.data.expires_at !== previous.expires_at ||
        result.data.login_name !== previous.login_name
      ) {
        session.clear();
        return false;
      }
      if (this.#snapshot.message)
        this.#publish({
          state: "active",
          identity: result.data,
          message: "",
          pending: false,
        });
      return true;
    } catch {
      if (session.isCurrent(ticket))
        this.#publish({
          ...this.#snapshot,
          message: "Kết nối gián đoạn. Chưa thể xác nhận quyền hiện tại.",
          pending: false,
        });
      return false;
    } finally {
      this.#rechecking = false;
      this.#schedule();
    }
  }
  async logout(): Promise<void> {
    const session = this.session;
    this.#request?.abort();
    this.#request = undefined;
    // session.logout() clears synchronously, so the listener sees this flag.
    this.#loggingOut = true;
    let request: Promise<void> | undefined;
    try {
      request = session?.logout();
    } finally {
      this.#loggingOut = false;
    }
    try {
      await request;
    } catch {
      /* Local closure is unconditional; server expiry remains bounded. */
    }
  }
  /**
   * The page is going away: stop timers and listeners but keep the stored session
   * for a reload. Requests are not aborted: the navigation cancels them, and an
   * abort seen by a pending check would clear the session it is meant to keep.
   */
  unload(): void {
    if (this.#timer) clearTimeout(this.#timer);
    this.#unsub?.();
    this.#listeners.clear();
  }

  dispose(): void {
    this.#request?.abort();
    if (this.#timer) clearTimeout(this.#timer);
    this.#unsub?.();
    this.session?.clear();
    this.#listeners.clear();
  }
}
