import { useCallback, useEffect, useRef, useState } from "react";
import {
  readStaffAccess,
  staffAuthorityKey,
  StaffAccessUnavailable,
  type StaffAccess,
} from "@cv/api-client/company";
import type { AccessSnapshot, DesktopAccess } from "./companies/access";
import {
  createShellAccessRetryController,
  type ShellAccessRetryController,
} from "./support/shell-access-retry";

export type ShellAccessState = {
  authority: string | null;
  state: "loading" | "ready" | "error";
  value: StaffAccess | null;
  errorMessage: string;
};

/**
 * Loads `/staff/v1/access` for the current session authority, refreshes on window focus,
 * and retries transient failures via `createShellAccessRetryController`.
 */
export function useShellAccess(
  access: DesktopAccess,
  snapshot: AccessSnapshot,
  passwordChangeRequired: boolean,
) {
  const authorityKey =
    snapshot.identity && access.session && !passwordChangeRequired
      ? staffAuthorityKey(access.session)
      : null;

  const [shellAccess, setShellAccess] = useState<ShellAccessState>({
    authority: null,
    state: "loading",
    value: null,
    errorMessage: "",
  });

  const refreshShellAccess = useCallback(
    async (signal?: AbortSignal): Promise<StaffAccess | null> => {
      const currentSession = access.session;
      const key = currentSession ? staffAuthorityKey(currentSession) : null;
      if (
        !currentSession ||
        !key ||
        currentSession.identity()?.password_change_required
      ) {
        setShellAccess({
          authority: null,
          state: "loading",
          value: null,
          errorMessage: "",
        });
        return null;
      }
      const ownController = signal ? null : new AbortController();
      const effectiveSignal =
        signal ?? ownController?.signal ?? new AbortController().signal;
      const isCurrent = () =>
        !effectiveSignal.aborted &&
        access.session === currentSession &&
        !currentSession.identity()?.password_change_required &&
        staffAuthorityKey(currentSession) === key;
      try {
        const value = await readStaffAccess(currentSession, effectiveSignal);
        if (!isCurrent()) return null;
        setShellAccess({
          authority: key,
          state: "ready",
          value,
          errorMessage: "",
        });
        return value;
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return null;
        }
        if (!isCurrent()) return null;
        if (err instanceof StaffAccessUnavailable && err.status === 401) {
          void access.recheck();
        }
        setShellAccess((prev) =>
          prev.authority === key && prev.value
            ? prev
            : {
                authority: key,
                state: "error",
                value: null,
                errorMessage: "Chưa kiểm tra được quyền truy cập.",
              },
        );
        return null;
      }
    },
    [access],
  );

  const recheckAccess = useCallback(async () => {
    const sessionValid = await access.recheck();
    if (!sessionValid) return false;
    return (await refreshShellAccess()) !== null;
  }, [access, refreshShellAccess]);

  useEffect(() => {
    if (!authorityKey) {
      setShellAccess({
        authority: null,
        state: "loading",
        value: null,
        errorMessage: "",
      });
      return;
    }
    setShellAccess({
      authority: authorityKey,
      state: "loading",
      value: null,
      errorMessage: "",
    });
    const controller = new AbortController();
    let focusController: AbortController | null = null;
    void refreshShellAccess(controller.signal);
    const onFocus = () => {
      focusController?.abort();
      focusController = new AbortController();
      void refreshShellAccess(focusController.signal);
    };
    window.addEventListener("focus", onFocus);
    return () => {
      controller.abort();
      focusController?.abort();
      window.removeEventListener("focus", onFocus);
    };
  }, [authorityKey, refreshShellAccess]);

  const activeShellAccess: ShellAccessState =
    authorityKey && shellAccess.authority === authorityKey
      ? shellAccess
      : {
          authority: authorityKey,
          state: "loading",
          value: null,
          errorMessage: "",
        };

  const shellRetryBlocked = Boolean(snapshot.message);
  const shellRetryRef = useRef<ShellAccessRetryController | null>(null);
  useEffect(() => {
    const ctrl = createShellAccessRetryController({
      retry: (signal) => refreshShellAccess(signal),
    });
    shellRetryRef.current = ctrl;
    return () => {
      ctrl.dispose();
      if (shellRetryRef.current === ctrl) {
        shellRetryRef.current = null;
      }
    };
  }, [refreshShellAccess]);

  useEffect(() => {
    shellRetryRef.current?.sync({
      authorityKey,
      blocked: shellRetryBlocked,
      accessState: activeShellAccess.state,
      hasValue: Boolean(activeShellAccess.value),
    });
  }, [
    refreshShellAccess,
    authorityKey,
    shellRetryBlocked,
    activeShellAccess.state,
    activeShellAccess.value,
  ]);

  return {
    authorityKey,
    activeShellAccess,
    refreshShellAccess,
    recheckAccess,
  };
}
