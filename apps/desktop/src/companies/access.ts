import { staffClient } from "@cv/api-client/staff";
import {
  MemorySessionState,
  type SessionIdentity,
} from "@cv/api-client/session";
import type { ClientConfiguration } from "@cv/api-client/configuration";

export type AccessSnapshot = Readonly<{
  state: "idle" | "connecting" | "login" | "active" | "error";
  message: string;
  pending: boolean;
  identity?: SessionIdentity;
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
        message: "Cổng phiên native cho bản phân phối chưa khả dụng.",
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
      const session = new MemorySessionState({
        instanceId: result.data.instance_id,
        realmKey: this.configuration.realm_key,
        mode: this.configuration.execution_mode,
        origin: this.configuration.api_origin,
        timeoutMs: this.configuration.request_timeout_ms,
      });
      this.session = session;
      this.#unsub = session.subscribe(() => {
        const identity = session.identity();
        if (!identity) {
          if (this.#timer) clearTimeout(this.#timer);
          this.#publish({
            state: "login",
            message:
              "Phiên đã đóng hoặc quyền không còn hợp lệ. Đăng nhập lại để tiếp tục.",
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
  async login(login: string, password: string): Promise<void> {
    if (!this.session || this.#snapshot.pending || this.#request) return;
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
        },
      });
      if (operation.signal.aborted || !session.isCurrent(ticket)) return;
      if (
        !result.data ||
        !result.response.ok ||
        !session.accept(ticket, result.data)
      ) {
        this.#publish({
          state: "login",
          message:
            "Không đăng nhập được. Kiểm tra thông tin hoặc liên hệ quản trị viên.",
          pending: false,
        });
      }
    } catch {
      if (!operation.signal.aborted && session.isCurrent(ticket))
        this.#publish({
          state: "login",
          message: "Không kết nối được dịch vụ để đăng nhập.",
          pending: false,
        });
    } finally {
      if (this.#request === operation) this.#request = undefined;
    }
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
        session.clear();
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
    const request = session?.logout();
    try {
      await request;
    } catch {
      /* Local closure is unconditional; server expiry remains bounded. */
    }
  }
  dispose(): void {
    this.#request?.abort();
    if (this.#timer) clearTimeout(this.#timer);
    this.#unsub?.();
    this.session?.clear();
    this.#listeners.clear();
  }
}
