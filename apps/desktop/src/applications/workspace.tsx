import { useEffect, useMemo, useRef, useState } from "react";
import {
  ApplicationRepository,
  ApplicationRequestError,
  applicationFailure,
  type Application,
  type ApplicationHistory,
  type ApplicationMove,
  type ApplicationPage,
} from "@cv/api-client/application";
import {
  staffAccessMatches,
  staffAuthorityKey,
  type StaffAccess,
} from "@cv/api-client/company";
import type { MemorySessionState } from "@cv/api-client/session";
import { Button } from "@cv/ui/reference/components/ui/button";
import type { Candidate } from "../candidates/client";
import { CandidateReadSlot } from "../candidates/lifecycle";
import { formatTimestamp } from "../format";
import {
  applicationCommands,
  currentApplicationCommand,
  stageChoices,
  stageLabels,
  type ApplicationCommand,
} from "./commands";
import { CreateApplicationDialog } from "./create-dialog";
import { StageDialog } from "./stage-dialog";
import { AssessmentPanel } from "./review/assessment-panel";
import "./style.css";

type Editor = { kind: "create" } | { kind: "move"; base: Application };

export function ApplicationsWorkspace({
  session,
  candidate,
  access,
  blocked,
  onOpenCandidate,
}: {
  session: MemorySessionState;
  candidate: Candidate;
  access: StaffAccess;
  blocked: boolean;
  onOpenCandidate: (id: string) => void;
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
  const [failure, setFailure] = useState<ApplicationRequestError | null>(null);
  const [success, setSuccess] = useState("");
  const [editor, setEditor] = useState<Editor | null>(null);
  const [command, setCommand] = useState<ApplicationCommand | null>(() =>
    currentApplicationCommand(session, candidate),
  );
  const [working, setWorking] = useState(false);
  const listReads = useRef(new CandidateReadSlot()).current;
  const detailReads = useRef(new CandidateReadSlot()).current;
  const historyReads = useRef(new CandidateReadSlot()).current;
  const listOperation = useRef<object | null>(null);
  const historyOperation = useRef<object | null>(null);
  const watched = useRef<ApplicationCommand | null>(null);
  const alive = useRef(true);
  const heading = useRef<HTMLHeadingElement>(null);
  const current = useRef({
    authority,
    canRead,
    canWrite,
    selected,
    candidate,
  });
  current.current = { authority, canRead, canWrite, selected, candidate };

  function currentView() {
    return current.current;
  }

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
    setFailure(observed);
    if (observed.status === 401 || observed.status === 403)
      clearProtectedViews();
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
    setFailure(null);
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

  async function observe(operation: ApplicationCommand) {
    const started = currentView();
    if (
      watched.current === operation ||
      !session.isCurrent(operation.ticket) ||
      !started.canWrite ||
      operation.authority !== started.authority ||
      operation.candidateId !== started.candidate.id ||
      operation.scopeId !== started.candidate.scope_id ||
      operation.privacyEpoch !== started.candidate.privacy_epoch
    )
      return;
    watched.current = operation;
    setWorking(true);
    setFailure(null);
    setSuccess("");
    if (operation.completion === null) {
      operation.active = true;
      const signal = new AbortController().signal;
      const request =
        operation.kind === "create"
          ? repository.create(operation.body, operation.key, signal)
          : repository.move(
              operation.id,
              operation.body,
              operation.key,
              signal,
            );
      operation.completion = request
        .then(
          (value) => ({ ok: true as const, value }),
          (error: unknown) => ({ ok: false as const, error }),
        )
        .finally(() => {
          operation.active = false;
        });
    }
    const result = await operation.completion;
    const finished = currentView();
    if (watched.current === operation) watched.current = null;
    if (
      !alive.current ||
      applicationCommands.current(session) !== operation ||
      !session.isCurrent(operation.ticket) ||
      !finished.canRead ||
      !finished.canWrite ||
      finished.authority !== operation.authority ||
      finished.candidate.id !== operation.candidateId ||
      finished.candidate.scope_id !== operation.scopeId ||
      finished.candidate.privacy_epoch !== operation.privacyEpoch
    )
      return;
    setWorking(false);
    if (result.ok) {
      applicationCommands.complete(session, operation.candidateId, operation);
      setCommand(null);
      setEditor(null);
      setFailure(null);
      setSuccess("Đã xác nhận thao tác ứng tuyển.");
      if (
        operation.kind === "create" &&
        current.current.selected === operation.selectionAtStart
      )
        setSelected(result.value.application.id);
      // Reload the currently selected record; a late result never replaces it.
      setRefresh((value) => value + 1);
      return;
    }
    const error = applicationFailure(result.error);
    if (
      error.status === 0 ||
      error.status >= 500 ||
      error.status === 408 ||
      error.status === 429
    ) {
      operation.completion = null;
      setCommand(operation);
      setFailure(error);
    } else {
      applicationCommands.complete(session, operation.candidateId, operation);
      setCommand(null);
      reportFailure(error);
    }
  }

  useEffect(() => {
    const previous = currentApplicationCommand(session, candidate);
    setCommand(previous);
    if (!canRead) {
      setWorking(false);
      return;
    }
    if (
      previous?.candidateId === candidate.id &&
      previous.completion &&
      canWrite
    )
      void observe(previous);
  }, [
    session,
    authority,
    canRead,
    canWrite,
    candidate.id,
    candidate.scope_id,
    candidate.privacy_epoch,
    candidate.consent_status,
  ]);

  function begin(
    request:
      | { kind: "create"; positionId: string }
      | { kind: "move"; base: Application; body: ApplicationMove },
  ) {
    if (
      !canWrite ||
      !authority ||
      !page ||
      currentApplicationCommand(session, candidate)
    )
      return;
    const common = {
      key: crypto.randomUUID(),
      authority,
      ticket: session.ticket(),
      candidateId: candidate.id,
      scopeId: candidate.scope_id,
      privacyEpoch: candidate.privacy_epoch,
      selectionAtStart: selected,
      active: false,
      completion: null,
    };
    const operation: ApplicationCommand =
      request.kind === "create"
        ? {
            ...common,
            kind: "create",
            body: {
              candidate_id: candidate.id,
              position_id: request.positionId,
            },
          }
        : {
            ...common,
            kind: "move",
            id: request.base.id,
            base: request.base,
            body: request.body,
          };
    if (!applicationCommands.begin(session, candidate.id, operation)) return;
    setCommand(operation);
    void observe(operation);
  }

  function retry() {
    const previous = currentApplicationCommand(session, candidate);
    if (!previous) return;
    setCommand(previous);
    if (previous.candidateId !== candidate.id) {
      onOpenCandidate(previous.candidateId);
      return;
    }
    void observe(previous);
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
    setFailure(null);
    setSuccess("");
  }

  function reload() {
    setEditor(null);
    setFailure(null);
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
        className="application-workspace paper-panel"
        aria-label="Ứng tuyển của ứng viên"
      >
        <h3>Ứng tuyển</h3>
        <p role="status">
          {candidate.archived_at
            ? "Khôi phục ứng viên trước khi mở hồ sơ ứng tuyển."
            : "Chưa thể mở ứng tuyển khi quyền hoặc đồng ý chưa có hiệu lực."}
        </p>
      </section>
    );

  return (
    <section
      className="application-workspace paper-panel"
      aria-label="Ứng tuyển của ứng viên"
      aria-busy={loadingList || loadingDetail}
    >
      <header className="application-heading">
        <div>
          <h3 ref={heading} tabIndex={-1}>
            Ứng tuyển
          </h3>
          <p>Mỗi vị trí có giai đoạn và lịch sử riêng.</p>
        </div>
        <div className="application-actions">
          <Button
            type="button"
            variant="outline"
            disabled={working || loadingList}
            onClick={reload}
          >
            Tải lại ứng tuyển
          </Button>
          <Button
            type="button"
            disabled={
              !canWrite || !canChoosePosition || !page || !!command || working
            }
            onClick={() => {
              setFailure(null);
              setEditor({ kind: "create" });
            }}
          >
            Tạo hồ sơ ứng tuyển
          </Button>
        </div>
      </header>
      {success && <p role="status">{success}</p>}
      {failure && !editor && (
        <p role="alert" className="application-feedback">
          {failure.record.message}
        </p>
      )}
      {command && (
        <div className="application-pending" role="status">
          <p>
            {working || command.active
              ? "Đang chờ kết quả thao tác ứng tuyển."
              : "Còn thao tác ứng tuyển chưa xác nhận kết quả. Thử lại sẽ xác nhận lần gửi trước."}
          </p>
          <Button
            type="button"
            variant="outline"
            disabled={working || command.active || !canWrite}
            onClick={retry}
          >
            {command.candidateId === candidate.id
              ? "Thử lại thao tác"
              : "Mở ứng viên của thao tác"}
          </Button>
        </div>
      )}
      {loadingList && <p role="status">Đang tải hồ sơ ứng tuyển…</p>}
      {page && !page.items.length && (
        <p role="status">Chưa có hồ sơ ứng tuyển cho ứng viên này.</p>
      )}
      {!!page?.items.length && (
        <div
          className="application-table-wrap"
          role="region"
          aria-label="Danh sách ứng tuyển, có thể cuộn ngang"
          tabIndex={0}
        >
          <table className="application-table">
            <caption>Ứng tuyển trong phạm vi quyền hiện tại</caption>
            <thead>
              <tr>
                <th scope="col">Vị trí và công ty</th>
                <th scope="col">Giai đoạn</th>
                <th scope="col">Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {page.items.map((item) => (
                <tr key={item.id} aria-selected={item.id === selected}>
                  <td>
                    <strong>{item.position_title}</strong>
                    <span>{item.company_name}</span>
                  </td>
                  <td>{item.stage_label}</td>
                  <td>
                    <div className="application-row-actions">
                      <Button
                        type="button"
                        variant="outline"
                        aria-label={"Xem ứng tuyển " + item.position_title}
                        aria-pressed={item.id === selected}
                        onClick={() => {
                          select(item.id);
                        }}
                      >
                        {item.id === selected ? "Đang xem" : "Xem chi tiết"}
                      </Button>
                      <Button variant="link" asChild>
                        <a
                          href={`#review/${encodeURIComponent(item.id)}`}
                          aria-label={
                            "Mở màn hình đánh giá " + item.position_title
                          }
                        >
                          Mở màn hình đánh giá
                        </a>
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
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
        <section className="application-detail" aria-label="Chi tiết ứng tuyển">
          <header className="application-heading">
            <div>
              <h4>{detail.position_title}</h4>
              <p>{detail.company_name}</p>
            </div>
            <Button
              type="button"
              disabled={
                !canWrite ||
                !!command ||
                working ||
                !page ||
                !stageChoices(detail.stage, access.identity.role).length
              }
              onClick={() => {
                setFailure(null);
                setEditor({ kind: "move", base: detail });
              }}
            >
              Chuyển giai đoạn
            </Button>
          </header>
          <dl className="application-facts">
            <div>
              <dt>Giai đoạn hiện tại</dt>
              <dd>{detail.stage_label}</dd>
            </div>
            <div>
              <dt>Phiên bản ứng tuyển</dt>
              <dd>{detail.revision}</dd>
            </div>
            <div>
              <dt>Mô tả công việc đã ghim</dt>
              <dd>
                {detail.jd_version === null
                  ? "Chưa có bản ghim trong lịch sử"
                  : "Phiên bản " + String(detail.jd_version)}
              </dd>
            </div>
            <div>
              <dt>Bộ tiêu chí đã ghim</dt>
              <dd>
                {detail.rubric_version === null
                  ? "Chưa có bản ghim trong lịch sử"
                  : "Phiên bản " + String(detail.rubric_version)}
              </dd>
            </div>
          </dl>
          {!stageChoices(detail.stage, access.identity.role).length && (
            <p className="application-help">
              Chỉ quản trị viên có quyền mở lại hồ sơ đã tuyển hoặc không tiếp
              tục, kèm lý do.
            </p>
          )}
          <p className="application-help">
            Nhân viên quyết định giai đoạn. Kết quả đánh giá không tự chuyển
            giai đoạn tuyển dụng.
          </p>
          <AssessmentPanel
            key={detail.id}
            session={session}
            applicationId={detail.id}
            canWrite={canWrite}
          />
          <h4>Lịch sử giai đoạn</h4>
          {history && (
            <ol className="application-history">
              {history.items.map((event) => (
                <li key={event.id}>
                  <strong>
                    {event.from_stage
                      ? stageLabels[event.from_stage] + " → "
                      : "Tạo hồ sơ · "}
                    {stageLabels[event.to_stage]}
                  </strong>
                  <p>
                    {event.actor_login_name} · Phiên bản {event.revision} ·{" "}
                    <time dateTime={event.created_at}>
                      {formatTimestamp(event.created_at)}
                    </time>
                  </p>
                  {event.reason && (
                    <p className="application-reason">{event.reason}</p>
                  )}
                </li>
              ))}
            </ol>
          )}
          {history && !history.items.length && (
            <p>Chưa có sự kiện giai đoạn trong phần lịch sử được trả về.</p>
          )}
          {history?.next_after_revision && (
            <Button
              type="button"
              variant="outline"
              disabled={loadingHistory}
              onClick={() => {
                void moreHistory();
              }}
            >
              {loadingHistory
                ? "Đang tải lịch sử…"
                : "Xem thêm lịch sử giai đoạn"}
            </Button>
          )}
        </section>
      )}
      {editor?.kind === "create" && (
        <CreateApplicationDialog
          session={session}
          repository={repository}
          pending={working}
          locked={!!command}
          error={failure}
          onClose={() => {
            if (!working) setEditor(null);
          }}
          onRetry={retry}
          onRestoreFocus={() => {
            heading.current?.focus();
          }}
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
          pending={working}
          locked={!!command}
          error={failure}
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
