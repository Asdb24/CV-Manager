import { useEffect, useMemo, useRef, useState } from "react";
import {
  ApplicationRepository,
  ApplicationRequestError,
  applicationFailure,
  type Application,
  type ApplicationHistory,
  type ApplicationPage,
} from "@cv/api-client/application";
import {
  staffAccessMatches,
  staffAuthorityKey,
  type StaffAccess,
} from "@cv/api-client/company";
import type { MemorySessionState } from "@cv/api-client/session";
import { IconPlus, IconRefresh } from "@tabler/icons-react";
import { Button } from "@cv/ui/components/ui/button";
import type { Candidate } from "../candidates/client";
import { CONSENT_EXPIRED_NOTICE } from "../candidates/consent";
import { CandidateReadSlot } from "../candidates/lifecycle";
import { CreateApplicationDialog } from "./create-dialog";
import { StageDialog } from "./stage-dialog";
import {
  useApplicationCommand,
  type ApplicationRequest,
} from "./use-application-command";
import {
  ApplicationDetailSection,
  ApplicationsTable,
} from "./workspace-sections";

type Editor = { kind: "create" } | { kind: "move"; base: Application };

export function ApplicationsWorkspace({
  session,
  candidate,
  access,
  blocked,
  onOpenCandidate,
  onOpenPositions,
}: {
  session: MemorySessionState;
  candidate: Candidate;
  access: StaffAccess;
  blocked: boolean;
  onOpenCandidate: (id: string) => void;
  onOpenPositions: () => void;
}) {
  const authority = staffAuthorityKey(session);
  const canRead =
    !blocked &&
    staffAccessMatches(session, access) &&
    access.permissions.includes("candidate.read") &&
    candidate.consent_status === "active" &&
    candidate.archived_at === null;
  const canWrite = canRead && access.permissions.includes("candidate.write");
  const canChoosePosition =
    access.permissions.includes("company.read") &&
    access.permissions.includes("position.read");
  const repository = useMemo(
    () => new ApplicationRepository(session),
    [session, authority],
  );
  const [page, setPage] = useState<ApplicationPage | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<Application | null>(null);
  const [history, setHistory] = useState<ApplicationHistory | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [loadingList, setLoadingList] = useState(false);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [readFailure, setReadFailure] =
    useState<ApplicationRequestError | null>(null);
  const [success, setSuccess] = useState("");
  const [editor, setEditor] = useState<Editor | null>(null);
  const listReads = useRef(new CandidateReadSlot()).current;
  const detailReads = useRef(new CandidateReadSlot()).current;
  const historyReads = useRef(new CandidateReadSlot()).current;
  const listOperation = useRef<object | null>(null);
  const historyOperation = useRef<object | null>(null);
  const alive = useRef(true);
  const heading = useRef<HTMLHeadingElement>(null);
  const current = useRef({ selected });
  current.current = { selected };

  function clearProtectedViews() {
    listReads.clear();
    detailReads.clear();
    historyReads.clear();
    setPage(null);
    setDetail(null);
    setHistory(null);
    setEditor(null);
    setSuccess("");
  }

  function reportFailure(error: unknown) {
    if (!alive.current) return;
    const observed = applicationFailure(error);
    setReadFailure(observed);
    if (observed.status === 401 || observed.status === 403) {
      clearProtectedViews();
    }
  }

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      listReads.clear();
      detailReads.clear();
      historyReads.clear();
      listOperation.current = null;
      historyOperation.current = null;
      // An unresolved write may have committed. Its exact key/body stay in memory.
    };
  }, [listReads, detailReads, historyReads]);

  const cmd = useApplicationCommand({
    session,
    repository,
    candidate,
    canRead,
    canWrite,
    selection: selected,
    onDone: (operation, result) => {
      if (!alive.current) return;
      setEditor(null);
      setReadFailure(null);
      setSuccess(
        operation.kind === "create"
          ? `Đã đưa vào vị trí ${result.application.position_title}. Bấm Chấm điểm để bắt đầu.`
          : `Đã chuyển sang giai đoạn ${result.application.stage_label}.`,
      );
      if (
        operation.kind === "create" &&
        current.current.selected === operation.selectionAtStart
      )
        setSelected(result.application.id);
      // Reload the currently selected record; a late result never replaces it.
      setRefresh((value) => value + 1);
    },
    onFailed: (error) => {
      if (!alive.current) return;
      setSuccess("");
      if (error.status === 401 || error.status === 403) {
        clearProtectedViews();
      }
    },
  });

  const { command, working } = cmd;
  const activeFailure = cmd.failure ?? readFailure;

  async function loadList(after: string | null) {
    if (!canRead) return;
    const operation = {};
    listOperation.current = operation;
    setLoadingList(true);
    try {
      const result = await listReads.run(session, (signal) =>
        repository.list(candidate.id, after, signal),
      );
      if (!result || !alive.current) return;
      if (result.items.some((item) => item.candidate_id !== candidate.id))
        throw new ApplicationRequestError(502, {
          code: "APPLICATION_RESPONSE_INVALID",
          message: "Dữ liệu ứng tuyển chưa đúng phạm vi yêu cầu.",
          field: null,
        });
      setPage((previous) => ({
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
    } catch (error) {
      reportFailure(error);
    } finally {
      if (alive.current && listOperation.current === operation)
        setLoadingList(false);
    }
  }

  useEffect(() => {
    setPage(null);
    setReadFailure(null);
    if (!canRead) {
      clearProtectedViews();
      return;
    }
    void loadList(null);
    return () => {
      listReads.clear();
    };
  }, [canRead, repository, candidate.id, candidate.privacy_epoch, refresh]);

  useEffect(() => {
    setDetail(null);
    setHistory(null);
    historyReads.clear();
    if (!canRead || !selected) {
      setLoadingDetail(false);
      return;
    }
    let active = true;
    setLoadingDetail(true);
    void detailReads
      .run(session, async (signal) => {
        const [record, events] = await Promise.all([
          repository.get(selected, signal),
          repository.history(selected, null, signal),
        ]);
        if (record.candidate_id !== candidate.id)
          throw new ApplicationRequestError(502, {
            code: "APPLICATION_RESPONSE_INVALID",
            message: "Dữ liệu ứng tuyển chưa đúng phạm vi yêu cầu.",
            field: null,
          });
        return { record, events };
      })
      .then(
        (result) => {
          if (!result || !active || !alive.current) return;
          setDetail(result.record);
          setHistory(result.events);
        },
        (error: unknown) => {
          if (active) reportFailure(error);
        },
      )
      .finally(() => {
        if (active && alive.current) setLoadingDetail(false);
      });
    return () => {
      active = false;
      detailReads.clear();
      historyReads.clear();
    };
  }, [canRead, repository, candidate.id, selected, refresh]);

  function begin(request: ApplicationRequest) {
    if (!page) return;
    if (!cmd.begin(request)) return;
    setReadFailure(null);
    cmd.clearFailure();
    setSuccess("");
  }

  function retry() {
    const outcome = cmd.retry();
    if (outcome === "other-candidate" && cmd.command) {
      onOpenCandidate(cmd.command.candidateId);
      return;
    }
    if (outcome === "sent") {
      setReadFailure(null);
      setSuccess("");
    }
  }

  function select(id: string) {
    const unchangedSelection = current.current.selected === id;
    current.current.selected = id;
    detailReads.clear();
    historyReads.clear();
    setDetail(null);
    setHistory(null);
    setSelected(id);
    if (unchangedSelection) setRefresh((value) => value + 1);
    setReadFailure(null);
    cmd.clearFailure();
    setSuccess("");
  }

  function openMove(base: Application) {
    setReadFailure(null);
    cmd.clearFailure();
    setEditor({ kind: "move", base });
  }

  function reload() {
    setEditor(null);
    setReadFailure(null);
    cmd.clearFailure();
    setSuccess("");
    setRefresh((value) => value + 1);
  }

  async function moreHistory() {
    if (
      !canRead ||
      !selected ||
      !history?.next_after_revision ||
      loadingHistory
    )
      return;
    const operation = {};
    historyOperation.current = operation;
    const target = selected;
    setLoadingHistory(true);
    try {
      const result = await historyReads.run(session, (signal) =>
        repository.history(target, history.next_after_revision, signal),
      );
      if (!result || !alive.current || current.current.selected !== target)
        return;
      setHistory((previous) =>
        previous
          ? {
              ...result,
              items: [
                ...previous.items.filter(
                  (item) => !result.items.some((next) => next.id === item.id),
                ),
                ...result.items,
              ],
            }
          : result,
      );
    } catch (error) {
      reportFailure(error);
    } finally {
      if (alive.current && historyOperation.current === operation)
        setLoadingHistory(false);
    }
  }

  if (!canRead)
    return (
      <section
        data-cv-screen=""
        className="min-w-0 rounded-[var(--radius-card)] border border-border bg-card p-4 text-sm leading-[1.6] text-foreground shadow-[var(--shadow-card)] md:p-5 [&_p]:[overflow-wrap:anywhere]"
        aria-label="Ứng tuyển của ứng viên"
      >
        <h3 className="mt-0 mb-2 text-lg font-semibold leading-[1.4] text-foreground [overflow-wrap:anywhere]">
          Vị trí đang ứng tuyển
        </h3>
        <p role="status">
          {candidate.archived_at
            ? "Khôi phục ứng viên trước khi mở hồ sơ ứng tuyển."
            : candidate.consent_status === "expired"
              ? CONSENT_EXPIRED_NOTICE
              : "Chưa thể mở ứng tuyển khi quyền hoặc đồng ý chưa có hiệu lực."}
        </p>
      </section>
    );

  const sameCandidate = command?.candidateId === candidate.id;
  const canMoveFromTable = canWrite && !command && !working && !!page;

  return (
    <section
      data-cv-screen=""
      className="min-w-0 rounded-[var(--radius-card)] border border-border bg-card p-4 text-sm leading-[1.6] text-foreground shadow-[var(--shadow-card)] md:p-5 [&_:is(p,h3,h4,td,dd)]:[overflow-wrap:anywhere]"
      aria-label="Ứng tuyển của ứng viên"
      aria-busy={loadingList || loadingDetail}
    >
      <header className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3
            ref={heading}
            tabIndex={-1}
            className="mt-0 mb-1 text-lg font-semibold leading-[1.4] text-foreground"
          >
            Vị trí đang ứng tuyển
          </h3>
        </div>
        <div className="flex flex-wrap items-start justify-start gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={working || loadingList}
            onClick={reload}
          >
            <IconRefresh className="size-4" aria-hidden="true" />
            Tải lại ứng tuyển
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={
              !canWrite || !canChoosePosition || !page || !!command || working
            }
            onClick={() => {
              setReadFailure(null);
              cmd.clearFailure();
              setEditor({ kind: "create" });
            }}
          >
            <IconPlus className="size-4" aria-hidden="true" />
            Đưa vào vị trí tuyển dụng
          </Button>
        </div>
      </header>
      {success && <p role="status">{success}</p>}
      {activeFailure && !editor && (
        <p
          role="alert"
          className="m-0 rounded-[var(--radius)] border border-[color-mix(in_oklab,var(--destructive)_35%,var(--border))] bg-destructive-soft px-3 py-2.5 text-[0.8125rem] font-medium text-destructive-soft-fg"
        >
          {activeFailure.record.message}
        </p>
      )}
      {command && (
        <div
          className="my-3.5 flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius)] border border-border bg-muted px-4 py-3.5"
          role="status"
        >
          <p className="m-0">
            {working || command.active
              ? "Đang chờ kết quả lưu."
              : sameCandidate
                ? "Chưa biết đã lưu được chưa. Bấm Kiểm tra lại để xác nhận lần gửi trước."
                : "Chưa biết lần lưu của một ứng viên khác đã xong chưa. Bấm “Mở ứng viên của thao tác” để kiểm tra."}
          </p>
          <Button
            type="button"
            variant="outline"
            disabled={working || command.active || !canWrite}
            onClick={retry}
          >
            {sameCandidate ? "Kiểm tra lại" : "Mở ứng viên của thao tác"}
          </Button>
        </div>
      )}
      {loadingList && <p role="status">Đang tải hồ sơ ứng tuyển…</p>}
      {page && !page.items.length && (
        <p role="status">
          Ứng viên chưa được đưa vào vị trí nào nên chưa chấm điểm được.
        </p>
      )}
      {!!page?.items.length && (
        <ApplicationsTable
          items={page.items}
          selected={selected}
          onSelect={select}
          onMove={openMove}
          canWrite={canMoveFromTable}
          role={access.identity.role}
        />
      )}
      {page?.next_after && (
        <Button
          type="button"
          variant="outline"
          disabled={loadingList}
          onClick={() => {
            void loadList(page.next_after);
          }}
        >
          Xem thêm hồ sơ ứng tuyển
        </Button>
      )}
      {loadingDetail && <p role="status">Đang đọc chi tiết ứng tuyển…</p>}
      {detail && (
        <ApplicationDetailSection
          detail={detail}
          history={history}
          role={access.identity.role}
          canWrite={canWrite}
          hasCommand={!!command}
          working={working}
          hasPage={!!page}
          loadingHistory={loadingHistory}
          onMove={openMove}
          onMoreHistory={() => {
            void moreHistory();
          }}
        />
      )}
      {editor?.kind === "create" && (
        <CreateApplicationDialog
          session={session}
          repository={repository}
          pending={working}
          locked={!!command}
          error={activeFailure}
          onClose={() => {
            if (!working) setEditor(null);
          }}
          onRetry={retry}
          onRestoreFocus={() => {
            heading.current?.focus();
          }}
          onOpenPositions={onOpenPositions}
          onSubmit={(positionId) => {
            begin({ kind: "create", positionId });
          }}
        />
      )}
      {editor?.kind === "move" && page && (
        <StageDialog
          record={editor.base}
          constraints={page.constraints}
          role={access.identity.role}
          writable={canWrite}
          pending={working}
          locked={!!command}
          error={activeFailure}
          notice={null}
          onClose={() => {
            if (!working) setEditor(null);
          }}
          onReload={reload}
          onRetry={retry}
          onRestoreFocus={() => {
            heading.current?.focus();
          }}
          onSubmit={(body) => {
            begin({ kind: "move", base: editor.base, body });
          }}
        />
      )}
    </section>
  );
}
