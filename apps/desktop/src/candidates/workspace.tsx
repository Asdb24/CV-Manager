import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Checkbox, Field, Input, StateNotice, Textarea } from "@cv/ui";
import { Button as DestructiveButton } from "@cv/ui/reference/components/ui/button";
import {
  readStaffAccess,
  staffAuthorityKey,
  staffAccessMatches,
  type StaffAccess,
} from "@cv/api-client/company";
import type { MemorySessionState } from "@cv/api-client/session";
import type { DesktopAccess } from "../companies/access";
import {
  candidateFailure,
  hasRestoreSummary,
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
  missingChoices,
  type CandidateDraft,
} from "./form";
import { CandidateDetail, actionLabels, consentLabels } from "./detail";
import { EraseCandidate, ErasureDuePanel } from "./erasure";
import "./style.css";
import { ApplicationsWorkspace } from "../applications/workspace";
import { describeRestore } from "../restore-summary";
import { CandidatePdfs } from "../documents/workspace";
import {
  authorityLost,
  dataRefreshMs,
  developmentProfile,
  staleRefreshNotice,
} from "../refresh";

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
  const [roleAccess, setRoleAccess] = useState<StaffAccess | null>(null);
  const [accessLoading, setAccessLoading] = useState(true);
  const authority = staffAuthorityKey(session);
  const canRead =
    !blocked &&
    !!roleAccess &&
    staffAccessMatches(session, roleAccess) &&
    roleAccess.permissions.includes("candidate.read");
  const canWrite =
    canRead && roleAccess.permissions.includes("candidate.write");
  // Erasure is an admin power (staff.manage), checked again by the server.
  const canErase = canRead && roleAccess.permissions.includes("staff.manage");
  const [erasures, setErasures] = useState(0);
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
  const [stale, setStale] = useState(false);
  const syntheticAttestation = developmentProfile(access.configuration);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [draft, setDraft] = useState<CandidateDraft>(() =>
    candidateDraft(null),
  );
  const [reason, setReason] = useState("");
  const [formFailure, setFormFailure] = useState<CandidateFailure | null>(null);
  const [conflict, setConflict] = useState(false);
  const [command, setCommand] = useState<CandidateCommand | null>(() =>
    candidateCommands.current(session),
  );
  const [pending, setPending] = useState(false);
  const [policiesPending, setPoliciesPending] = useState(false);
  // "id:revision" of the shown record once its CV list holds a PDF.
  const [pdfOwner, setPdfOwner] = useState<string | null>(null);
  const pdfKey = detail ? `${detail.id}:${String(detail.revision)}` : null;
  const onHasPdf = useCallback(
    (has: boolean) => {
      setPdfOwner((previous) =>
        has ? pdfKey : previous === pdfKey ? null : previous,
      );
    },
    [pdfKey],
  );
  const reads = useRef(new CandidateReadSlot()).current;
  const metadataReads = useRef(new CandidateReadSlot()).current;
  const historyReads = useRef(new CandidateReadSlot()).current;
  const authorityReads = useRef(new CandidateReadSlot()).current;
  const policyReads = useRef(new CandidateReadSlot()).current;
  const foregroundRead = useRef<object | null>(null);
  const alive = useRef(true);
  const view = useRef(0);
  const current = useRef({ authority, selectedId, blocked, canWrite });
  current.current = { authority, selectedId, blocked, canWrite };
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
    if (!canRead) return;
    const operation = {};
    foregroundRead.current = operation;
    setLoading(true);
    setFailure(null);
    try {
      const result = await reads.run(session, async (signal) => {
        const [meta, list, person] = await Promise.all([
          client.metadata(null, signal),
          client.list(query.text, query.archived, query.after, signal),
          selectedId ? client.get(selectedId, signal) : Promise.resolve(null),
        ]);
        const [events, matches] =
          person?.consent_status === "active"
            ? await Promise.all([
                client.history(person.id, null, signal),
                client.duplicates(person.id, signal),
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
      setStale(false);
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
    canRead,
    authority,
    blocked,
    reads,
    session,
    client,
    query,
    selectedId,
  ]);

  const loadAccess = useCallback(async () => {
    if (blocked) {
      setRoleAccess(null);
      setAccessLoading(false);
      return;
    }
    setAccessLoading(true);
    try {
      const result = await metadataReads.run(session, (signal) =>
        readStaffAccess(session, signal),
      );
      if (!result || !alive.current) return;
      setRoleAccess(result);
      if (!result.permissions.includes("candidate.read")) {
        clearVisible();
        setMetadata(null);
      }
      if (!result.permissions.includes("candidate.write")) {
        candidateCommands.purge(session);
        setCommand(null);
        setEditor(null);
        setDraft(candidateDraft(null));
      }
    } catch (error) {
      if (alive.current) {
        setRoleAccess(null);
        clearVisible();
        // Only a lost authority discards the draft; an outage keeps it for
        // when access is confirmed again.
        if (authorityLost(error)) {
          setMetadata(null);
          setEditor(null);
          setDraft(candidateDraft(null));
        }
        setFailure(candidateFailure(error).record);
      }
    } finally {
      if (alive.current) setAccessLoading(false);
    }
  }, [blocked, metadataReads, session, clearVisible]);
  useEffect(() => {
    void loadAccess();
  }, [loadAccess]);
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
    const remembered = candidateCommands.activate(session);
    setCommand(remembered);
  }, [authority, selectedId, session]);

  useEffect(() => {
    if (!canRead) {
      clearVisible();
      if (blocked) {
        // An unconfirmed session check is not a lost session. Keep the editor
        // and draft; the form stays disabled until the check succeeds.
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
      // The last authorized suggestions stay until this refresh answers, so a
      // routine refresh does not flicker. Any authority loss below clears them.
      try {
        const result = await authorityReads.run(session, async (signal) => {
          const verified = await readStaffAccess(session, signal);
          if (!verified.permissions.includes("candidate.read"))
            return {
              verified,
              list: null,
              record: null,
              matches: null,
              matchesFailure: null,
            };
          const [list, record] = await Promise.all([
            client.list(query.text, query.archived, query.after, signal),
            selectedId ? client.get(selectedId, signal) : Promise.resolve(null),
          ]);
          let matches: CandidateDuplicates | null = null;
          let matchesFailure: CandidateFailure | null = null;
          if (record?.consent_status === "active") {
            try {
              matches = await client.duplicates(record.id, signal);
            } catch (error) {
              const failure = candidateFailure(error);
              if (failure.status === 401 || failure.status === 403) throw error;
              // A suggestion-only transport failure must not discard a draft.
              // The independently authorized list/detail can still be published.
              matchesFailure = failure.record;
            }
          }
          return { verified, list, record, matches, matchesFailure };
        });
        if (!result || isCancelled() || !alive.current) return;
        setStale(false);
        setRoleAccess(result.verified);
        if (!result.list) {
          clearVisible();
          setMetadata(null);
          setEditor(null);
          setDraft(candidateDraft(null));
          return;
        }
        if (!result.verified.permissions.includes("candidate.write")) {
          candidateCommands.purge(session);
          setCommand(null);
          setEditor(null);
          setDraft(candidateDraft(null));
        }
        setPage(result.list);
        setDetail(result.record);
        setDuplicates(result.matches);
        if (result.matchesFailure) setFailure(result.matchesFailure);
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
        if (!authorityLost(error)) {
          // Offline, 429 or 5xx: keep the last authorized view and the draft.
          setStale(true);
          return;
        }
        clearVisible();
        setRoleAccess(null);
        setMetadata(null);
        setEditor(null);
        setDraft(candidateDraft(null));
        setFailure(candidateFailure(error).record);
      } finally {
        refreshing = false;
      }
    };
    const timer = setInterval(() => {
      void refresh();
    }, dataRefreshMs(access.configuration));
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
    canRead,
    authority,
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
      !canWrite ||
      operation.authority !== authority
    )
      return;
    watched.current = operation;
    const expectedView = view.current;
    const expectedAuthority = authority;
    const expectedTarget = operation.target;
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
    const owns = candidateCommands.current(session) === operation;
    if (
      !alive.current ||
      view.current !== expectedView ||
      current.current.authority !== expectedAuthority ||
      !current.current.canWrite ||
      current.current.blocked ||
      !session.isCurrent(operation.ticket) ||
      !owns
    )
      return;
    if (watched.current === operation) watched.current = null;
    setPending(false);
    if (result.ok) {
      candidateCommands.complete(session, expectedTarget, operation);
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
        operation.kind === "restore" && hasRestoreSummary(result.value)
          ? describeRestore(
              result.value.restore,
              result.value.candidate.archived_at !== null,
            )
          : operation.kind === "create"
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
      candidateCommands.complete(session, expectedTarget, operation);
      setCommand(null);
      if (error.record.action === "reload_current_revision") setConflict(true);
      else if (error.status === 401 || error.status === 403) {
        clearVisible();
        setEditor(null);
        setDraft(candidateDraft(null));
      }
    }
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
    if (!metadata || blocked || !canWrite) return;
    const previous = candidateCommands.current(session);
    if (previous) {
      setCommand(previous);
      return;
    }
    const base = kind === "create" ? null : detail;
    if (kind !== "create" && !base) return;
    setEditor({ kind, base });
    setDraft(candidateDraft(base, metadata));
    setReason("");
    setFormFailure(null);
    setConflict(false);
  }
  function submit() {
    if (
      !editor ||
      !authority ||
      !canWrite ||
      !metadata ||
      pending ||
      conflict ||
      candidateCommands.current(session)
    )
      return;
    const key = crypto.randomUUID();
    const common = {
      ticket: session.ticket(),
      key,
      authority,
      target: editor.base?.id ?? key,
      draft: structuredClone(draft),
      active: false,
      completion: null,
    };
    let operation: CandidateCommand;
    if (editor.kind === "create" || editor.kind === "edit") {
      const missing = missingChoices(draft);
      if (missing.length) {
        setFormFailure({
          code: "CANDIDATE_CONFIRMATION_REQUIRED",
          message:
            "Chưa lưu được. Chọn đủ chính sách và ngày hết hạn đồng ý ở các ô báo lỗi rồi lưu lại.",
          field: null,
          action: null,
          errors: missing,
        });
        return;
      }
      if (editor.kind === "edit" && !draft.scope_change_confirmed) {
        setFormFailure({
          code: "CANDIDATE_CONFIRMATION_REQUIRED",
          message:
            "Chưa lưu được. Đánh dấu ô xác nhận trong khung cảnh báo, hoặc bấm Đóng để giữ nguyên hồ sơ.",
          field: null,
          action: null,
          errors: [],
        });
        return;
      }
      const body = candidateBody(draft, syntheticAttestation);
      if (!body) {
        setFormFailure({
          code: "CANDIDATE_CONFIRMATION_REQUIRED",
          message: syntheticAttestation
            ? "Chọn loại nguồn và xác nhận đồng ý, dữ liệu tổng hợp trước khi lưu."
            : "Chọn loại nguồn và xác nhận đồng ý trước khi lưu.",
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
          expected_revision: editor.base.revision,
          reason,
        },
      };
    }
    if (!candidateCommands.begin(session, operation.target, operation)) return;
    setCommand(operation);
    void observe(operation);
  }

  function resume() {
    const operation = candidateCommands.current(session);
    if (!operation) return;
    setCommand(operation);
    void observe(operation);
  }

  async function moreHistory() {
    if (!detail || !canRead || !history?.next_after_revision) return;
    try {
      const result = await historyReads.run(session, (signal) =>
        client.history(detail.id, history.next_after_revision, signal),
      );
      if (result && alive.current)
        setHistory({ ...result, items: [...history.items, ...result.items] });
    } catch (error) {
      if (alive.current) setFailure(candidateFailure(error).record);
    }
  }

  async function morePolicies() {
    if (!canRead || !metadata?.next_after || policiesPending) return;
    setPoliciesPending(true);
    try {
      const result = await policyReads.run(session, (signal) =>
        client.metadata(metadata.next_after, signal),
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
      if (alive.current && current.current.authority === authority)
        setPoliciesPending(false);
    }
  }

  const busy = pending || !!command || blocked || !canWrite;
  return (
    <section className="candidate-workspace" aria-label="Không gian ứng viên">
      <div className="candidate-heading">
        <div>
          <h1>{selectedId ? "Hồ sơ ứng viên" : "Ứng viên"}</h1>
          <p>Quản lý hồ sơ cá nhân, nguồn và sự đồng ý đã ghi nhận.</p>
        </div>
        {selectedId && (
          <Button
            disabled={pending || !!command || blocked}
            onClick={() => {
              select(null);
            }}
          >
            Danh sách ứng viên
          </Button>
        )}
        <Button
          appearance="primary"
          disabled={!canWrite || !metadata || busy}
          onClick={() => {
            open("create");
          }}
        >
          Thêm ứng viên
        </Button>
      </div>
      {blocked && (
        <StateNotice kind="denied" title="Chưa xác nhận được quyền hiện tại">
          Kiểm tra kết nối và phiên đăng nhập để tiếp tục.
        </StateNotice>
      )}
      {failure && (
        <StateNotice
          kind="error"
          title={
            failure.code === "CANDIDATE_CONFIGURATION_INVALID"
              ? "Chưa mở được danh sách ứng viên. Nhờ quản trị viên kiểm tra cấu hình, sau đó tải lại."
              : failure.message
          }
        >
          <Button
            onClick={() => {
              void loadAccess();
              void load();
            }}
          >
            Tải lại
          </Button>
        </StateNotice>
      )}
      {success && <StateNotice kind="success" title={success} />}
      {stale && canRead && (
        <StateNotice kind="info" title={staleRefreshNotice} />
      )}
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
            Chọn “Thử lại thao tác” để xác nhận lần lưu trước. Chưa tạo thêm hồ
            sơ mới khi kết quả chưa rõ.
          </p>
          <Button disabled={pending || blocked || !canWrite} onClick={resume}>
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
      {!canRead && !blocked && (
        <StateNotice
          kind={accessLoading ? "loading" : "denied"}
          title={
            accessLoading
              ? "Đang xác nhận quyền xem hồ sơ…"
              : "Chưa có quyền xem hồ sơ ứng viên"
          }
        >
          <Button
            disabled={accessLoading}
            onClick={() => {
              void loadAccess();
            }}
          >
            Kiểm tra lại quyền
          </Button>
        </StateNotice>
      )}
      {canRead && (
        <>
          {detail && (
            <CandidateDetail
              record={detail}
              history={history}
              duplicates={duplicates}
              disabled={busy}
              editLocked={pdfOwner !== null && pdfOwner === pdfKey}
              onEdit={() => {
                open("edit");
              }}
              onAction={open}
              onSelect={select}
              onHistoryMore={() => {
                void moreHistory();
              }}
            >
              {canErase && detail.eligibility.can_request_erasure && (
                <EraseCandidate
                  session={session}
                  candidateId={detail.id}
                  disabled={busy || blocked}
                  onErased={() => {
                    select(null);
                    setErasures((value) => value + 1);
                    setQuery({ ...query, after: null });
                  }}
                />
              )}
              <CandidatePdfs
                key={[
                  authority ?? "",
                  detail.id,
                  String(detail.revision),
                  detail.privacy_epoch,
                ].join(":")}
                session={session}
                candidate={detail}
                canWrite={canWrite}
                onHasPdf={onHasPdf}
              />
              <ApplicationsWorkspace
                key={
                  detail.id + ":" + detail.scope_id + ":" + detail.privacy_epoch
                }
                session={session}
                candidate={detail}
                access={roleAccess}
                blocked={blocked}
                onOpenCandidate={select}
              />
            </CandidateDetail>
          )}
          {canErase && (
            <ErasureDuePanel
              session={session}
              refreshKey={[
                String(erasures),
                detail?.id ?? "",
                detail?.consent_status ?? "",
              ].join(":")}
              disabled={busy || blocked}
              onOpen={select}
              onErased={(candidateId) => {
                if (detail?.id === candidateId) select(null);
                setErasures((value) => value + 1);
                setQuery({ ...query, after: null });
              }}
            />
          )}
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
                    Ứng viên trong phạm vi quyền hiện tại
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
                  {syntheticAttestation
                    ? "Đổi từ khóa hoặc thêm hồ sơ tổng hợp với nguồn và đồng ý hợp lệ."
                    : "Đổi từ khóa hoặc thêm hồ sơ với nguồn và đồng ý hợp lệ."}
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
        </>
      )}
      {editor && metadata && (blocked || canWrite) && (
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
          {blocked ? (
            <StateNotice kind="info" title="Chưa xác nhận được phiên">
              Bản nháp vẫn được giữ. Biểu mẫu mở lại để lưu khi kết nối ổn định.
            </StateNotice>
          ) : (
            stale && <StateNotice kind="info" title={staleRefreshNotice} />
          )}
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
              syntheticAttestation={syntheticAttestation}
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
              {editor.kind === "withdraw" ? (
                <StateNotice kind="conflict" title="Không thể hoàn tác">
                  Sau khi rút lại đồng ý, liên hệ, CV, hồ sơ ứng tuyển, điểm
                  chấm và đề xuất AI của ứng viên này bị khóa vĩnh viễn và không
                  dùng được cho tuyển dụng nữa. Không thể sửa hồ sơ hay gia hạn
                  đồng ý, và đưa lại vào danh sách cũng không khôi phục đồng ý
                  đã rút.
                </StateNotice>
              ) : (
                <p>
                  {editor.kind === "archive"
                    ? "Gỡ khỏi danh sách vẫn giữ lịch sử. Thao tác này không xóa dữ liệu riêng tư."
                    : "Chỉ khôi phục khi đồng ý, chính sách và quyền hiện tại cho phép. Không khôi phục dữ liệu đã bị xóa."}
                </p>
              )}
              <Field label="Lý do thao tác" required>
                <Textarea
                  aria-label="Lý do thao tác"
                  value={reason}
                  disabled={pending || !!command || conflict || blocked}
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
                {editor.kind === "withdraw" ? (
                  <DestructiveButton
                    variant="destructive"
                    size="lg"
                    type="submit"
                    disabled={pending || !!command || conflict || blocked}
                  >
                    {pending ? "Đang lưu…" : "Rút lại đồng ý vĩnh viễn"}
                  </DestructiveButton>
                ) : (
                  <Button
                    appearance="primary"
                    type="submit"
                    disabled={pending || !!command || conflict || blocked}
                  >
                    {pending ? "Đang lưu…" : "Xác nhận"}
                  </Button>
                )}
              </div>
            </form>
          )}
        </CandidateDialog>
      )}
    </section>
  );
}
