import { useCallback, useEffect, useRef, useState } from "react";
import { staffAuthorityKey } from "@cv/api-client/company";
import type { MemorySessionState } from "@cv/api-client/session";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@cv/ui/components/ui/table";
import { neighbourAfterRemoval } from "../focus";
import { formatTimestamp } from "../format";
import { AccessNotice } from "./access-notice";
import {
  type PendingAccount,
  type StaffRecord,
  type StaffSessionRecord,
} from "./commands";
import { AccountDialog } from "./dialog";
import {
  REVOKE_ALL_UNCERTAIN,
  SESSIONS_DIALOG_TEXT,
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
  blocked,
  stale,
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
  blocked: boolean;
  stale: boolean;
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
  const blockedRef = useRef(blocked);
  blockedRef.current = blocked;
  const generation = useRef(0);
  const abort = useRef<AbortController | null>(null);
  const reloadRef = useRef<HTMLButtonElement>(null);
  const revokeAllRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const focusAfter = useRef<string | null>(null);
  const restoreRevokeAll = useRef(false);
  const rowButtons = useRef(new Map<string, HTMLButtonElement>());

  const load = useCallback(async () => {
    if (blockedRef.current) return;
    const scope = staffAuthorityKey(session);
    if (!scope) return;
    const ticket = session.ticket();
    const mine = ++generation.current;
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    const current = () =>
      alive.current &&
      !blockedRef.current &&
      !controller.signal.aborted &&
      mine === generation.current &&
      session.isCurrent(ticket) &&
      scope === staffAuthorityKey(session);
    // The table stays while it reloads (marked busy), so a focused row button is not lost.
    setState("loading");
    let responseStatus: number | null = null;
    let code: string | null = null;
    try {
      const result = await session
        .client()
        .GET("/staff/v1/users/{user_id}/sessions", {
          signal: controller.signal,
          params: { path: { user_id: base.user_id } },
        });
      if (!current()) return;
      responseStatus = result.response.status;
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
            responseStatus !== null &&
              responseStatus >= 200 &&
              responseStatus < 300
              ? null
              : responseStatus,
            code,
          ),
        );
        setState("error");
      }
    }
  }, [session, base.user_id]);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      generation.current += 1;
      abort.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (blocked) {
      generation.current += 1;
      abort.current?.abort();
      return;
    }
    void load();
    return () => {
      generation.current += 1;
      abort.current?.abort();
    };
  }, [load, reloadToken, blocked]);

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
  const locked = !!command || busy !== null || blocked;

  async function revokeOne(item: StaffSessionRecord) {
    const scope = staffAuthorityKey(session);
    if (!scope || locked || blockedRef.current) return;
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
        scope !== staffAuthorityKey(session)
      )
        return;
      setStatus(revokeOneText(result.response.status));
      if (result.response.ok) {
        focusAfter.current =
          neighbourAfterRemoval(ids, item.session_id) ?? "reload";
      }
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
      title={`Các lần đăng nhập của ${label}`}
      pending={pending || busy !== null}
      onClose={onClose}
      className="w-[min(52rem,calc(100vw-2rem))]"
    >
      <div className="space-y-4">
        <div className="space-y-1 text-sm text-muted-foreground">
          <p className="m-0">
            Tài khoản:{" "}
            <strong className="font-semibold text-foreground">{label}</strong> (
            {base.login_name})
          </p>
          <p className="m-0">
            Chỉ ghi thời điểm bắt đầu, hết hạn và lý do kết thúc; ứng dụng không
            ghi địa chỉ mạng hay tên máy.
          </p>
        </div>

        <AccessNotice blocked={blocked} stale={stale} />

        {state === "loading" && (
          <p role="status" className="m-0 text-sm text-muted-foreground">
            {SESSIONS_DIALOG_TEXT.loading}
          </p>
        )}
        {state === "error" && (
          <p
            role="alert"
            className="m-0 rounded-[var(--radius)] border border-destructive/35 bg-destructive-soft px-3.5 py-2.5 text-sm font-medium text-destructive-soft-fg"
          >
            {problem}
          </p>
        )}
        {shown &&
          (shown.alert ? (
            <p
              role="alert"
              className="m-0 rounded-[var(--radius)] border border-destructive/35 bg-destructive-soft px-3.5 py-2.5 text-sm font-medium text-destructive-soft-fg"
            >
              {shown.text}
            </p>
          ) : (
            <p
              role="status"
              className="m-0 rounded-[var(--radius)] border border-success/45 bg-success-soft px-3.5 py-2.5 text-sm font-medium text-success"
            >
              {shown.text}
            </p>
          ))}

        {command &&
          command.editor.kind === "revoke-all" &&
          (command.active || command.outcome?.kind === "uncertain") && (
            <div
              role="status"
              className="space-y-2.5 rounded-[var(--radius)] border border-warning/45 bg-warning-soft p-3.5 text-sm"
            >
              <strong className="block font-semibold text-foreground">
                {pending
                  ? SESSIONS_DIALOG_TEXT.pendingAll
                  : "Chưa xác nhận kết quả"}
              </strong>
              {!pending && (
                <p className="m-0 text-muted-foreground">
                  {REVOKE_ALL_UNCERTAIN}
                </p>
              )}
              <div>
                <Button
                  type="button"
                  variant="outline"
                  disabled={blocked}
                  aria-disabled={pending || blocked}
                  onClick={() => {
                    if (!pending && !blocked) onRetry();
                  }}
                >
                  {pending
                    ? SESSIONS_DIALOG_TEXT.signingOut
                    : "Thử lại thao tác"}
                </Button>
              </div>
            </div>
          )}

        {state === "ready" && !items.length && (
          <p role="status" className="m-0 text-sm text-muted-foreground">
            {SESSIONS_DIALOG_TEXT.empty}
          </p>
        )}

        {state !== "error" && items.length > 0 && (
          <Table
            scrollable
            containerLabel={SESSIONS_DIALOG_TEXT.tableLabel}
            aria-busy={state === "loading"}
          >
            <TableCaption>{SESSIONS_DIALOG_TEXT.tableCaption}</TableCaption>
            <TableHeader>
              <TableRow>
                <TableHead>Bắt đầu</TableHead>
                <TableHead>Hết hạn</TableHead>
                <TableHead>Trạng thái</TableHead>
                <TableHead>Thao tác</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((item) => (
                <TableRow key={item.session_id}>
                  <TableCell className="tabular-nums">
                    <time dateTime={item.created_at} title={item.created_at}>
                      {formatTimestamp(item.created_at)}
                    </time>
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-col gap-0.5 tabular-nums">
                      <time dateTime={item.expires_at} title={item.expires_at}>
                        {formatTimestamp(item.expires_at)}
                      </time>
                      {item.ended_at && item.state === "ended" && (
                        <small className="text-xs text-muted-foreground">
                          Kết thúc{" "}
                          <time dateTime={item.ended_at} title={item.ended_at}>
                            {formatTimestamp(item.ended_at)}
                          </time>
                        </small>
                      )}
                    </div>
                  </TableCell>
                  <TableCell>
                    <Badge
                      variant={
                        item.state === "active"
                          ? item.current
                            ? "accent"
                            : "success"
                          : "secondary"
                      }
                    >
                      {sessionStateLabel(item)}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    {revocable(item) && (
                      <Button
                        ref={(node) => {
                          if (node)
                            rowButtons.current.set(item.session_id, node);
                          else rowButtons.current.delete(item.session_id);
                        }}
                        type="button"
                        variant="ghost"
                        size="sm"
                        aria-label={`Đăng xuất lần đăng nhập bắt đầu lúc ${formatTimestamp(item.created_at)}`}
                        disabled={blocked}
                        aria-disabled={locked}
                        onClick={() => {
                          if (!locked) void revokeOne(item);
                        }}
                      >
                        {busy === item.session_id
                          ? SESSIONS_DIALOG_TEXT.signingOut
                          : SESSIONS_DIALOG_TEXT.signOutOne}
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}

        {confirming && (
          <div className="space-y-3 rounded-[var(--radius)] border border-warning/45 bg-warning-soft p-3.5 text-sm">
            <p className="m-0 font-medium text-foreground">
              Đăng xuất khỏi mọi nơi ({live.length} lần đăng nhập đang mở của{" "}
              {label} ({base.login_name}))? Người này phải đăng nhập lại.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                ref={confirmRef}
                type="button"
                variant="destructive"
                disabled={locked}
                onClick={() => {
                  setConfirming(false);
                  setStatus(null);
                  focusAfter.current = "reload";
                  onRevokeAll();
                }}
              >
                {SESSIONS_DIALOG_TEXT.signOutAll}
              </Button>
              <Button
                type="button"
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

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-4">
          <Button
            ref={reloadRef}
            type="button"
            variant="outline"
            disabled={blocked}
            aria-disabled={busy !== null || blocked}
            onClick={() => {
              if (busy !== null || blocked) return;
              setStatus(null);
              void load();
            }}
          >
            Tải lại
          </Button>
          {!own && live.length > 0 && !confirming && (
            <Button
              ref={revokeAllRef}
              type="button"
              variant="outline"
              disabled={locked}
              onClick={() => {
                setConfirming(true);
              }}
            >
              {SESSIONS_DIALOG_TEXT.signOutAll}
            </Button>
          )}
          <Button
            type="button"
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
