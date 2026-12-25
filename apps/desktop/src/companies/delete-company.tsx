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
import { DialogFooter } from "@cv/ui/components/ui/dialog";
import {
  candidateTarget,
  confirmationMatches,
  removeCandidate,
} from "../candidates/erasure-model";
import {
  ConfirmDeleteField,
  DeleteDialog,
  DeleteTargetList,
  ErrorNote,
} from "../deletion/dialog-parts";
import {
  deletedIds,
  finished,
  keptIds,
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

const COUNTING_PREVIEW_NOTICE = "Đang đếm dữ liệu sẽ bị xóa…";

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
  onReload,
}: {
  session: MemorySessionState;
  targets: readonly DeleteTarget[];
  onClose: (deletedIds: readonly string[], keptIds: readonly string[]) => void;
  onReload?: (() => void) | undefined;
}) {
  const repository = useMemo(() => new CompanyRepository(session), [session]);
  const retryKey = useRef(new RetryKey()).current;
  const targetIds = useMemo(() => targets.map((t) => t.id), [targets]);
  const leavingId = useId();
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

  const confirmedCompaniesRef = useRef<Map<string, CompanyDeleteItem>>(
    new Map(),
  );
  const currentLeavingRef = useRef<Set<string>>(new Set());
  const inActionRef = useRef(false);
  const aliveRef = useRef(true);
  const closedRef = useRef(false);
  const isAlive = () => aliveRef.current;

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
          companyRunRef.current ? keptIds(companyRunRef.current) : [],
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
    const ids = companyRunner.run ? deletedIds(companyRunner.run) : [];
    const kept = companyRunner.run ? keptIds(companyRunner.run) : [];
    onClose(ids, kept);
    if (
      ids.length === 0 &&
      (peopleRunner.run !== null || companyRunner.run !== null)
    ) {
      onReload?.();
    }
  }

  function startCompaniesStep() {
    if (intakeRunning(session)) return Promise.resolve(undefined);
    return companyRunner.start(targets);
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
    const displayed = previewState.preview;
    try {
      const fresh = await repository.deletePreview(
        targetIds,
        new AbortController().signal,
      );
      if (!isAlive()) return;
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
        const leavingTargets: DeleteTarget[] =
          fresh.leaving.map(candidateTarget);
        const peopleResult = await peopleRunner.start(leavingTargets);
        if (!isAlive()) return;
        if (finished(peopleResult) && !peopleResult.stopped) {
          await startCompaniesStep();
        }
      } else {
        await startCompaniesStep();
      }
    } catch (error) {
      if (isAlive()) {
        setActionError(companyFailure(error).record.message);
      }
    } finally {
      inActionRef.current = false;
      if (isAlive()) setChecking(false);
    }
  }

  async function handleResume() {
    if (inActionRef.current || intakeRunning(session)) return;
    inActionRef.current = true;
    setActionError(null);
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
          if (isAlive()) {
            setActionError(companyFailure(error).record.message);
          }
          return;
        } finally {
          if (isAlive()) setChecking(false);
        }
        if (!isAlive() || intakeRunning(session)) return;
        currentLeavingRef.current = new Set(
          fresh.leaving.map((item) => item.id),
        );
        const nextPeople = await peopleRunner.resume();
        if (!isAlive()) return;
        if (finished(nextPeople) && !nextPeople.stopped) {
          await startCompaniesStep();
        }
        return;
      }
      const cleared = await peopleRunner.resume();
      if (!isAlive()) return;
      if (finished(cleared) && !cleared.stopped) {
        await startCompaniesStep();
      }
    } finally {
      inActionRef.current = false;
      if (isAlive()) setChecking(false);
    }
  }

  const single = targets.length === 1;
  const started = peopleRunner.run !== null || companyRunner.run !== null;

  return (
    <DeleteDialog
      className="company-delete-dialog"
      title={
        single
          ? "Xóa vĩnh viễn công ty"
          : `Xóa vĩnh viễn ${String(targets.length)} công ty`
      }
      description={
        single
          ? `Xóa ${targets[0]?.label ?? ""}. Không thể hoàn tác.`
          : `Xóa ${String(targets.length)} công ty đã chọn. Không thể hoàn tác.`
      }
      busy={busy}
      onClose={handleClose}
    >
      {!started ? (
        previewState.kind === "loading" ? (
          <>
            <p role="status" className="m-0 text-sm text-muted-foreground">
              {COUNTING_PREVIEW_NOTICE}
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
            <ErrorNote>{previewState.message}</ErrorNote>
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
                {!single && preview.companies.length > 0 && (
                  <DeleteTargetList
                    label="Danh sách công ty sẽ bị xóa"
                    items={preview.companies.map((company) => ({
                      id: company.id,
                      text: `${company.name} — ${String(company.positions)} vị trí, ${String(company.applications)} hồ sơ`,
                    }))}
                  />
                )}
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
                          Xóa cả tệp CV, thông tin liên hệ và điểm của họ. Người
                          có hồ sơ ở công ty khác không bị xóa.
                        </p>
                      </div>
                    )}
                  </div>
                )}
                <p className="m-0 text-xs text-muted-foreground">
                  Các bản sao lưu tạo trước đó vẫn còn dữ liệu này.
                </p>
                {checking && (
                  <p
                    role="status"
                    className="m-0 text-sm text-muted-foreground"
                  >
                    {COUNTING_PREVIEW_NOTICE}
                  </p>
                )}
                {changedNotice && (
                  <ErrorNote>
                    Dữ liệu vừa thay đổi. Xem lại số liệu bên trên rồi xác nhận
                    lại.
                  </ErrorNote>
                )}
                {actionError && <ErrorNote>{actionError}</ErrorNote>}
                {intakeBusy && <ErrorNote>{INTAKE_RUNNING_NOTICE}</ErrorNote>}
                <ConfirmDeleteField
                  value={typed}
                  readOnly={checking}
                  onChange={(value) => {
                    setTyped(value);
                    setActionError(null);
                  }}
                />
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
                    disabled={busy || intakeBusy || !confirmationMatches(typed)}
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
          {intakeBusy && <ErrorNote>{INTAKE_RUNNING_NOTICE}</ErrorNote>}
          {actionError && <ErrorNote>{actionError}</ErrorNote>}
          {peopleRunner.run !== null && (
            <div className="space-y-2">
              <p className="m-0 text-sm font-semibold text-foreground">
                Bước 1 trên 2: xóa ứng viên
              </p>
              {checking ? (
                <p role="status" className="m-0 text-sm text-muted-foreground">
                  {COUNTING_PREVIEW_NOTICE}
                </p>
              ) : (
                <>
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
                    <p className="m-0 text-sm text-muted-foreground">
                      {finished(peopleRunner.run)
                        ? "Đã xử lý hết ứng viên, chưa xóa công ty nào. Bấm Tiếp tục xóa để xóa công ty."
                        : "Chưa xóa công ty nào vì chưa xóa hết ứng viên."}
                    </p>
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
    </DeleteDialog>
  );
}
