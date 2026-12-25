import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  CompanyRepository,
  companyFailure,
  type CompanyDeleteItem,
  type CompanyDeletePreview,
} from "@cv/api-client/company";
import { RetryKey } from "@cv/api-client/retry";
import type { MemorySessionState } from "@cv/api-client/session";
import { Button } from "@cv/ui/components/ui/button";
import { Checkbox } from "@cv/ui/components/ui/checkbox";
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
  removeCandidate,
  shortCandidateId,
} from "../candidates/erasure-model";
import {
  deletedIds,
  finished,
  type DeleteOutcome,
  type DeleteTarget,
} from "../deletion/run";
import { DeleteRunView } from "../deletion/run-view";
import { useDeleteRun } from "../deletion/use-delete-run";
import { intakeRunning, subscribeIntake } from "../screening/store";
import {
  INTAKE_RUNNING_NOTICE,
  checkAbsentLeaving,
  deleteOneCompany,
  keptPeopleLine,
  previewLines,
  samePreview,
} from "./delete-model";

type PreviewState =
  | { kind: "loading" }
  | { kind: "failed"; message: string }
  | { kind: "ready"; preview: CompanyDeletePreview };

/**
 * Permanent deletion of one or more companies (including positions, applications,
 * screening runs, assessments, AI proposals, and optional exclusive candidates)
 * for an admin (`staff.manage`). Mounted only while `deleting !== null`.
 */
export function DeleteCompaniesDialog({
  session,
  targets,
  onClose,
}: {
  session: MemorySessionState;
  targets: readonly DeleteTarget[];
  onClose: (deletedIds: readonly string[]) => void;
}) {
  const repository = useMemo(() => new CompanyRepository(session), [session]);
  const retryKey = useRef(new RetryKey()).current;
  const targetIds = useMemo(() => targets.map((t) => t.id), [targets]);
  const inputId = useId();
  const leavingId = useId();
  const opener = useRef<Element | null>(
    typeof document === "undefined" ? null : document.activeElement,
  );
  const intakeBusy = useSyncExternalStore(
    subscribeIntake,
    () => intakeRunning(session),
    () => intakeRunning(session),
  );

  const [previewState, setPreviewState] = useState<PreviewState>({
    kind: "loading",
  });
  const [previewAttempt, setPreviewAttempt] = useState(0);
  const [deleteLeaving, setDeleteLeaving] = useState(false);
  const [typed, setTyped] = useState("");
  const [changedNotice, setChangedNotice] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [intakeHeld, setIntakeHeld] = useState(false);

  const confirmedCompaniesRef = useRef<Map<string, CompanyDeleteItem>>(
    new Map(),
  );
  const currentLeavingRef = useRef<Set<string>>(new Set());
  const inActionRef = useRef(false);
  const aliveRef = useRef(true);
  const closedRef = useRef(false);

  const removePerson = useCallback(
    (target: DeleteTarget): Promise<DeleteOutcome> => {
      if (!currentLeavingRef.current.has(target.id)) {
        return checkAbsentLeaving(session, target.id);
      }
      return removeCandidate(session, target);
    },
    [session],
  );
  const peopleRunner = useDeleteRun(removePerson);

  const removeCompany = useCallback(
    (target: DeleteTarget): Promise<DeleteOutcome> =>
      deleteOneCompany(
        repository,
        confirmedCompaniesRef.current.get(target.id),
        retryKey,
      ),
    [repository, retryKey],
  );
  const companyRunner = useDeleteRun(removeCompany);

  const companyRunRef = useRef(companyRunner.run);
  companyRunRef.current = companyRunner.run;
  const runningRef = useRef(false);
  runningRef.current = peopleRunner.running || companyRunner.running;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      peopleRunner.stop();
      companyRunner.stop();
      if (!closedRef.current && runningRef.current) {
        closedRef.current = true;
        onCloseRef.current(
          companyRunRef.current ? deletedIds(companyRunRef.current) : [],
        );
      }
    };
  }, [peopleRunner.stop, companyRunner.stop]);

  useEffect(() => {
    const controller = new AbortController();
    setPreviewState({ kind: "loading" });
    void repository.deletePreview(targetIds, controller.signal).then(
      (preview) => {
        if (!controller.signal.aborted && aliveRef.current) {
          setPreviewState({ kind: "ready", preview });
        }
      },
      (error: unknown) => {
        if (!controller.signal.aborted && aliveRef.current) {
          setPreviewState({
            kind: "failed",
            message: companyFailure(error).record.message,
          });
        }
      },
    );
    return () => {
      controller.abort();
    };
  }, [repository, targetIds, previewAttempt]);

  const busy = checking || peopleRunner.running || companyRunner.running;

  function handleClose() {
    if (busy || closedRef.current) return;
    closedRef.current = true;
    onClose(companyRunner.run ? deletedIds(companyRunner.run) : []);
  }

  async function startCompaniesStep() {
    if (intakeRunning(session)) {
      if (aliveRef.current) setIntakeHeld(true);
      return;
    }
    if (aliveRef.current) setIntakeHeld(false);
    await companyRunner.start(targets);
  }

  async function handleSubmit() {
    if (
      inActionRef.current ||
      previewState.kind !== "ready" ||
      !confirmationMatches(typed) ||
      intakeRunning(session)
    )
      return;
    inActionRef.current = true;
    setChecking(true);
    setChangedNotice(false);
    setActionError(null);
    setIntakeHeld(false);
    const displayed = previewState.preview;
    try {
      const fresh = await repository.deletePreview(
        targetIds,
        new AbortController().signal,
      );
      if (!aliveRef.current) return;
      if (!samePreview(displayed, fresh)) {
        setPreviewState({ kind: "ready", preview: fresh });
        setTyped("");
        if (fresh.leaving.length === 0) setDeleteLeaving(false);
        setChangedNotice(true);
        return;
      }
      if (intakeRunning(session)) return;
      confirmedCompaniesRef.current = new Map(
        fresh.companies.map((item) => [item.id, item]),
      );
      currentLeavingRef.current = new Set(fresh.leaving.map((item) => item.id));
      setChecking(false);
      if (deleteLeaving && fresh.leaving.length > 0) {
        const leavingTargets: DeleteTarget[] = fresh.leaving.map((item) => ({
          id: item.id,
          label: shortCandidateId(item.id),
          revision: item.revision,
        }));
        const peopleResult = await peopleRunner.start(leavingTargets);
        if (!aliveRef.current) return;
        if (finished(peopleResult) && !peopleResult.stopped) {
          await startCompaniesStep();
        }
      } else {
        await startCompaniesStep();
      }
    } catch (error) {
      if (aliveRef.current) {
        setActionError(companyFailure(error).record.message);
      }
    } finally {
      inActionRef.current = false;
      if (aliveRef.current) setChecking(false);
    }
  }

  async function handleResume() {
    if (inActionRef.current || intakeRunning(session)) return;
    inActionRef.current = true;
    setActionError(null);
    setIntakeHeld(false);
    try {
      if (companyRunner.run !== null) {
        await companyRunner.resume();
        return;
      }
      const peopleRun = peopleRunner.run;
      if (peopleRun === null) return;
      if (!finished(peopleRun)) {
        setChecking(true);
        let fresh: CompanyDeletePreview;
        try {
          fresh = await repository.deletePreview(
            targetIds,
            new AbortController().signal,
          );
        } catch (error) {
          if (aliveRef.current) {
            setActionError(companyFailure(error).record.message);
          }
          return;
        } finally {
          if (aliveRef.current) setChecking(false);
        }
        if (!aliveRef.current || intakeRunning(session)) return;
        currentLeavingRef.current = new Set(
          fresh.leaving.map((item) => item.id),
        );
        const nextPeople = await peopleRunner.resume();
        if (!aliveRef.current) return;
        if (finished(nextPeople) && !nextPeople.stopped) {
          await startCompaniesStep();
        }
        return;
      }
      const cleared = await peopleRunner.resume();
      if (!aliveRef.current) return;
      if (finished(cleared) && !cleared.stopped) {
        await startCompaniesStep();
      }
    } finally {
      inActionRef.current = false;
      if (aliveRef.current) setChecking(false);
    }
  }

  const single = targets.length === 1;
  const started = peopleRunner.run !== null || companyRunner.run !== null;

  return (
    <Dialog
      open={true}
      onOpenChange={(next) => {
        if (!next && !busy) handleClose();
      }}
    >
      <DialogContent
        data-cv-screen=""
        className="company-delete-dialog max-w-lg"
        showCloseButton={!busy}
        onEscapeKeyDown={(event) => {
          if (busy) event.preventDefault();
        }}
        onInteractOutside={(event) => {
          if (busy) event.preventDefault();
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
          <DialogTitle>
            {single
              ? "Xóa vĩnh viễn công ty"
              : `Xóa vĩnh viễn ${String(targets.length)} công ty`}
          </DialogTitle>
          <DialogDescription>
            {single
              ? `Xóa ${targets[0]?.label ?? ""}. Không thể hoàn tác.`
              : `Xóa ${String(targets.length)} công ty đã chọn. Không thể hoàn tác.`}
          </DialogDescription>
        </DialogHeader>

        {!started ? (
          previewState.kind === "loading" ? (
            <>
              <p role="status" className="m-0 text-sm text-muted-foreground">
                Đang đếm dữ liệu sẽ bị xóa…
              </p>
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    handleClose();
                  }}
                >
                  Đóng
                </Button>
              </DialogFooter>
            </>
          ) : previewState.kind === "failed" ? (
            <>
              <p
                role="alert"
                className="m-0 rounded-[var(--radius)] border border-destructive/35 bg-destructive-soft px-3 py-2 text-sm font-medium text-destructive-soft-fg"
              >
                {previewState.message}
              </p>
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    handleClose();
                  }}
                >
                  Đóng
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setPreviewAttempt((value) => value + 1);
                  }}
                >
                  Thử lại
                </Button>
              </DialogFooter>
            </>
          ) : (
            (() => {
              const { preview } = previewState;
              const lines = previewLines(preview);
              const keptLine = keptPeopleLine(preview, deleteLeaving);
              const emptyCompany = preview.totals.positions === 0;
              return (
                <form
                  className="company-delete-form space-y-3"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void handleSubmit();
                  }}
                >
                  {emptyCompany ? (
                    <p className="m-0 text-sm text-foreground">
                      {single
                        ? "Công ty này chưa có vị trí nào. Lịch sử thay đổi của công ty cũng bị xóa."
                        : "Các công ty đã chọn chưa có vị trí nào. Lịch sử thay đổi của công ty cũng bị xóa."}
                    </p>
                  ) : (
                    <div className="space-y-2.5">
                      <div className="space-y-1">
                        <p className="m-0 text-sm font-medium text-foreground">
                          Sẽ bị xóa:
                        </p>
                        <ul className="m-0 list-disc space-y-1 pl-5 text-sm text-foreground">
                          {lines.map((line) => (
                            <li key={line}>{line}</li>
                          ))}
                        </ul>
                      </div>
                      {keptLine && (
                        <p className="m-0 text-sm text-muted-foreground">
                          {keptLine}
                        </p>
                      )}
                      {preview.leaving.length > 0 && (
                        <div className="space-y-1.5 rounded-[var(--radius)] border border-border bg-muted/40 p-3">
                          <label
                            htmlFor={leavingId}
                            className="flex cursor-pointer items-start gap-2.5 text-sm font-medium text-foreground"
                          >
                            <Checkbox
                              id={leavingId}
                              checked={deleteLeaving}
                              disabled={checking}
                              onCheckedChange={(checked) => {
                                setDeleteLeaving(checked === true);
                              }}
                            />
                            <span>
                              {single
                                ? `Xóa luôn ${String(preview.leaving.length)} ứng viên chỉ ứng tuyển vào công ty này`
                                : `Xóa luôn ${String(preview.leaving.length)} ứng viên chỉ ứng tuyển vào các công ty này`}
                            </span>
                          </label>
                          <p className="m-0 pl-8 text-xs text-muted-foreground">
                            Xóa cả tệp CV, thông tin liên hệ và điểm của họ.
                            Người có hồ sơ ở công ty khác không bị xóa.
                          </p>
                        </div>
                      )}
                    </div>
                  )}
                  <p className="m-0 text-xs text-muted-foreground">
                    Các bản sao lưu tạo trước đó vẫn còn dữ liệu này.
                  </p>
                  {changedNotice && (
                    <p
                      role="alert"
                      className="m-0 rounded-[var(--radius)] border border-destructive/35 bg-destructive-soft px-3 py-2 text-sm font-medium text-destructive-soft-fg"
                    >
                      Dữ liệu vừa thay đổi. Xem lại số liệu bên trên rồi xác
                      nhận lại.
                    </p>
                  )}
                  {actionError && (
                    <p
                      role="alert"
                      className="m-0 rounded-[var(--radius)] border border-destructive/35 bg-destructive-soft px-3 py-2 text-sm font-medium text-destructive-soft-fg"
                    >
                      {actionError}
                    </p>
                  )}
                  {intakeBusy && (
                    <p
                      role="alert"
                      className="m-0 rounded-[var(--radius)] border border-destructive/35 bg-destructive-soft px-3 py-2 text-sm font-medium text-destructive-soft-fg"
                    >
                      {INTAKE_RUNNING_NOTICE}
                    </p>
                  )}
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor={inputId}>
                      Nhập {ERASE_CONFIRMATION} để xác nhận
                    </Label>
                    <Input
                      id={inputId}
                      autoComplete="off"
                      value={typed}
                      disabled={checking}
                      onChange={(event) => {
                        setTyped(event.target.value);
                        setActionError(null);
                      }}
                    />
                  </div>
                  <DialogFooter>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={busy}
                      onClick={() => {
                        handleClose();
                      }}
                    >
                      Đóng
                    </Button>
                    <Button
                      type="submit"
                      variant="destructive"
                      disabled={
                        busy || intakeBusy || !confirmationMatches(typed)
                      }
                    >
                      {single
                        ? "Xóa công ty"
                        : `Xóa ${String(targets.length)} công ty`}
                    </Button>
                  </DialogFooter>
                </form>
              );
            })()
          )
        ) : (
          <div className="space-y-4">
            {intakeBusy && (
              <p
                role="alert"
                className="m-0 rounded-[var(--radius)] border border-destructive/35 bg-destructive-soft px-3 py-2 text-sm font-medium text-destructive-soft-fg"
              >
                {INTAKE_RUNNING_NOTICE}
              </p>
            )}
            {actionError && (
              <p
                role="alert"
                className="m-0 rounded-[var(--radius)] border border-destructive/35 bg-destructive-soft px-3 py-2 text-sm font-medium text-destructive-soft-fg"
              >
                {actionError}
              </p>
            )}
            {peopleRunner.run !== null && (
              <div className="space-y-2">
                <p className="m-0 text-sm font-semibold text-foreground">
                  Bước 1 trên 2: xóa ứng viên
                </p>
                <DeleteRunView
                  run={peopleRunner.run}
                  running={peopleRunner.running}
                  stopping={peopleRunner.stopping}
                  noun="ứng viên"
                  hasNextStep={companyRunner.run === null}
                  resumeDisabled={busy || intakeBusy}
                  onStop={peopleRunner.stop}
                  onResume={() => {
                    void handleResume();
                  }}
                />
                {companyRunner.run === null && !peopleRunner.running && (
                  <>
                    <p className="m-0 text-sm text-muted-foreground">
                      Chưa xóa công ty nào vì chưa xóa hết ứng viên.
                    </p>
                    {intakeHeld &&
                      finished(peopleRunner.run) &&
                      !peopleRunner.run.stopped && (
                        <div className="flex flex-wrap justify-end gap-2">
                          <Button
                            type="button"
                            variant="destructive"
                            disabled={busy || intakeBusy}
                            onClick={() => {
                              void handleResume();
                            }}
                          >
                            Tiếp tục xóa
                          </Button>
                        </div>
                      )}
                  </>
                )}
              </div>
            )}
            {companyRunner.run !== null && (
              <div className="space-y-2">
                {peopleRunner.run !== null && (
                  <p className="m-0 text-sm font-semibold text-foreground">
                    Bước 2 trên 2: xóa công ty
                  </p>
                )}
                <DeleteRunView
                  run={companyRunner.run}
                  running={companyRunner.running}
                  stopping={companyRunner.stopping}
                  noun="công ty"
                  resumeDisabled={busy || intakeBusy}
                  onStop={companyRunner.stop}
                  onResume={() => {
                    void handleResume();
                  }}
                />
              </div>
            )}
            {!busy && (
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    handleClose();
                  }}
                >
                  Đóng
                </Button>
              </DialogFooter>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
