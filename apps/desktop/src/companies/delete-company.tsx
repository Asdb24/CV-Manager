import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  CompanyRepository,
  companyFailure,
  staffAuthorityKey,
  type Company,
  type CompanyFailure,
} from "@cv/api-client/company";
import { outcomeUnknown, RetryKey } from "@cv/api-client/retry";
import type { MemorySessionState } from "@cv/api-client/session";
import { Button } from "@cv/ui/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@cv/ui/components/ui/dialog";
import { Input } from "@cv/ui/components/ui/input";
import { Label } from "@cv/ui/components/ui/label";
import {
  ERASE_CONFIRMATION,
  confirmationMatches,
} from "../candidates/erasure-model";

export const DELETE_COMPANY_WARNING =
  "Không thể hoàn tác. Chỉ xóa được công ty chưa từng có vị trí tuyển dụng nào (kể cả vị trí đã lưu trữ). Lịch sử thay đổi của công ty cũng bị xóa; các bản sao lưu tạo trước khi xóa vẫn còn công ty này.";

/**
 * Permanent deletion of a company with no positions, for an admin (`staff.manage`).
 * Self-contained with its own `RetryKey` so an unconfirmed delete never locks the
 * rest of the company workspace behind a 404 retry.
 */
export function DeleteCompanyDialog({
  open,
  session,
  company,
  onClose,
  onDeleted,
  onReloadCompany,
}: {
  open: boolean;
  session: MemorySessionState;
  company: Company;
  onClose: () => void;
  /** The company is gone (deleted now or already absent): leave its view. */
  onDeleted: () => void;
  onReloadCompany?: (() => void) | undefined;
}) {
  const repository = useMemo(() => new CompanyRepository(session), [session]);
  const authority = staffAuthorityKey(session);
  const retryKey = useRef(new RetryKey()).current;
  const opener = useRef<Element | null>(null);
  const inFlight = useRef(false);
  const alive = useRef(true);
  const inputId = useId();
  const [typed, setTyped] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [failure, setFailure] = useState<CompanyFailure | null>(null);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    retryKey.settle();
    setUncertain(false);
    setFailure(null);
  }, [session, authority, retryKey]);

  useEffect(() => {
    if (open) {
      opener.current =
        typeof document === "undefined" ? null : document.activeElement;
      setTyped("");
      setFailure(null);
      setDeleting(false);
      setUncertain(false);
    }
  }, [open, company.id]);

  async function submitDelete() {
    if (inFlight.current || !confirmationMatches(typed)) return;
    inFlight.current = true;
    setDeleting(true);
    setFailure(null);
    const ticket = session.ticket();
    const key = retryKey.for({
      id: company.id,
      expected_revision: company.revision,
    });
    const signal = new AbortController().signal;
    try {
      await repository.delete(
        company.id,
        { expected_revision: company.revision },
        key,
        signal,
      );
      if (!alive.current || !session.isCurrent(ticket)) return;
      retryKey.settle();
      setUncertain(false);
      onDeleted();
    } catch (error) {
      if (!alive.current || !session.isCurrent(ticket)) return;
      const err = companyFailure(error);
      // An earlier attempt may have deleted the company before its answer was lost.
      if (err.status === 404 || err.record.code === "COMPANY_NOT_FOUND") {
        retryKey.settle();
        setUncertain(false);
        onDeleted();
        return;
      }
      setFailure(err.record);
      if (outcomeUnknown(err.status)) {
        setUncertain(true);
      } else {
        retryKey.settle();
        setUncertain(false);
      }
    } finally {
      inFlight.current = false;
      if (alive.current && session.isCurrent(ticket)) setDeleting(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !deleting) onClose();
      }}
    >
      <DialogContent
        data-cv-screen=""
        className="company-delete-dialog max-w-lg"
        showCloseButton={!deleting}
        onEscapeKeyDown={(event) => {
          if (deleting) event.preventDefault();
        }}
        onInteractOutside={(event) => {
          if (deleting) event.preventDefault();
        }}
        onCloseAutoFocus={(event) => {
          if (
            opener.current instanceof HTMLElement &&
            opener.current.isConnected
          ) {
            event.preventDefault();
            opener.current.focus();
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>Xóa vĩnh viễn công ty</DialogTitle>
          <DialogDescription>
            Xóa vĩnh viễn {company.name}. {DELETE_COMPANY_WARNING}
          </DialogDescription>
        </DialogHeader>
        <form
          className="company-delete-form space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            void submitDelete();
          }}
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={inputId}>
              Nhập {ERASE_CONFIRMATION} để xác nhận
            </Label>
            <Input
              id={inputId}
              autoComplete="off"
              value={typed}
              disabled={deleting}
              onChange={(event) => {
                setTyped(event.target.value);
                setFailure(null);
              }}
            />
          </div>
          {uncertain && (
            <p role="status" className="m-0 text-sm text-muted-foreground">
              Chưa xác nhận kết quả. Thử lại sẽ dùng cùng khóa của lần gửi
              trước.
            </p>
          )}
          {failure && (
            <p
              role="alert"
              className="rounded-[var(--radius)] border border-destructive/35 bg-destructive-soft px-3 py-2 text-sm font-medium text-destructive-soft-fg"
            >
              {failure.message}
            </p>
          )}
          {failure?.action === "reload_current_revision" && onReloadCompany && (
            <div>
              <Button
                type="button"
                variant="outline"
                disabled={deleting}
                onClick={onReloadCompany}
              >
                Tải lại công ty
              </Button>
            </div>
          )}
          {deleting && (
            <p role="status" className="m-0 text-sm text-muted-foreground">
              Đang xóa công ty…
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={deleting}
              onClick={onClose}
            >
              Đóng
            </Button>
            <Button
              type="submit"
              variant="destructive"
              disabled={deleting || !confirmationMatches(typed)}
            >
              {deleting
                ? "Đang xóa…"
                : uncertain
                  ? "Thử lại thao tác"
                  : "Xóa vĩnh viễn"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
