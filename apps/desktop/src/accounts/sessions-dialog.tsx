import { useCallback, useEffect, useRef, useState } from "react";
import type { MemorySessionState } from "@cv/api-client/session";
import { Button } from "@cv/ui/reference/components/ui/button";
import {
  authorityScope,
  type PendingAccount,
  type StaffRecord,
  type StaffSessionRecord,
} from "./commands";
import { AccountDialog } from "./dialog";
import { neighbourAfterRemoval } from "../focus";
import { formatTimestamp } from "../format";
import {
  REVOKE_ALL_UNCERTAIN,
  revocable,
  revokeOneText,
  sessionStateLabel,
  sessionsReadProblem,
  staffLabel,
} from "./view";

/** The sessions of one staff account, for an administrator: when each started and expires
 * and how it ended. No address, machine or device is known or shown. */
export function SessionsDialog({
  session,
  base,
  own,
  command,
  reloadToken,
  notice,
  onRevokeAll,
  onRetry,
  onClose,
}: {
  session: MemorySessionState;
  base: StaffRecord;
  own: boolean;
  command: PendingAccount | null;
  reloadToken: number;
  notice: { text: string; alert: boolean } | null;
  onRevokeAll: () => void;
  onRetry: () => void;
  onClose: () => void;
}) {
  const label = staffLabel(base);
  const [items, setItems] = useState<StaffSessionRecord[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [problem, setProblem] = useState("");
  const [status, setStatus] = useState<{ text: string; alert: boolean } | null>(
    null,
  );
  const [busy, setBusy] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const alive = useRef(true);
  const generation = useRef(0);
  const abort = useRef<AbortController | null>(null);
  const reloadRef = useRef<HTMLButtonElement>(null);
  const revokeAllRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const focusAfter = useRef<string | null>(null);
  const restoreRevokeAll = useRef(false);
  const rowButtons = useRef(new Map<string, HTMLButtonElement>());

  const load = useCallback(async () => {
    const scope = authorityScope(session);
    if (!scope) return;
    const ticket = session.ticket();
    const mine = ++generation.current;
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    const current = () =>
      alive.current &&
      !controller.signal.aborted &&
      mine === generation.current &&
      session.isCurrent(ticket) &&
      scope === authorityScope(session);
    // The table stays while it reloads (marked busy), so a focused row button is not lost.
    setState("loading");
    let status: number | null = null;
    let code: string | null = null;
    try {
      const result = await session
        .client()
        .GET("/staff/v1/users/{user_id}/sessions", {
          signal: controller.signal,
          params: { path: { user_id: base.user_id } },
        });
      if (!current()) return;
      status = result.response.status;
      const error: unknown = result.error;
      code =
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        typeof error.code === "string"
          ? error.code
          : null;
      if (
        !result.response.ok ||
        !result.data ||
        result.data.user_id !== base.user_id
      )
        throw new Error("STAFF_SESSIONS_READ_FAILED");
      setItems(result.data.sessions);
      setState("ready");
    } catch {
      if (current()) {
        setItems([]);
        setProblem(
          sessionsReadProblem(
            status !== null && status >= 200 && status < 300 ? null : status,
            code,
          ),
        );
        setState("error");
      }
    }
  }, [session, base.user_id]);

  useEffect(() => {
    alive.current = true;
    void load();
    return () => {
      alive.current = false;
      generation.current += 1;
      abort.current?.abort();
    };
  }, [load, reloadToken]);

  // Once the list is back (or could not be read), focus goes to the row the last action
  // named, else to "Tải lại".
  useEffect(() => {
    if (state === "loading" || confirming || !focusAfter.current) return;
    const target =
      state === "ready"
        ? rowButtons.current.get(focusAfter.current)
        : undefined;
    focusAfter.current = null;
    (target ?? reloadRef.current)?.focus();
  }, [state, items, confirming]);

  useEffect(() => {
    if (confirming) confirmRef.current?.focus();
    else if (restoreRevokeAll.current) {
      restoreRevokeAll.current = false;
      revokeAllRef.current?.focus();
    } else if (focusAfter.current === "reload") {
      // The confirmation left the page; "Tải lại" holds focus while the list reloads.
      focusAfter.current = null;
      reloadRef.current?.focus();
    }
  }, [confirming]);

  const live = items.filter(revocable);
  const pending = command?.active === true;
  const locked = !!command || busy !== null;

  async function revokeOne(item: StaffSessionRecord) {
    const scope = authorityScope(session);
    if (!scope || locked) return;
    const ticket = session.ticket();
    const ids = live.map((entry) => entry.session_id);
    setBusy(item.session_id);
    setStatus(null);
    // Whatever the answer, focus returns to this row if it is still listed after the reload,
    // else to its neighbour, else to "Tải lại".
    focusAfter.current = item.session_id;
    try {
      const result = await session.client().POST("/auth/v1/revoke", {
        body: { session_id: item.session_id },
      });
      if (
        !alive.current ||
        !session.isCurrent(ticket) ||
        scope !== authorityScope(session)
      )
        return;
      setStatus(revokeOneText(result.response.status));
      if (result.response.ok)
        focusAfter.current =
          neighbourAfterRemoval(ids, item.session_id) ?? "reload";
    } catch {
      if (alive.current) setStatus(revokeOneText(null));
    } finally {
      if (alive.current) {
        setBusy(null);
        void load();
      }
    }
  }

  const shown = status ?? notice;
  return (
    <AccountDialog
      title={`Phiên đăng nhập của ${label}`}
      pending={pending || busy !== null}
      onClose={onClose}
    >
      <div className="staff-sessions">
        <p>
          Tài khoản: <strong>{label}</strong> ({base.login_name})
        </p>
        <p>
          Chỉ ghi thời điểm bắt đầu, hết hạn và lý do kết thúc; ứng dụng không
          ghi địa chỉ mạng hay tên máy.
        </p>
        {state === "loading" && <p role="status">Đang tải phiên…</p>}
        {state === "error" && <p role="alert">{problem}</p>}
        {shown &&
          (shown.alert ? (
            <p role="alert">{shown.text}</p>
          ) : (
            <p role="status">{shown.text}</p>
          ))}
        {command &&
          command.editor.kind === "revoke-all" &&
          (command.active || command.outcome?.kind === "uncertain") && (
            <div className="staff-account-notice" role="status">
              <strong>
                {pending ? "Đang chờ kết quả thu hồi" : "Chưa xác nhận kết quả"}
              </strong>
              {!pending && <p>{REVOKE_ALL_UNCERTAIN}</p>}
              <Button
                variant="outline"
                aria-disabled={pending}
                onClick={() => {
                  if (!pending) onRetry();
                }}
              >
                {pending ? "Đang thu hồi…" : "Thử lại thao tác"}
              </Button>
            </div>
          )}
        {state === "ready" && !items.length && (
          <p role="status">
            Không có phiên nào đang mở hoặc vừa kết thúc trong 7 ngày.
          </p>
        )}
        {state !== "error" && items.length > 0 && (
          <div
            className="staff-accounts-table-wrap"
            role="region"
            aria-label="Danh sách phiên, có thể cuộn ngang"
            aria-busy={state === "loading"}
            tabIndex={0}
          >
            <table>
              <caption>
                Phiên đang mở trước, sau đó các phiên kết thúc trong 7 ngày qua
              </caption>
              <thead>
                <tr>
                  <th scope="col">Bắt đầu</th>
                  <th scope="col">Hết hạn</th>
                  <th scope="col">Trạng thái</th>
                  <th scope="col">Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.session_id}>
                    <td>{formatTimestamp(item.created_at)}</td>
                    <td>
                      {formatTimestamp(item.expires_at)}
                      {item.ended_at && item.state === "ended" && (
                        <small>Kết thúc {formatTimestamp(item.ended_at)}</small>
                      )}
                    </td>
                    <td>{sessionStateLabel(item)}</td>
                    <td>
                      {revocable(item) && (
                        <Button
                          ref={(node) => {
                            if (node)
                              rowButtons.current.set(item.session_id, node);
                            else rowButtons.current.delete(item.session_id);
                          }}
                          variant="ghost"
                          aria-label={`Thu hồi phiên bắt đầu lúc ${formatTimestamp(item.created_at)}`}
                          aria-disabled={locked}
                          onClick={() => {
                            if (!locked) void revokeOne(item);
                          }}
                        >
                          {busy === item.session_id
                            ? "Đang thu hồi…"
                            : "Thu hồi phiên"}
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {confirming && (
          <div className="staff-account-notice">
            <p>
              Thu hồi {live.length} phiên đang mở của {label} ({base.login_name}
              )? Người này phải đăng nhập lại.
            </p>
            <div className="staff-account-actions">
              <Button
                ref={confirmRef}
                disabled={locked}
                onClick={() => {
                  setConfirming(false);
                  setStatus(null);
                  focusAfter.current = "reload";
                  onRevokeAll();
                }}
              >
                Xác nhận thu hồi
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  restoreRevokeAll.current = true;
                  setConfirming(false);
                }}
              >
                Hủy
              </Button>
            </div>
          </div>
        )}
        <div className="staff-account-actions">
          <Button
            ref={reloadRef}
            variant="outline"
            aria-disabled={busy !== null}
            onClick={() => {
              if (busy !== null) return;
              setStatus(null);
              void load();
            }}
          >
            Tải lại
          </Button>
          {!own && live.length > 0 && !confirming && (
            <Button
              ref={revokeAllRef}
              variant="outline"
              disabled={locked}
              onClick={() => {
                setConfirming(true);
              }}
            >
              Thu hồi mọi phiên
            </Button>
          )}
          <Button
            variant="outline"
            disabled={pending || busy !== null}
            onClick={onClose}
          >
            Đóng
          </Button>
        </div>
      </div>
    </AccountDialog>
  );
}
