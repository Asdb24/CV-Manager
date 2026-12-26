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
  DELETE_FAILED,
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
  UNSUPPORTED_COMPANY_REASON,
  companyTarget,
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
  onClose: (
    deletedIds: readonly string[],
    keptIds: readonly string[],
    missingIds: readonly string[],
  ) => void;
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
  const [plannedPeople, setPlannedPeople] = useState<readonly DeleteTarget[]>(
    [],
  );

  const readyPreview =
    previewState.kind === "ready" ? previewState.preview : null;
  const deletableCompanies = useMemo(
    () =>
      readyPreview
        ? readyPreview.companies.filter((company) => !company.unsupported)
        : [],
    [readyPreview],
  );
  const unsupportedCompanies = useMemo(
    () =>
      readyPreview
        ? readyPreview.companies.filter((company) => company.unsupported)
        : [],
    [readyPreview],
  );
  const missingIds = useMemo(() => {
    if (!readyPreview) return [];
    const present = new Set(
      readyPreview.companies.map((company) => company.id),
    );
    return targetIds.filter((id) => !present.has(id));
  }, [readyPreview, targetIds]);

  const confirmedCompaniesRef = useRef<Map<string, CompanyDeleteItem>>(
    new Map(),
  );
  const deletedCompanyIdsRef = useRef<readonly string[]>([]);
  const plannedPeopleRef = useRef<readonly DeleteTarget[]>(plannedPeople);
  plannedPeopleRef.current = plannedPeople;
  const missingIdsRef = useRef<readonly string[]>(missingIds);
  missingIdsRef.current = missingIds;
  const inActionRef = useRef(false);
  const aliveRef = useRef(true);
  const closedRef = useRef(false);
  const isAlive = () => aliveRef.current;

  const removeCompany = useCallback(
    (target: DeleteTarget): Promise<DeleteOutcome> => {
      const item = confirmedCompaniesRef.current.get(target.id);
      if (!item) {
        return Promise.resolve({ kind: "interrupted", reason: DELETE_FAILED });
      }
      return deleteOneCompany(repository, item, retryKey);
    },
    [repository, retryKey],
  );
  const companyRunner = useDeleteRun(removeCompany);

  const removePerson = useCallback(
    (target: DeleteTarget, retried: boolean): Promise<DeleteOutcome> =>
      removeCandidate(session, target, deletedCompanyIdsRef.current, retried),
    [session],
  );
  const peopleRunner = useDeleteRun(removePerson);

  const companyRunRef = useRef(companyRunner.run);
  companyRunRef.current = companyRunner.run;
  const runningRef = useRef(false);
  runningRef.current = companyRunner.running || peopleRunner.running;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      companyRunner.stop();
      peopleRunner.stop();
      if (!closedRef.current && runningRef.current) {
        closedRef.current = true;
        onCloseRef.current(
          companyRunRef.current ? deletedIds(companyRunRef.current) : [],
          companyRunRef.current ? keptIds(companyRunRef.current) : [],
          missingIdsRef.current,
        );
      }
    };
  }, [companyRunner.stop, peopleRunner.stop]);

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

  const busy = checking || companyRunner.running || peopleRunner.running;

  function handleClose() {
    if (busy || closedRef.current) return;
    closedRef.current = true;
    const ids = companyRunner.run ? deletedIds(companyRunner.run) : [];
    const kept = companyRunner.run ? keptIds(companyRunner.run) : [];
    onClose(ids, kept, missingIds);
    if (
      ids.length === 0 &&
      (companyRunner.run !== null || missingIds.length > 0)
    ) {
      onReload?.();
    }
  }

  function startPeopleStep(
    leavingTargets: readonly DeleteTarget[],
    removedCompanies: readonly string[],
  ) {
    if (
      leavingTargets.length === 0 ||
      removedCompanies.length === 0 ||
      intakeRunning(session)
    )
      return Promise.resolve(undefined);
    deletedCompanyIdsRef.current = removedCompanies;
    return peopleRunner.start(leavingTargets);
  }

  async function handleSubmit() {
    if (
      inActionRef.current ||
      previewState.kind !== "ready" ||
      deletableCompanies.length === 0 ||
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
        const freshDeletable = fresh.companies.filter(
          (item) => !item.unsupported,
        );
        if (fresh.leaving.length === 0 || freshDeletable.length === 0) {
          setDeleteLeaving(false);
        }
        setChangedNotice(freshDeletable.length > 0);
        return;
      }
      if (intakeRunning(session)) return;
      const deletable = fresh.companies.filter((item) => !item.unsupported);
      if (deletable.length === 0) return;
      confirmedCompaniesRef.current = new Map(
        deletable.map((item) => [item.id, item]),
      );
      const leavingTargets: DeleteTarget[] =
        deleteLeaving && fresh.leaving.length > 0
          ? fresh.leaving.map(candidateTarget)
          : [];
      plannedPeopleRef.current = leavingTargets;
      setPlannedPeople(leavingTargets);
      setChecking(false);
      const companyResult = await companyRunner.start(
        deletable.map(companyTarget),
      );
      if (!isAlive()) return;
      if (
        leavingTargets.length > 0 &&
        finished(companyResult) &&
        !companyResult.stopped
      ) {
        await startPeopleStep(leavingTargets, deletedIds(companyResult));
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
      if (peopleRunner.run !== null) {
        await peopleRunner.resume();
        return;
      }
      if (companyRunner.run === null) return;
      const cleared = await companyRunner.resume();
      if (!isAlive()) return;
      if (
        plannedPeopleRef.current.length > 0 &&
        finished(cleared) &&
        !cleared.stopped
      ) {
        await startPeopleStep(plannedPeopleRef.current, deletedIds(cleared));
      }
    } finally {
      inActionRef.current = false;
      if (isAlive()) setChecking(false);
    }
  }

  const companyRun = companyRunner.run;
  const peopleRun = peopleRunner.run;
  const activeCount = readyPreview ? deletableCompanies.length : targets.length;
  const single = activeCount === 1;
  const singleCompanyName =
    deletableCompanies[0]?.name ?? targets[0]?.label ?? "";
  const twoStep = plannedPeople.length > 0;
  const hasDeletedCompany =
    companyRun !== null && deletedIds(companyRun).length > 0;

  const dialogTitle =
    readyPreview && deletableCompanies.length === 0
      ? targets.length === 1
        ? "Xóa vĩnh viễn công ty"
        : `Xóa vĩnh viễn ${String(targets.length)} công ty`
      : single
        ? "Xóa vĩnh viễn công ty"
        : `Xóa vĩnh viễn ${String(activeCount)} công ty`;

  const dialogDescription =
    readyPreview && deletableCompanies.length === 0
      ? unsupportedCompanies.length > 0
        ? "Không có công ty nào xóa được trong lần chọn này."
        : "Không có công ty nào để xóa."
      : single
        ? `Xóa ${singleCompanyName}. Không thể hoàn tác.`
        : `Xóa ${String(activeCount)} công ty đã chọn. Không thể hoàn tác.`;

  return (
    <DeleteDialog
      className="company-delete-dialog"
      title={dialogTitle}
      description={dialogDescription}
      busy={busy}
      onClose={handleClose}
    >
      {companyRun === null ? (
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
            const unsupportedBlock =
              unsupportedCompanies.length > 0 ? (
                <div className="space-y-2">
                  <ErrorNote>
                    {unsupportedCompanies.length === 1
                      ? `${unsupportedCompanies[0]?.name ?? ""} không xóa được và không tính vào số liệu xóa: ${UNSUPPORTED_COMPANY_REASON}`
                      : `${String(unsupportedCompanies.length)} công ty sau không xóa được và không tính vào số liệu xóa: ${UNSUPPORTED_COMPANY_REASON}`}
                  </ErrorNote>
                  {unsupportedCompanies.length > 1 && (
                    <DeleteTargetList
                      label="Danh sách công ty chưa xóa được"
                      items={unsupportedCompanies.map((company) => ({
                        id: company.id,
                        text: company.name,
                      }))}
                    />
                  )}
                </div>
              ) : null;
            const missingBlock =
              missingIds.length > 0 ? (
                <p role="status" className="m-0 text-sm text-muted-foreground">
                  {deletableCompanies.length === 0 &&
                  unsupportedCompanies.length === 0
                    ? targets.length === 1
                      ? "Công ty đã chọn không còn tồn tại."
                      : "Các công ty đã chọn không còn tồn tại."
                    : missingIds.length === 1
                      ? "1 công ty đã chọn không còn tồn tại nên không tính vào lần xóa này."
                      : `${String(missingIds.length)} công ty đã chọn không còn tồn tại nên không tính vào lần xóa này.`}
                </p>
              ) : null;
            if (deletableCompanies.length === 0) {
              return (
                <div className="space-y-3">
                  {unsupportedBlock}
                  {missingBlock}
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
                </div>
              );
            }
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
                {!single && (
                  <DeleteTargetList
                    label="Danh sách công ty sẽ bị xóa"
                    items={deletableCompanies.map((company) => ({
                      id: company.id,
                      text: `${company.name} — ${String(company.positions)} vị trí, ${String(company.applications)} hồ sơ`,
                    }))}
                  />
                )}
                {unsupportedBlock}
                {missingBlock}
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
                      : `Xóa ${String(deletableCompanies.length)} công ty`}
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
          <div className="space-y-2">
            {twoStep && (
              <p className="m-0 text-sm font-semibold text-foreground">
                Bước 1 trên 2: xóa công ty
              </p>
            )}
            <DeleteRunView
              run={companyRun}
              running={companyRunner.running}
              stopping={companyRunner.stopping}
              noun="công ty"
              hasNextStep={twoStep && peopleRun === null && hasDeletedCompany}
              resumeDisabled={busy || intakeBusy}
              onStop={companyRunner.stop}
              onResume={() => {
                void handleResume();
              }}
            />
            {twoStep && peopleRun === null && !companyRunner.running && (
              <p className="m-0 text-sm text-muted-foreground">
                {!finished(companyRun)
                  ? "Chưa xóa ứng viên nào vì chưa xóa hết công ty."
                  : hasDeletedCompany
                    ? "Đã xử lý hết công ty, chưa xóa ứng viên nào. Bấm Tiếp tục xóa để xóa ứng viên."
                    : "Không xóa được công ty nào nên không xóa ứng viên nào."}
              </p>
            )}
          </div>
          {peopleRun !== null && (
            <div className="space-y-2">
              <p className="m-0 text-sm font-semibold text-foreground">
                Bước 2 trên 2: xóa ứng viên
              </p>
              <DeleteRunView
                run={peopleRun}
                running={peopleRunner.running}
                stopping={peopleRunner.stopping}
                noun="ứng viên"
                resumeDisabled={busy || intakeBusy}
                onStop={peopleRunner.stop}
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
