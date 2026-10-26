import { useCallback, useEffect, useRef, useState } from "react";
import {
  Button,
  Checkbox,
  Field,
  Input,
  Select,
  StateNotice,
  Textarea,
} from "@cv/ui";
import type { MemorySessionState } from "@cv/api-client/session";
import type { DesktopAccess } from "../companies/access";
import {
  candidateFailure,
  type Candidate,
  type CandidateClient,
  type CandidateFailure,
  type CandidateMetadata,
  type CandidatePage,
  type CandidateHistory,
  type CandidateDuplicates,
} from "./client";
import { CandidateReadSlot } from "./lifecycle";
import { candidateCommands, type CandidateCommand } from "./commands";
import { CandidateDialog } from "./dialog";
import {
  CandidateForm,
  candidateBody,
  candidateDraft,
  type CandidateDraft,
} from "./form";
import { CandidateDetail, actionLabels, consentLabels } from "./detail";
import "./style.css";

type Editor = { kind: CandidateCommand["kind"]; base: Candidate | null };

export function CandidateWorkspace({
  session,
  client,
  access,
  selectedId,
  onSelect,
  blocked,
}: {
  session: MemorySessionState;
  client: CandidateClient;
  access: DesktopAccess;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  blocked: boolean;
}) {
  const [purpose, setPurpose] = useState(
    () => candidateCommands.purpose(session) ?? "",
  );
  const [purposes, setPurposes] = useState<CandidateMetadata["purposes"]>([]);
  const [purposeAfter, setPurposeAfter] = useState<string | null>(null);
  const [metadata, setMetadata] = useState<CandidateMetadata | null>(null);
  const [page, setPage] = useState<CandidatePage | null>(null);
  const [detail, setDetail] = useState<Candidate | null>(null);
  const [history, setHistory] = useState<CandidateHistory | null>(null);
  const [duplicates, setDuplicates] = useState<CandidateDuplicates | null>(
    null,
  );
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState({
    text: "",
    archived: false,
    after: null as string | null,
  });
  const [loading, setLoading] = useState(false);
  const [failure, setFailure] = useState<CandidateFailure | null>(null);
  const [success, setSuccess] = useState("");
  const [editor, setEditor] = useState<Editor | null>(null);
  const [draft, setDraft] = useState<CandidateDraft>(() =>
    candidateDraft(null),
  );
  const [reason, setReason] = useState("");
  const [formFailure, setFormFailure] = useState<CandidateFailure | null>(null);
  const [conflict, setConflict] = useState(false);
  const [command, setCommand] = useState<CandidateCommand | null>(() =>
    purpose ? candidateCommands.current(session, purpose) : null,
  );
  const [pending, setPending] = useState(false);
  const [policiesPending, setPoliciesPending] = useState(false);
  const reads = useRef(new CandidateReadSlot()).current;
  const metadataReads = useRef(new CandidateReadSlot()).current;
  const historyReads = useRef(new CandidateReadSlot()).current;
  const authorityReads = useRef(new CandidateReadSlot()).current;
  const policyReads = useRef(new CandidateReadSlot()).current;
  const foregroundRead = useRef<object | null>(null);
  const alive = useRef(true);
  const view = useRef(0);
  const current = useRef({ purpose, selectedId, blocked });
  current.current = { purpose, selectedId, blocked };
  const watched = useRef<CandidateCommand | null>(null);
  const successTarget = useRef<string | null>(null);

  const clearVisible = useCallback(() => {
    reads.clear();
    historyReads.clear();
    authorityReads.clear();
    policyReads.clear();
    setPage(null);
    setDetail(null);
    setHistory(null);
    setDuplicates(null);
  }, [reads, historyReads, authorityReads, policyReads]);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      view.current += 1;
      reads.clear();
      metadataReads.clear();
      historyReads.clear();
      authorityReads.clear();
      policyReads.clear();
      // A write can already be committed. Keep its exact key/body in session memory.
    };
  }, [reads, metadataReads, historyReads, authorityReads, policyReads]);

  const load = useCallback(async () => {
    clearVisible();
    if (!purpose || blocked) return;
    const operation = {};
    foregroundRead.current = operation;
    setLoading(true);
    setFailure(null);
    try {
      const result = await reads.run(session, async (signal) => {
        const [meta, list, person] = await Promise.all([
          client.metadata(purpose, null, signal),
          client.list(purpose, query.text, query.archived, query.after, signal),
          selectedId
            ? client.get(purpose, selectedId, signal)
            : Promise.resolve(null),
        ]);
        const [events, matches] =
          person?.consent_status === "active"
            ? await Promise.all([
                client.history(purpose, person.id, null, signal),
                client.duplicates(purpose, person.id, signal),
              ])
            : [null, null];
        return { meta, list, person, events, matches };
      });
      if (!result || !alive.current) return;
      setMetadata(result.meta);
      setPage(result.list);
      setDetail(result.person);
      setHistory(result.events);
      setDuplicates(result.matches);
      setLoading(false);
    } catch (error) {
      if (!alive.current) return;
      setFailure(candidateFailure(error).record);
      setLoading(false);
    } finally {
      if (foregroundRead.current === operation) foregroundRead.current = null;
    }
  }, [
    clearVisible,
    purpose,
    blocked,
    reads,
    session,
    client,
    query,
    selectedId,
  ]);

  const loadPurposes = useCallback(
    async (after: string | null = null) => {
      if (blocked) return;
      try {
        const result = await metadataReads.run(session, (signal) =>
          client.metadata(null, after, signal),
        );
        if (!result || !alive.current) return;
        setPurposes((old) =>
          after
            ? [
                ...old.filter(
                  (item) =>
                    !result.purposes.some((next) => next.id === item.id),
                ),
                ...result.purposes,
              ]
            : result.purposes,
        );
        setPurposeAfter(result.next_after);
        if (!purpose) setMetadata(result);
      } catch (error) {
        if (alive.current) setFailure(candidateFailure(error).record);
      }
    },
    [blocked, metadataReads, session, client, purpose],
  );

  useEffect(() => {
    void loadPurposes();
  }, [loadPurposes]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    view.current += 1;
    setEditor(null);
    setDraft(candidateDraft(null));
    setReason("");
    setFormFailure(null);
    if (selectedId !== successTarget.current) setSuccess("");
    setConflict(false);
    setPending(false);
    watched.current = null;
    const remembered = purpose
      ? candidateCommands.activate(session, purpose)
      : null;
    setCommand(remembered);
  }, [purpose, selectedId, session]);

  useEffect(() => {
    if (!purpose || blocked) {
      clearVisible();
      if (blocked) {
        setEditor(null);
        setDraft(candidateDraft(null));
        watched.current = null;
        setPending(false);
      }
      return;
    }
    let cancelled = false;
    const isCancelled = () => cancelled;
    let refreshing = false;
    const refresh = async () => {
      // Foreground loads clear private views and own their read lane. A later
      // foreground load cancels this lane before either result can publish.
      if (cancelled || refreshing || foregroundRead.current) return;
      refreshing = true;
      try {
        const result = await authorityReads.run(session, async (signal) => {
          const [list, record] = await Promise.all([
            client.list(
              purpose,
              query.text,
              query.archived,
              query.after,
              signal,
            ),
            selectedId
              ? client.get(purpose, selectedId, signal)
              : Promise.resolve(null),
          ]);
          return { list, record };
        });
        if (!result || isCancelled() || !alive.current) return;
        setPage(result.list);
        setDetail(result.record);
        if (result.record) {
          if (result.record.consent_status !== "active") {
            reads.clear();
            historyReads.clear();
            setHistory(null);
            setDuplicates(null);
            setEditor(null);
            setDraft(candidateDraft(null));
          }
        }
      } catch (error) {
        if (isCancelled() || !alive.current) return;
        clearVisible();
        setEditor(null);
        setDraft(candidateDraft(null));
        setFailure(candidateFailure(error).record);
      } finally {
        refreshing = false;
      }
    };
    const timer = setInterval(() => {
      void refresh();
    }, access.configuration.company_ui.session_recheck_ms);
    const focused = () => {
      void refresh();
    };
    window.addEventListener("focus", focused);
    return () => {
      cancelled = true;
      clearInterval(timer);
      window.removeEventListener("focus", focused);
      authorityReads.clear();
    };
  }, [
    purpose,
    blocked,
    selectedId,
    query,
    client,
    session,
    access,
    authorityReads,
    reads,
    historyReads,
    clearVisible,
  ]);

  async function execute(operation: CandidateCommand) {
    switch (operation.kind) {
      case "create":
        return client.create(
          operation.body,
          operation.key,
          new AbortController().signal,
        );
      case "edit":
        return client.edit(
          operation.id,
          operation.body,
          operation.key,
          new AbortController().signal,
        );
      case "archive":
        return client.archive(
          operation.id,
          operation.body,
          operation.key,
          new AbortController().signal,
        );
      case "restore":
        return client.restore(
          operation.id,
          operation.body,
          operation.key,
          new AbortController().signal,
        );
      case "withdraw":
        return client.withdraw(
          operation.id,
          operation.body,
          operation.key,
          new AbortController().signal,
        );
    }
  }

  async function observe(operation: CandidateCommand) {
    if (
      watched.current === operation ||
      !session.isCurrent(operation.ticket) ||
      blocked
    )
      return;
    watched.current = operation;
    const expectedView = view.current;
    const expectedPurpose = purpose;
    setPending(true);
    setFormFailure(null);
    if (!operation.active && operation.completion === null) {
      operation.active = true;
      operation.completion = execute(operation)
        .then(
          (value) => ({ ok: true as const, value }),
          (error: unknown) => ({ ok: false as const, error }),
        )
        .finally(() => {
          operation.active = false;
        });
    }
    const result = await operation.completion;
    if (!result) return;
    const owns =
      candidateCommands.current(session, expectedPurpose) === operation;
    if (
      !alive.current ||
      view.current !== expectedView ||
      current.current.purpose !== expectedPurpose ||
      current.current.blocked ||
      !session.isCurrent(operation.ticket) ||
      !owns
    )
      return;
    if (watched.current === operation) watched.current = null;
    setPending(false);
    if (result.ok) {
      candidateCommands.complete(session, expectedPurpose, operation);
      setCommand(null);
      setEditor(null);
      setDraft(candidateDraft(null));
      setReason("");
      setFormFailure(null);
      setConflict(false);
      // A correction arriving after selection/navigation cannot revive the old person.
      if (current.current.selectedId !== operation.id) {
        void load();
        return;
      }
      successTarget.current = result.value.candidate.id;
      setSuccess(
        operation.kind === "create"
          ? "Đã tạo ứng viên."
          : operation.kind === "edit"
            ? "Đã lưu hiệu chỉnh ứng viên."
            : `Đã ghi nhận: ${actionLabels[operation.kind].toLocaleLowerCase("vi")}.`,
      );
      if (operation.kind === "create") onSelect(result.value.candidate.id);
      else void load();
      return;
    }
    const error = candidateFailure(result.error);
    setFormFailure(error.record);
    if (
      error.status === 0 ||
      error.status >= 500 ||
      error.status === 408 ||
      error.status === 429 ||
      error.record.action === "retry_same_command"
    ) {
      operation.completion = null;
      setCommand(operation);
    } else {
      candidateCommands.complete(session, expectedPurpose, operation);
      setCommand(null);
      if (error.record.action === "reload_current_revision") setConflict(true);
      else if (error.status === 401 || error.status === 403) {
        clearVisible();
        setEditor(null);
        setDraft(candidateDraft(null));
      }
    }
  }

  function choosePurpose(next: string) {
    view.current += 1;
    current.current = { purpose: next, selectedId: null, blocked };
    candidateCommands.activate(session, next);
    clearVisible();
    setMetadata(null);
    setSearch("");
    setQuery({ text: "", archived: false, after: null });
    setEditor(null);
    setDraft(candidateDraft(null));
    setCommand(null);
    setPurpose(next);
    onSelect(null);
  }
  function select(id: string | null) {
    view.current += 1;
    current.current.selectedId = id;
    clearVisible();
    setEditor(null);
    setDraft(candidateDraft(null));
    setSuccess("");
    onSelect(id);
  }
  function open(kind: CandidateCommand["kind"]) {
    if (!metadata || blocked || !purpose) return;
    const previous = candidateCommands.current(session, purpose);
    if (previous) {
      setCommand(previous);
      return;
    }
    const base = kind === "create" ? null : detail;
    if (kind !== "create" && !base) return;
    setEditor({ kind, base });
    setDraft(candidateDraft(base));
    setReason("");
    setFormFailure(null);
    setConflict(false);
  }
  function submit() {
    if (
      !editor ||
      !purpose ||
      blocked ||
      !metadata ||
      pending ||
      conflict ||
      candidateCommands.current(session, purpose)
    )
      return;
    const common = {
      ticket: session.ticket(),
      key: crypto.randomUUID(),
      draft: structuredClone(draft),
      active: false,
      completion: null,
    };
    let operation: CandidateCommand;
    if (editor.kind === "create" || editor.kind === "edit") {
      const body = candidateBody(draft, purpose);
      if (!body) {
        setFormFailure({
          code: "CANDIDATE_CONFIRMATION_REQUIRED",
          message:
            "Chọn loại nguồn và xác nhận đồng ý, dữ liệu tổng hợp trước khi lưu.",
          field: null,
          action: null,
          errors: [],
        });
        return;
      }
      if (editor.kind === "edit") {
        if (!editor.base) return;
        operation = {
          ...common,
          kind: "edit",
          id: editor.base.id,
          body: {
            ...body,
            expected_revision: editor.base.revision,
            correction_reason: draft.correction_reason,
          },
        };
      } else operation = { ...common, kind: "create", id: null, body };
    } else {
      if (!editor.base) return;
      operation = {
        ...common,
        kind: editor.kind,
        id: editor.base.id,
        body: {
          purpose_id: purpose,
          expected_revision: editor.base.revision,
          reason,
        },
      };
    }
    if (!candidateCommands.begin(session, purpose, operation)) return;
    setCommand(operation);
    void observe(operation);
  }

  function resume() {
    const operation = candidateCommands.current(session, purpose);
    if (!operation) return;
    setCommand(operation);
    void observe(operation);
  }

  async function moreHistory() {
    if (!detail || !purpose || !history?.next_after_revision || blocked) return;
    try {
      const result = await historyReads.run(session, (signal) =>
        client.history(purpose, detail.id, history.next_after_revision, signal),
      );
      if (result && alive.current)
        setHistory({ ...result, items: [...history.items, ...result.items] });
    } catch (error) {
      if (alive.current) setFailure(candidateFailure(error).record);
    }
  }

  async function morePolicies() {
    if (!purpose || !metadata?.next_after || blocked || policiesPending) return;
    setPoliciesPending(true);
    try {
      const result = await policyReads.run(session, (signal) =>
        client.metadata(purpose, metadata.next_after, signal),
      );
      if (!result || !alive.current) return;
      setMetadata((previous) =>
        previous
          ? {
              ...result,
              policies: [
                ...previous.policies.filter(
                  (item) =>
                    !result.policies.some((next) => next.id === item.id),
                ),
                ...result.policies,
              ],
            }
          : result,
      );
    } catch (error) {
      if (alive.current) setFormFailure(candidateFailure(error).record);
    } finally {
      if (alive.current && current.current.purpose === purpose)
        setPoliciesPending(false);
    }
  }

  const busy = pending || !!command || blocked;
  return (
    <section className="candidate-workspace" aria-label="Không gian ứng viên">
      <div className="candidate-heading">
        <div>
          <h1>Ứng viên</h1>
          <p>
            Quản lý hồ sơ cá nhân, nguồn và đồng ý theo mục đích tuyển dụng.
          </p>
        </div>
        <Button
          appearance="primary"
          disabled={!purpose || !metadata || busy}
          onClick={() => {
            open("create");
          }}
        >
          Thêm ứng viên
        </Button>
      </div>
      <div className="candidate-scope">
        <Field className="cv-field" label="Mục đích được cấp">
          <Select
            aria-label="Mục đích được cấp"
            value={purpose}
            disabled={blocked}
            onChange={(_, data) => {
              choosePurpose(data.value);
            }}
          >
            <option value="">Chọn mục đích tuyển dụng</option>
            {purpose && !purposes.some((item) => item.id === purpose) && (
              <option value={purpose}>Mục đích đang chọn</option>
            )}
            {purposes.map((item) => (
              <option key={item.id} value={item.id}>
                {item.version} · {item.expires_at}
              </option>
            ))}
          </Select>
        </Field>
        {purposeAfter && (
          <Button
            onClick={() => {
              void loadPurposes(purposeAfter);
            }}
            disabled={blocked}
          >
            Mục đích tiếp
          </Button>
        )}
      </div>
      {blocked && (
        <StateNotice kind="denied" title="Chưa xác nhận được quyền hiện tại">
          Kiểm tra kết nối và phiên đăng nhập để tiếp tục.
        </StateNotice>
      )}
      {failure && (
        <StateNotice kind="error" title={failure.message}>
          <Button
            onClick={() => {
              void loadPurposes();
              void load();
            }}
          >
            Tải lại
          </Button>
        </StateNotice>
      )}
      {success && <StateNotice kind="success" title={success} />}
      {command && (
        <StateNotice
          kind="conflict"
          title={
            pending
              ? "Đang chờ kết quả lưu"
              : "Còn thao tác chưa xác nhận kết quả"
          }
        >
          <p>
            Dịch vụ có thể đã lưu. Khóa và nội dung cũ được giữ trong bộ nhớ của
            đúng phiên và mục đích. Thử lại để xác nhận, tránh tạo hồ sơ trùng.
          </p>
          <Button disabled={pending || blocked} onClick={resume}>
            {command.active ? "Chờ kết quả thao tác" : "Thử lại thao tác"}
          </Button>
        </StateNotice>
      )}
      {formFailure && !editor && (
        <StateNotice
          kind={conflict ? "conflict" : "error"}
          title={formFailure.message}
        />
      )}
      {!purpose && !blocked && (
        <StateNotice kind="info" title="Chọn mục đích trước khi xem hồ sơ">
          Chỉ các mục đích được cấp và chính sách còn hiệu lực mới cho phép sử
          dụng dữ liệu.
        </StateNotice>
      )}
      {purpose && !blocked && (
        <>
          <form
            className="candidate-search"
            onSubmit={(event) => {
              event.preventDefault();
              setQuery({ ...query, text: search, after: null });
            }}
          >
            <Field label="Tìm theo tên hoặc liên hệ">
              <Input
                aria-label="Tìm theo tên hoặc liên hệ"
                autoComplete="off"
                value={search}
                maxLength={metadata?.constraints.search_characters}
                onChange={(_, data) => {
                  setSearch(data.value);
                }}
              />
            </Field>
            <Checkbox
              label="Gồm hồ sơ đã gỡ"
              checked={query.archived}
              onChange={(_, data) => {
                setQuery({
                  ...query,
                  archived: data.checked === true,
                  after: null,
                });
              }}
            />
            <Button type="submit">Tìm</Button>
          </form>
          {loading && (
            <div
              className="candidate-skeleton"
              role="status"
              aria-label="Đang tải hồ sơ ứng viên"
            >
              <span />
              <span />
              <span />
            </div>
          )}
          {page && (
            <>
              <div
                className="candidate-table-wrap"
                role="region"
                aria-label="Danh sách ứng viên, có thể cuộn ngang"
                tabIndex={0}
              >
                <table className="candidate-table">
                  <caption className="cv-table-caption">
                    Ứng viên trong mục đích đang chọn
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">Ứng viên</th>
                      <th scope="col">Liên hệ</th>
                      <th scope="col">Đồng ý</th>
                      <th scope="col">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody>
                    {page.items.map((item) => (
                      <tr key={item.id}>
                        <td>
                          <strong>
                            {item.display_name ?? "Hồ sơ hạn chế truy cập"}
                          </strong>
                          <span>
                            {item.archived_at
                              ? "Đã gỡ khỏi danh sách"
                              : "Trong danh sách"}
                          </span>
                        </td>
                        <td>
                          {item.email ?? "Không hiển thị"}
                          <span>{item.phone ?? "Không hiển thị"}</span>
                        </td>
                        <td>{consentLabels[item.consent_status]}</td>
                        <td>
                          <Button
                            aria-label={`Xem ${item.display_name ?? "hồ sơ hạn chế truy cập"}`}
                            onClick={() => {
                              select(item.id);
                            }}
                          >
                            Xem
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {!page.items.length && (
                <StateNotice
                  kind="empty"
                  title="Không có hồ sơ trong kết quả hiện tại"
                >
                  Đổi từ khóa hoặc thêm hồ sơ tổng hợp với nguồn và đồng ý hợp
                  lệ.
                </StateNotice>
              )}
              <div className="candidate-pagination">
                <span>Hiển thị {page.items.length} hồ sơ trong trang này</span>
                <Button
                  disabled={query.after === null || loading}
                  onClick={() => {
                    setQuery({ ...query, after: null });
                  }}
                >
                  Về trang đầu
                </Button>
                <Button
                  disabled={!page.next_after || loading}
                  onClick={() => {
                    setQuery({ ...query, after: page.next_after });
                  }}
                >
                  Trang tiếp
                </Button>
              </div>
            </>
          )}
          {detail && (
            <CandidateDetail
              record={detail}
              history={history}
              duplicates={duplicates}
              disabled={busy}
              onEdit={() => {
                open("edit");
              }}
              onAction={open}
              onSelect={select}
              onHistoryMore={() => {
                void moreHistory();
              }}
            />
          )}
        </>
      )}
      {editor && metadata && !blocked && (
        <CandidateDialog
          title={
            editor.kind === "create"
              ? "Thêm ứng viên"
              : editor.kind === "edit"
                ? "Hiệu chỉnh ứng viên"
                : actionLabels[editor.kind]
          }
          onClose={() => {
            setEditor(null);
          }}
        >
          {conflict && (
            <StateNotice kind="conflict" title="Hồ sơ đã thay đổi">
              Bản nháp chưa được lưu. Đóng biểu mẫu, tải lại hồ sơ rồi mở hiệu
              chỉnh từ phiên bản mới.
              <Button
                onClick={() => {
                  setEditor(null);
                  void load();
                }}
              >
                Đọc phiên bản hiện tại
              </Button>
            </StateNotice>
          )}
          {editor.kind === "create" || editor.kind === "edit" ? (
            <CandidateForm
              draft={draft}
              onChange={setDraft}
              metadata={metadata}
              editing={editor.kind === "edit"}
              busy={pending || !!command || conflict || blocked}
              failure={formFailure}
              onSubmit={submit}
              onPoliciesMore={() => {
                void morePolicies();
              }}
              policiesPending={policiesPending}
              onClose={() => {
                setEditor(null);
              }}
            />
          ) : (
            <form
              className="candidate-form"
              aria-label="Thay đổi trạng thái ứng viên"
              onSubmit={(event) => {
                event.preventDefault();
                submit();
              }}
            >
              <p>
                {editor.kind === "withdraw"
                  ? "Rút lại đồng ý sẽ hạn chế dữ liệu và ngăn sử dụng tiếp trong mục đích này. Khôi phục vận hành không đảo ngược việc rút lại đồng ý."
                  : editor.kind === "archive"
                    ? "Gỡ khỏi danh sách vận hành vẫn giữ lịch sử. Thao tác này không xóa dữ liệu riêng tư."
                    : "Chỉ khôi phục khi đồng ý, chính sách và quyền hiện tại cho phép. Không khôi phục dữ liệu đã bị xóa."}
              </p>
              <Field label="Lý do thao tác" required>
                <Textarea
                  aria-label="Lý do thao tác"
                  value={reason}
                  disabled={pending || !!command || conflict}
                  maxLength={metadata.constraints.reason_characters}
                  onChange={(_, data) => {
                    setReason(data.value);
                  }}
                />
              </Field>
              {formFailure && (
                <StateNotice kind="error" title={formFailure.message} />
              )}
              <div className="cv-dialog-actions">
                <Button
                  onClick={() => {
                    setEditor(null);
                  }}
                >
                  Đóng
                </Button>
                <Button
                  appearance="primary"
                  type="submit"
                  disabled={pending || !!command || conflict || blocked}
                >
                  {pending ? "Đang lưu…" : "Xác nhận"}
                </Button>
              </div>
            </form>
          )}
        </CandidateDialog>
      )}
    </section>
  );
}
