import { useEffect, useId, useRef, useState } from "react";
import {
  applicationFailure,
  type ApplicationRepository,
  type ApplicationRequestError,
} from "@cv/api-client/application";
import type { CompanyPage } from "@cv/api-client/company";
import type { PositionPage } from "@cv/api-client/position";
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
import { Label } from "@cv/ui/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@cv/ui/components/ui/select";
import { CandidateReadSlot } from "../candidates/lifecycle";

function readyForApplications(item: PositionPage["items"][number]) {
  return (
    !!item.readiness.rubric_id &&
    item.readiness.authored_requirements === "approved"
  );
}

export function CreateApplicationDialog({
  session,
  repository,
  pending,
  locked,
  error,
  onClose,
  onRetry,
  onSubmit,
  onRestoreFocus,
}: {
  session: MemorySessionState;
  repository: ApplicationRepository;
  pending: boolean;
  locked: boolean;
  error: ApplicationRequestError | null;
  onClose: () => void;
  onRetry: () => void;
  onSubmit: (positionId: string) => void;
  onRestoreFocus: () => void;
}) {
  const id = useId();
  const [companies, setCompanies] = useState<CompanyPage | null>(null);
  const [positions, setPositions] = useState<PositionPage | null>(null);
  const [company, setCompany] = useState("");
  const [position, setPosition] = useState("");
  const [loadingCompanies, setLoadingCompanies] = useState(false);
  const [loadingPositions, setLoadingPositions] = useState(false);
  const [readError, setReadError] = useState<ApplicationRequestError | null>(
    null,
  );
  const companyReads = useRef(new CandidateReadSlot()).current;
  const positionReads = useRef(new CandidateReadSlot()).current;
  const alive = useRef(true);
  const invoker = useRef(
    typeof document === "undefined" ? null : document.activeElement,
  );
  const companyOperation = useRef<object | null>(null);
  const positionOperation = useRef<object | null>(null);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      companyReads.clear();
      positionReads.clear();
      companyOperation.current = null;
      positionOperation.current = null;
    };
  }, [companyReads, positionReads]);

  async function loadCompanies(after: string | null) {
    const operation = {};
    companyOperation.current = operation;
    setLoadingCompanies(true);
    setReadError(null);
    try {
      const result = await companyReads.run(session, (signal) =>
        repository.companies(after, signal),
      );
      if (!result || !alive.current) return;
      setCompanies((previous) => ({
        ...result,
        items:
          after && previous
            ? [
                ...previous.items.filter(
                  (item) => !result.items.some((next) => next.id === item.id),
                ),
                ...result.items,
              ]
            : result.items,
      }));
    } catch (failure) {
      if (alive.current) {
        setCompanies(null);
        setPositions(null);
        setCompany("");
        setPosition("");
        setReadError(applicationFailure(failure));
      }
    } finally {
      if (alive.current && companyOperation.current === operation)
        setLoadingCompanies(false);
    }
  }

  async function loadPositions(companyId: string, after: string | null) {
    const operation = {};
    positionOperation.current = operation;
    setLoadingPositions(true);
    setReadError(null);
    try {
      const result = await positionReads.run(session, (signal) =>
        repository.positions(companyId, after, signal),
      );
      if (!result || !alive.current) return;
      setPositions((previous) => ({
        ...result,
        items:
          after && previous
            ? [
                ...previous.items.filter(
                  (item) => !result.items.some((next) => next.id === item.id),
                ),
                ...result.items,
              ]
            : result.items,
      }));
    } catch (failure) {
      if (alive.current) {
        setPositions(null);
        setCompanies(null);
        setCompany("");
        setPosition("");
        setReadError(applicationFailure(failure));
      }
    } finally {
      if (alive.current && positionOperation.current === operation)
        setLoadingPositions(false);
    }
  }

  useEffect(() => {
    void loadCompanies(null);
  }, [repository, session]);

  const chosen = positions?.items.find((item) => item.id === position);
  const chosenReady = !!chosen && readyForApplications(chosen);
  const canSubmit = !!chosen && !chosen.archived_at && chosenReady;
  const someNotReady = !!positions?.items.some(
    (item) => !readyForApplications(item),
  );
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) onClose();
      }}
    >
      <DialogContent
        data-cv-screen=""
        className="max-h-[calc(100dvh-2rem)] w-[min(36rem,calc(100vw-2rem))] max-w-[calc(100vw-2rem)] overflow-y-auto font-sans text-sm leading-[1.6] [&_[data-slot=cv-dialog-footer]]:flex-wrap [&_:is(p,label,h2)]:[overflow-wrap:anywhere]"
        showCloseButton={!pending}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (
            invoker.current instanceof HTMLElement &&
            invoker.current.isConnected &&
            !invoker.current.matches(":disabled")
          )
            invoker.current.focus();
          else onRestoreFocus();
        }}
        onEscapeKeyDown={(event) => {
          if (pending) event.preventDefault();
        }}
        onInteractOutside={(event) => {
          if (pending) event.preventDefault();
        }}
      >
        <DialogHeader>
          <DialogTitle>Tạo hồ sơ ứng tuyển</DialogTitle>
          <DialogDescription>
            Chọn vị trí cho ứng viên đang xem. Máy chủ sẽ gắn bản mô tả công
            việc và bộ tiêu chí đã duyệt hiện hành khi lưu.
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid min-w-0 gap-4"
          aria-busy={pending}
          onSubmit={(event) => {
            event.preventDefault();
            if (pending) return;
            if (locked) onRetry();
            else if (canSubmit) onSubmit(position);
          }}
        >
          <div className="grid min-w-0 gap-2">
            <Label htmlFor={id + "-company"}>Công ty</Label>
            <Select
              value={company}
              disabled={locked || pending || loadingCompanies}
              onValueChange={(value) => {
                positionReads.clear();
                setCompany(value);
                setPosition("");
                setPositions(null);
                void loadPositions(value, null);
              }}
            >
              <SelectTrigger id={id + "-company"}>
                <SelectValue
                  placeholder={
                    loadingCompanies ? "Đang tải công ty…" : "Chọn công ty"
                  }
                />
              </SelectTrigger>
              <SelectContent
                data-cv-screen=""
                position="popper"
                className="max-w-[calc(100vw-2rem)] text-sm [&_[data-slot=cv-select-item]]:whitespace-normal [&_[data-slot=cv-select-item]]:[overflow-wrap:anywhere]"
              >
                {companies?.items.map((item) => (
                  <SelectItem key={item.id} value={item.id}>
                    {item.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {companies?.next_after && (
              <Button
                type="button"
                variant="outline"
                disabled={pending || locked || loadingCompanies}
                onClick={() => {
                  void loadCompanies(companies.next_after);
                }}
              >
                Xem thêm công ty
              </Button>
            )}
            {companies && !companies.items.length && (
              <p role="status">Chưa có công ty đang hoạt động.</p>
            )}
          </div>
          <div className="grid min-w-0 gap-2">
            <Label htmlFor={id + "-position"}>Vị trí tuyển dụng</Label>
            <Select
              value={position}
              disabled={!company || locked || pending || loadingPositions}
              onValueChange={(value) => {
                if (positions?.items.some((item) => item.id === value))
                  setPosition(value);
              }}
            >
              <SelectTrigger id={id + "-position"}>
                <SelectValue
                  placeholder={
                    loadingPositions ? "Đang tải vị trí…" : "Chọn vị trí"
                  }
                />
              </SelectTrigger>
              <SelectContent
                data-cv-screen=""
                position="popper"
                className="max-w-[calc(100vw-2rem)] text-sm [&_[data-slot=cv-select-item]]:whitespace-normal [&_[data-slot=cv-select-item]]:[overflow-wrap:anywhere]"
              >
                {positions?.items.map((item) => {
                  const ready = readyForApplications(item);
                  return (
                    <SelectItem key={item.id} value={item.id} disabled={!ready}>
                      {ready
                        ? item.title
                        : `${item.title} (chưa có bộ tiêu chí đã duyệt)`}
                    </SelectItem>
                  );
                })}
              </SelectContent>
            </Select>
            {positions?.next_after && (
              <Button
                type="button"
                variant="outline"
                disabled={pending || locked || loadingPositions}
                onClick={() => {
                  void loadPositions(company, positions.next_after);
                }}
              >
                Xem thêm vị trí
              </Button>
            )}
            {positions && !positions.items.length && (
              <p role="status">Công ty chưa có vị trí đang hoạt động.</p>
            )}
          </div>
          {chosen &&
            (chosenReady ? (
              <p className="m-0 text-[0.8125rem] text-muted-foreground">
                Hồ sơ mới bắt đầu ở giai đoạn Đã nhận.
              </p>
            ) : (
              <p
                role="status"
                className="m-0 text-[0.8125rem] text-muted-foreground"
              >
                Vị trí này chưa có bộ tiêu chí đã duyệt; chọn vị trí khác hoặc
                duyệt bộ tiêu chí ở màn hình Vị trí tuyển dụng.
              </p>
            ))}
          {!chosen && someNotReady && (
            <p className="m-0 text-[0.8125rem] text-muted-foreground">
              Vị trí ghi “chưa có bộ tiêu chí đã duyệt” chưa nhận hồ sơ mới.
              Duyệt bộ tiêu chí ở màn hình Vị trí tuyển dụng rồi quay lại đây.
            </p>
          )}
          {(error || readError) && (
            <p
              role="alert"
              className="m-0 rounded-[var(--radius)] border border-[color-mix(in_oklab,var(--destructive)_35%,var(--border))] bg-destructive-soft px-3 py-2.5 text-[0.8125rem] font-medium text-destructive-soft-fg"
            >
              {(error ?? readError)?.record.message}
            </p>
          )}
          {readError && (
            <Button
              type="button"
              variant="outline"
              disabled={
                pending || locked || loadingCompanies || loadingPositions
              }
              onClick={() => {
                setCompany("");
                setPosition("");
                setPositions(null);
                void loadCompanies(null);
              }}
            >
              Tải lại lựa chọn
            </Button>
          )}
          {locked && !pending && (
            <p role="status">
              Kết quả lần gửi trước chưa rõ. Thử lại sẽ xác nhận lần gửi đó.
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={onClose}
            >
              Đóng
            </Button>
            <Button type="submit" disabled={pending || (!locked && !canSubmit)}>
              {pending
                ? "Đang tạo hồ sơ…"
                : locked
                  ? "Thử lại thao tác"
                  : "Tạo hồ sơ"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
