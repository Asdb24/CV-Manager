import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Button, Field, Input, Checkbox, StateNotice } from "@cv/ui";
import {
  CompanyRepository,
  CompanyRequestScope,
  companyQueryKey,
  companyFailure,
  type Company,
  type CompanyPage,
  staffAuthorityKey,
  staffAccessMatches,
  readStaffAccess,
  type StaffAccess,
  type CompanyOwner,
  type CompanyFailure,
  type CompanyCommand,
  type CompanyRestoreCommand,
} from "@cv/api-client/company";
import { Button as RestoreButton } from "@cv/ui/reference/components/ui/button";
import { DialogFooter } from "@cv/ui/reference/components/ui/dialog";
import type { MemorySessionState } from "@cv/api-client/session";
import type { DesktopAccess } from "./access";
import { CompanyDialog, RestoreDialog } from "./dialog";
import { describeRestore } from "../restore-summary";
import { CompanyForm, draftOf, type CompanyDraft } from "./form";
import { PositionWorkspace } from "../positions/workspace";
import "./reference-layout.css";
import { authorityLost, dataRefreshMs, staleRefreshNotice } from "../refresh";
import {
  companyCommands,
  pendingCompanyCommand,
  newCompanyCommand,
  type PendingCompanyCommand as Pending,
} from "./commands";

type Editor = { kind: Pending["kind"]; base: Company | null };
export function CompanyWorkspace({
  session,
  access,
  selectedId,
  onSelect,
  blocked,
  presentation = "companies",
}: {
  session: MemorySessionState;
  access: DesktopAccess;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  blocked: boolean;
  presentation?: "companies" | "positions";
}) {
  const HeadingTag = presentation === "positions" ? "h2" : "h1";
  const repository = useRef(new CompanyRepository(session)).current;
  const scope = useRef(new CompanyRequestScope()).current;
  const metadata = useRef(new CompanyRequestScope()).current;
  const mutations = useRef(new CompanyRequestScope()).current;
  const [roleAccess, setRoleAccess] = useState<StaffAccess | null>(null);
  const [accessLoading, setAccessLoading] = useState(true);
  const authority = staffAuthorityKey(session);
  const canRead =
    !blocked &&
    !!roleAccess &&
    staffAccessMatches(session, roleAccess) &&
    roleAccess.permissions.includes("company.read");
  const canWrite = canRead && roleAccess.permissions.includes("company.write");
  const [owners, setOwners] = useState<CompanyOwner[]>([]);
  const [ownerAfter, setOwnerAfter] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState({
    q: "",
    archived: false,
    after: null as string | null,
    serial: 0,
  });
  const [page, setPage] = useState<CompanyPage | null>(null);
  const [company, setCompany] = useState<Company | null>(null);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<CompanyFailure | null>(null);
  const [success, setSuccess] = useState("");
  const [stale, setStale] = useState(false);
  const [restoreSummary, setRestoreSummary] = useState<
    CompanyRestoreCommand["restore"] | null
  >(null);
  const [suggestions, setSuggestions] = useState<
    CompanyCommand["duplicate_suggestions"]
  >([]);
  const successTarget = useRef<string | null>(null);
  const successMessage =
    selectedId === successTarget.current
      ? restoreSummary && company?.id === selectedId
        ? describeRestore(restoreSummary, company.archived_at !== null)
        : success
      : "";
  const [editor, setEditor] = useState<Editor | null>(null);
  const [draft, setDraft] = useState<CompanyDraft>(draftOf(null));
  const [formError, setFormError] = useState<CompanyFailure | null>(null);
  const [conflict, setConflict] = useState<Company | null>(null);
  const [pending, setPending] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const command = useRef<Pending | null>(null);
  const remembered = companyCommands(session);
  const unresolved = remembered.values().next().value;
  const pendingNoticeId = useId();
  const showPendingNotice = !editor && canWrite && unresolved !== undefined;
  const currentAuthority = useRef(authority);
  currentAuthority.current = authority;
  const currentSelected = useRef(selectedId);
  currentSelected.current = selectedId;
  const writeAllowed = useRef(canWrite);
  writeAllowed.current = canWrite;
  const submitting = useRef(false);
  const activeMutation = useRef<symbol | null>(null);
  const alive = useRef(true);
  const editorRef = useRef(editor);
  editorRef.current = editor;
  const header = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      scope.clear();
      metadata.clear();
      mutations.clear();
      command.current = null;
    };
  }, [scope, mutations, metadata]);
  useEffect(() => {
    mutations.clear();
    command.current = null;
    submitting.current = false;
    activeMutation.current = null;
    setPending(false);
    setEditor(null);
    if (selectedId !== successTarget.current) {
      setSuccess("");
      setRestoreSummary(null);
      setSuggestions([]);
    }
    setConflict(null);
  }, [selectedId, authority, mutations]);

  const loadAccess = useCallback(async () => {
    metadata.clear();
    if (blocked) {
      setRoleAccess(null);
      setAccessLoading(false);
      return;
    }
    setAccessLoading(true);
    try {
      const value = await metadata.run(
        companyQueryKey(session, "access", {}),
        (signal) => readStaffAccess(session, signal),
      );
      if (!value || !alive.current) return;
      setRoleAccess(value);
      if (!value.permissions.includes("company.write")) {
        remembered.clear();
        setEditor(null);
        setDraft(draftOf(null));
        command.current = null;
      }
    } catch (error) {
      if (alive.current) {
        setRoleAccess(null);
        setPage(null);
        setCompany(null);
        setOwners([]);
        // An outage keeps the draft; only a lost authority discards it.
        if (authorityLost(error)) {
          setEditor(null);
          setDraft(draftOf(null));
        }
        setFailure(companyFailure(error).record);
      }
    } finally {
      if (alive.current) setAccessLoading(false);
    }
  }, [blocked, metadata, session, remembered]);
  useEffect(() => {
    void loadAccess();
  }, [loadAccess]);

  const load = useCallback(async () => {
    scope.clear();
    if (!canRead) {
      setPage(null);
      setCompany(null);
      return;
    }
    setLoading(true);
    setFailure(null);
    setPage(null);
    setCompany(null);
    const ticket = session.ticket();
    try {
      const key = companyQueryKey(session, "view", {
        selectedId,
        q: query.q,
        after: query.after,
        archived: query.archived,
      });
      const result = await scope.run(key, async (signal) => {
        const [list, roster, detail] = await Promise.all([
          repository.list(query.q, query.archived, query.after, signal),
          repository.owners(null, signal),
          selectedId
            ? repository.get(selectedId, signal)
            : Promise.resolve(null),
        ]);
        return { list, roster, detail };
      });
      if (
        !result ||
        !alive.current ||
        !session.isCurrent(ticket) ||
        authority !== staffAuthorityKey(session)
      )
        return;
      setPage(result.list);
      setOwners(result.roster.items);
      setOwnerAfter(result.roster.next_after);
      setCompany(result.detail);
      setStale(false);
      setLoading(false);
    } catch (error) {
      if (
        alive.current &&
        session.isCurrent(ticket) &&
        authority === staffAuthorityKey(session)
      ) {
        setFailure(companyFailure(error).record);
        setLoading(false);
      }
    }
  }, [
    canRead,
    authority,
    blocked,
    selectedId,
    query,
    scope,
    session,
    repository,
  ]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (!canRead) return;
    let cancelled = false;
    const isCancelled = () => cancelled;
    let validating = false;
    // One controller per effect run: leaving the view cancels the access read.
    const lifetime = new AbortController();
    const refresh = async () => {
      if (cancelled || validating || submitting.current) return;
      validating = true;
      const ticket = session.ticket();
      try {
        const verified = await readStaffAccess(session, lifetime.signal);
        if (isCancelled() || !session.isCurrent(ticket)) return;
        setRoleAccess(verified);
        if (!verified.permissions.includes("company.write")) {
          remembered.clear();
          setEditor(null);
          setDraft(draftOf(null));
          command.current = null;
        }
        if (!verified.permissions.includes("company.read")) {
          setPage(null);
          setCompany(null);
          setOwners([]);
          return;
        }
        const value = await scope.run<Company | CompanyPage>(
          companyQueryKey(session, "rights", { selectedId }),
          (signal) =>
            selectedId
              ? repository.get(selectedId, signal)
              : repository.list(query.q, query.archived, query.after, signal),
        );
        if (
          isCancelled() ||
          !value ||
          !session.isCurrent(ticket) ||
          authority !== staffAuthorityKey(session)
        )
          return;
        setStale(false);
        if ("id" in value) {
          setCompany(value);
          const editing = editorRef.current;
          // A newer revision may be our own write with an unconfirmed reply.
          if (
            editing &&
            editing.base &&
            !command.current &&
            value.revision !== editing.base.revision
          )
            setConflict(value);
        } else setPage(value);
      } catch (error) {
        if (!isCancelled() && session.isCurrent(ticket)) {
          if (!authorityLost(error)) {
            // Offline, 429 or 5xx: keep the last authorized view and draft.
            setStale(true);
            return;
          }
          setFailure(companyFailure(error).record);
          setPage(null);
          setCompany(null);
          setRoleAccess(null);
          setOwners([]);
          setEditor(null);
          setDraft(draftOf(null));
        }
      } finally {
        validating = false;
      }
    };
    const timer = setInterval(() => {
      void refresh();
    }, dataRefreshMs(access.configuration));
    const focus = () => {
      void refresh();
    };
    window.addEventListener("focus", focus);
    return () => {
      cancelled = true;
      lifetime.abort();
      clearInterval(timer);
      window.removeEventListener("focus", focus);
    };
  }, [
    canRead,
    authority,
    blocked,
    selectedId,
    query,
    access,
    session,
    repository,
    scope,
    remembered,
  ]);

  function closeEditor() {
    if (editor?.kind !== "restore" && (submitting.current || pending)) return;
    mutations.clear();
    command.current = null;
    submitting.current = false;
    activeMutation.current = null;
    setPending(false);
    setUncertain(false);
    setEditor(null);
    setFormError(null);
    setConflict(null);
    header.current?.focus();
  }
  function matchesAction(operation: Pending, kind: Editor["kind"]) {
    return (
      operation.kind === kind &&
      operation.id === (kind === "create" ? null : selectedId)
    );
  }
  function actionProps(kind: Editor["kind"]) {
    const waiting =
      unresolved !== undefined && !matchesAction(unresolved, kind);
    return {
      disabled:
        !canWrite ||
        !page ||
        loading ||
        waiting ||
        (kind !== "create" && company?.id !== selectedId),
      "aria-describedby":
        waiting && showPendingNotice ? pendingNoticeId : undefined,
    };
  }
  function open(kind: Editor["kind"]) {
    if (
      !canWrite ||
      !page ||
      loading ||
      (kind !== "create" && company?.id !== selectedId)
    )
      return;
    const previous = pendingCompanyCommand(session);
    if (previous && matchesAction(previous, kind)) {
      command.current = previous;
      setDraft(previous.draft);
      setEditor({ kind: previous.kind, base: previous.base });
      setFormError(null);
      setConflict(null);
      setUncertain(!previous.active);
      void submit(false, previous);
      return;
    }
    if (previous) {
      setFailure({
        code: "COMMAND_UNCONFIRMED",
        message:
          "Tiếp tục thao tác đang chờ xác nhận trước khi gửi yêu cầu khác.",
        field: null,
        action: "retry_same_key",
      });
      return;
    }
    command.current = null;
    setFormError(null);
    setConflict(null);
    setUncertain(false);
    setSuccess("");
    setRestoreSummary(null);
    setDraft(draftOf(kind === "create" ? null : company));
    setEditor({ kind, base: kind === "create" ? null : company });
  }
  async function submit(reapply = false, recovered?: Pending) {
    const editing = recovered
      ? { kind: recovered.kind, base: recovered.base }
      : editor;
    if (!editing || !page || submitting.current || !canWrite) return;
    if (
      !recovered &&
      editing.kind !== "archive" &&
      editing.kind !== "restore" &&
      !draft.name.trim()
    )
      return;
    if (conflict && !reapply) return;
    const choice =
      reapply && conflict ? { ...editing, base: conflict } : editing;
    if (reapply) {
      command.current = null;
      setEditor(choice);
      setConflict(null);
    }
    const operation: Pending =
      recovered ??
      command.current ??
      (choice.base
        ? remembered.get(choice.base.id)
        : [...remembered.values()].find(
            (operation) => operation.id === null,
          )) ??
      newCompanyCommand(session, choice.kind, choice.base, draft);
    const expectedSelected = selectedId;
    command.current = operation;
    remembered.set(operation.target, operation);
    submitting.current = true;
    const owner = Symbol();
    activeMutation.current = owner;
    setPending(true);
    setFormError(null);
    const ticket = operation.ticket;
    const isCurrent = () =>
      alive.current &&
      session.isCurrent(ticket) &&
      currentAuthority.current === operation.scope &&
      currentSelected.current === expectedSelected &&
      writeAllowed.current &&
      command.current === operation &&
      remembered.get(operation.target) === operation;
    try {
      if (!operation.completion || (!operation.active && !recovered)) {
        operation.active = true;
        // The session transport still bounds time and cancels on logout. Form
        // disposal must not abort a command whose server outcome may be committed.
        const signal = new AbortController().signal;
        operation.completion = (async () => {
          if (operation.kind === "create")
            return repository.create(operation.body, operation.key, signal);
          if (!operation.id || operation.revision === null || !operation.guard)
            throw new Error("REVISION_REQUIRED");
          if (operation.kind === "restore")
            return repository.restore(
              operation.id,
              operation.guard,
              operation.key,
              signal,
            );
          if (operation.kind === "archive")
            return repository.archive(
              operation.id,
              operation.guard,
              operation.key,
              signal,
            );
          return repository.update(
            operation.id,
            { ...operation.body, expected_revision: operation.revision },
            operation.key,
            signal,
          );
        })().then(
          (value) => {
            operation.active = false;
            return { ok: true as const, value };
          },
          (error: unknown) => {
            operation.active = false;
            return { ok: false as const, error };
          },
        );
      }
      const attempt = operation.completion;
      const outcome = await attempt;
      if (!isCurrent() || operation.completion !== attempt) return;
      if (!outcome.ok) throw outcome.error;
      const result = outcome.value;
      remembered.delete(operation.target);
      confirmed(result, operation.kind);
    } catch (error) {
      if (!isCurrent()) return;
      const failure = companyFailure(error);
      setFormError(failure.record);
      if (failure.status > 0 && failure.status < 500) setUncertain(false);
      if (failure.status === 409 && operation.id) {
        const companyId = operation.id;
        try {
          const current = await mutations.run(
            companyQueryKey(session, "conflict", { id: operation.id }),
            (signal) => repository.get(companyId, signal),
          );
          if (current && isCurrent()) {
            setConflict(current);
            setCompany(current);
          }
        } catch (refreshError) {
          if (isCurrent()) setFormError(companyFailure(refreshError).record);
        }
        // Keep this command current until its conflict read is applied. The 409
        // is definitive, so only this exact rejected operation can then be removed.
        if (command.current === operation) command.current = null;
        if (remembered.get(operation.target) === operation)
          remembered.delete(operation.target);
      } else if (failure.status === 0 || failure.status >= 500) {
        setUncertain(true);
      } else {
        command.current = null;
        remembered.delete(operation.target);
      }
    } finally {
      if (
        alive.current &&
        session.isCurrent(ticket) &&
        currentAuthority.current === operation.scope &&
        currentSelected.current === expectedSelected &&
        activeMutation.current === owner
      ) {
        activeMutation.current = null;
        submitting.current = false;
        setPending(false);
      }
    }
  }
  function confirmed(
    result: CompanyCommand | CompanyRestoreCommand,
    kind: Editor["kind"],
  ) {
    scope.clear();
    successTarget.current = result.company.id;
    command.current = null;
    setUncertain(false);
    setEditor(null);
    setConflict(null);
    setCompany(result.company);
    setRestoreSummary("restore" in result ? result.restore : null);
    setSuccess(
      "restore" in result
        ? describeRestore(result.restore, result.company.archived_at !== null)
        : kind === "create"
          ? "Đã tạo công ty."
          : kind === "archive"
            ? "Đã lưu trữ công ty."
            : "Đã cập nhật công ty.",
    );
    setSuggestions(
      "duplicate_suggestions" in result ? result.duplicate_suggestions : [],
    );
    if (selectedId !== result.company.id) onSelect(result.company.id);
    else setQuery((previous) => ({ ...previous, serial: previous.serial + 1 }));
  }
  async function moreOwners() {
    if (
      !canWrite ||
      !ownerAfter ||
      !page ||
      owners.length >= page.constraints.max_page_size
    )
      return;
    try {
      const result = await scope.run(
        companyQueryKey(session, "owners", { after: ownerAfter }),
        (signal) => repository.owners(ownerAfter, signal),
      );
      if (
        result &&
        alive.current &&
        currentAuthority.current === authority &&
        authority === staffAuthorityKey(session) &&
        writeAllowed.current
      ) {
        setOwners((previous) =>
          [...previous, ...result.items].slice(
            0,
            page.constraints.max_page_size,
          ),
        );
        setOwnerAfter(result.next_after);
      }
    } catch (error) {
      if (
        alive.current &&
        currentAuthority.current === authority &&
        authority === staffAuthorityKey(session)
      )
        setFailure(companyFailure(error).record);
    }
  }

  if (blocked)
    return (
      <StateNotice kind="error" title="Kết nối gián đoạn">
        Kiểm tra kết nối rồi chọn “Kiểm tra lại” để xác nhận quyền truy cập.{" "}
        <Button
          onClick={() => {
            void access.recheck();
          }}
        >
          Kiểm tra lại
        </Button>
      </StateNotice>
    );
  return (
    <div className="company-workspace">
      <section className="company-heading">
        <div>
          <HeadingTag ref={header} tabIndex={-1}>
            {presentation === "positions"
              ? selectedId
                ? (company?.name ?? "Vị trí tuyển dụng của công ty")
                : "Chọn công ty"
              : selectedId
                ? "Chi tiết công ty"
                : "Công ty"}
          </HeadingTag>
          <p>
            {presentation === "positions"
              ? selectedId
                ? "Quản lý vị trí, mô tả công việc và bộ tiêu chí của công ty này."
                : "Chọn doanh nghiệp khách hàng để quản lý nhu cầu tuyển dụng."
              : "Thông tin doanh nghiệp khách hàng và nhân viên phụ trách tuyển dụng."}
          </p>
        </div>
        {!selectedId && canWrite && (
          <Button
            appearance="primary"
            {...actionProps("create")}
            onClick={() => {
              open("create");
            }}
          >
            Thêm công ty
          </Button>
        )}
      </section>
      {showPendingNotice && (
        <StateNotice kind="info" title="Chưa xác nhận kết quả lưu">
          <p id={pendingNoticeId}>
            Xác nhận lần lưu trước để mở các thao tác còn lại.
          </p>
          <Button
            disabledFocusable={
              (unresolved.id === null || unresolved.id === selectedId) &&
              (!page ||
                loading ||
                (unresolved.id !== null && company?.id !== selectedId))
            }
            onClick={() => {
              const previous = pendingCompanyCommand(session);
              if (!previous) return;
              if (previous.id !== null && previous.id !== selectedId)
                onSelect(previous.id);
              else open(previous.kind);
            }}
          >
            Tiếp tục thao tác
          </Button>
        </StateNotice>
      )}
      {successMessage && <StateNotice kind="success" title={successMessage} />}
      {stale && canRead && (
        <StateNotice kind="info" title={staleRefreshNotice} />
      )}
      {suggestions.length > 0 && (
        <StateNotice kind="info" title="Có công ty trùng tên">
          Các công ty vẫn được lưu riêng. Mở từng công ty để kiểm tra thông tin:
          <ul>
            {suggestions.map((item) => (
              <li key={item.id}>
                <a href={`#companies/${encodeURIComponent(item.id)}`}>
                  {item.name}
                </a>
              </li>
            ))}
          </ul>
        </StateNotice>
      )}
      {failure && (
        <StateNotice
          kind={failure.code === "DUPLICATE_SUGGESTIONS" ? "info" : "error"}
          title={failure.message}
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
      {!canRead ? (
        <StateNotice
          kind={accessLoading ? "loading" : "denied"}
          title={
            accessLoading
              ? "Đang kiểm tra quyền xem công ty…"
              : "Chưa có quyền xem công ty"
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
      ) : (
        <>
          {selectedId ? (
            <>
              <Button
                onClick={() => {
                  onSelect(null);
                }}
              >
                {presentation === "positions" ? "Đổi công ty" : "Về danh sách"}
              </Button>
              {company && presentation === "companies" && (
                <div className="live-company-summary">
                  <article
                    className="company-detail"
                    aria-label="Thông tin công ty đã lưu"
                  >
                    <div className="company-detail-heading">
                      <h2>{company.name}</h2>
                      <span className="company-state">
                        {company.archived_at ? "Đã lưu trữ" : "Đang hoạt động"}
                      </span>
                    </div>
                    <dl>
                      <div>
                        <dt>Văn phòng / địa điểm</dt>
                        <dd>{company.office_location ?? "Chưa có"}</dd>
                      </div>
                      <div>
                        <dt>Email liên hệ</dt>
                        <dd>{company.contact_email ?? "Chưa có"}</dd>
                      </div>
                      <div>
                        <dt>Điện thoại liên hệ</dt>
                        <dd>{company.contact_phone ?? "Chưa có"}</dd>
                      </div>
                      <div>
                        <dt>Nhân viên phụ trách</dt>
                        <dd>
                          {owners.find(
                            (owner) => owner.id === company.recruiter_owner_id,
                          )?.login_name ??
                            (company.recruiter_owner_id
                              ? "Người phụ trách đã ghi nhận"
                              : "Chưa có")}
                        </dd>
                      </div>
                      <div>
                        <dt>Phiên bản hiện tại</dt>
                        <dd>{company.revision}</dd>
                      </div>
                    </dl>
                    {company.archived_at ? (
                      <StateNotice kind="info" title="Công ty đã lưu trữ">
                        Bạn vẫn có thể xem chi tiết nếu có quyền. Lịch sử được
                        giữ nguyên.
                        <RestoreButton
                          {...actionProps("restore")}
                          onClick={() => {
                            open("restore");
                          }}
                        >
                          Khôi phục công ty
                        </RestoreButton>
                      </StateNotice>
                    ) : (
                      <div className="company-actions">
                        <Button
                          appearance="primary"
                          {...actionProps("edit")}
                          onClick={() => {
                            open("edit");
                          }}
                        >
                          Sửa công ty
                        </Button>
                        <Button
                          {...actionProps("archive")}
                          onClick={() => {
                            open("archive");
                          }}
                        >
                          Lưu trữ công ty
                        </Button>
                      </div>
                    )}
                  </article>
                  <section
                    className="paper-panel"
                    aria-label="Nhu cầu tuyển dụng"
                  >
                    <h2>Nhu cầu tuyển dụng</h2>
                    <p>
                      Xem vị trí, mô tả công việc và bộ tiêu chí của công ty
                      này.
                    </p>
                    <a href={`#positions/${encodeURIComponent(company.id)}`}>
                      Xem vị trí tuyển dụng
                    </a>
                    <p className="detail-muted">
                      Chỉ xem vị trí bạn có quyền truy cập. Danh sách công ty
                      chưa cung cấp số lượng cần tuyển hoặc số hồ sơ.
                    </p>
                  </section>
                </div>
              )}
              {company && (
                <PositionWorkspace
                  key={JSON.stringify([authority, company.id])}
                  session={session}
                  access={roleAccess}
                  companyId={company.id}
                  archived={company.archived_at !== null}
                  appearance={
                    presentation === "positions" ? "reference" : "authoring"
                  }
                />
              )}
            </>
          ) : (
            <>
              <form
                className="company-search"
                aria-label="Tìm công ty"
                onSubmit={(event) => {
                  event.preventDefault();
                  setSuccess("");
                  setQuery((previous) => ({
                    ...previous,
                    q: search,
                    after: null,
                    serial: previous.serial + 1,
                  }));
                }}
              >
                <Field label="Tìm theo tên hoặc địa điểm" className="cv-field">
                  <Input
                    aria-label="Tìm theo tên hoặc địa điểm"
                    value={search}
                    maxLength={page?.constraints.search_characters}
                    onChange={(_, data) => {
                      setSearch(data.value);
                    }}
                  />
                </Field>
                <Button type="submit">Tìm</Button>
                <Checkbox
                  label="Gồm công ty đã lưu trữ"
                  checked={query.archived}
                  onChange={(_, data) => {
                    setSuccess("");
                    setQuery((previous) => ({
                      ...previous,
                      archived: data.checked === true,
                      after: null,
                    }));
                  }}
                />
              </form>
              {page &&
                (page.items.length ? (
                  <div className="company-table-wrap">
                    <table className="company-table">
                      <thead>
                        <tr>
                          <th scope="col">Công ty</th>
                          <th scope="col">Liên hệ</th>
                          <th scope="col">Phụ trách</th>
                          <th scope="col">Trạng thái</th>
                        </tr>
                      </thead>
                      <tbody>
                        {page.items.map((item) => (
                          <tr key={item.id}>
                            <td>
                              <a
                                href={`#companies/${encodeURIComponent(item.id)}`}
                                onClick={(event) => {
                                  event.preventDefault();
                                  onSelect(item.id);
                                }}
                              >
                                {item.name}
                              </a>
                              <span>
                                {item.office_location ?? "Chưa ghi địa điểm"}
                              </span>
                            </td>
                            <td>
                              <span>
                                {item.contact_email ?? "Chưa có email"}
                              </span>
                              <span>
                                {item.contact_phone ?? "Chưa có điện thoại"}
                              </span>
                            </td>
                            <td>
                              {owners.find(
                                (owner) => owner.id === item.recruiter_owner_id,
                              )?.login_name ??
                                (item.recruiter_owner_id
                                  ? "Đã có người phụ trách"
                                  : "Chưa có")}
                            </td>
                            <td>
                              {item.archived_at
                                ? "Đã lưu trữ"
                                : "Đang hoạt động"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <StateNotice
                    kind="empty"
                    title={
                      query.q
                        ? "Không tìm thấy công ty phù hợp"
                        : "Chưa có công ty trong danh sách"
                    }
                  >
                    {query.q
                      ? "Đổi từ khóa hoặc kiểm tra bộ lọc “Gồm công ty đã lưu trữ”."
                      : canWrite
                        ? "Chọn “Thêm công ty” để tạo thông tin công ty."
                        : "Liên hệ quản trị viên nếu cần thêm công ty."}
                  </StateNotice>
                ))}
              {page && (
                <div className="company-pagination">
                  <span>{page.items.length} công ty trong trang</span>
                  <Button
                    disabled={!query.after}
                    onClick={() => {
                      setQuery((previous) => ({ ...previous, after: null }));
                    }}
                  >
                    Về trang đầu
                  </Button>
                  <Button
                    disabled={!page.next_after}
                    onClick={() => {
                      setQuery((previous) => ({
                        ...previous,
                        after: page.next_after,
                      }));
                    }}
                  >
                    Trang tiếp
                  </Button>
                </div>
              )}
            </>
          )}
          {loading && (
            <StateNotice kind="loading" title="Đang tải công ty…">
              <div className="company-skeleton" aria-hidden="true">
                <i />
                <i />
                <i />
              </div>
            </StateNotice>
          )}
        </>
      )}
      {editor?.kind === "restore" && page && canWrite && (
        <RestoreDialog
          title="Khôi phục công ty"
          description={`Xác nhận khôi phục ${editor.base?.name ?? "công ty đã chọn"} ở phiên bản ${String(editor.base?.revision)}. Các vị trí liên quan giữ trạng thái riêng.`}
          onClose={closeEditor}
        >
          {pending && (
            <p role="status">
              Đang chờ máy chủ xác nhận. Có thể đóng hộp thoại và tiếp tục thao
              tác sau.
            </p>
          )}
          {uncertain && (
            <p role="status">
              Chưa xác nhận kết quả. Thử lại sẽ dùng đúng nội dung và khóa của
              lần gửi trước.
            </p>
          )}
          {formError && <p role="alert">{formError.message}</p>}
          {formError && !conflict && (
            <RestoreButton
              variant="outline"
              disabled={pending}
              onClick={() => {
                closeEditor();
                void load();
              }}
            >
              Tải lại công ty
            </RestoreButton>
          )}
          {conflict && (
            <div role="status">
              <p>
                Công ty đã có phiên bản mới. Đọc lại trạng thái trước khi xác
                nhận.
              </p>
              <RestoreButton
                variant="outline"
                disabled={pending}
                onClick={() => {
                  setEditor({ ...editor, base: conflict });
                  setCompany(conflict);
                  setConflict(null);
                  setFormError(null);
                  command.current = null;
                  setUncertain(false);
                }}
              >
                Đọc bản mới
              </RestoreButton>
            </div>
          )}
          {editor.base?.archived_at === null && (
            <p>Công ty hiện đang hoạt động.</p>
          )}
          <DialogFooter>
            <RestoreButton variant="outline" onClick={closeEditor}>
              Đóng
            </RestoreButton>
            <RestoreButton
              disabled={pending || !!conflict || !editor.base?.archived_at}
              onClick={() => {
                void submit();
              }}
            >
              {pending
                ? "Đang khôi phục…"
                : uncertain
                  ? "Thử lại cùng thao tác"
                  : "Xác nhận khôi phục công ty"}
            </RestoreButton>
          </DialogFooter>
        </RestoreDialog>
      )}
      {editor && editor.kind !== "restore" && page && canWrite && (
        <CompanyDialog
          pending={pending}
          title={
            editor.kind === "create"
              ? "Thêm công ty"
              : editor.kind === "edit"
                ? "Sửa công ty"
                : "Lưu trữ công ty"
          }
          onClose={closeEditor}
        >
          {editor.kind === "archive" ? (
            <>
              <p>
                Lưu trữ {editor.base?.name}. Công ty sẽ rời danh sách đang hoạt
                động, lịch sử và liên kết được giữ lại.
              </p>
              <p>Thao tác bị từ chối nếu còn vị trí đang hoạt động.</p>
              {formError && (
                <StateNotice kind="error" title={formError.message} />
              )}
              <div className="cv-dialog-actions">
                <Button disabled={pending} onClick={closeEditor}>
                  Đóng
                </Button>
                <Button
                  disabled={pending}
                  appearance="primary"
                  onClick={() => {
                    void submit();
                  }}
                >
                  {pending
                    ? "Đang lưu trữ…"
                    : uncertain
                      ? "Thử lại thao tác"
                      : "Lưu trữ"}
                </Button>
              </div>
            </>
          ) : (
            <>
              <CompanyForm
                draft={draft}
                setDraft={setDraft}
                constraints={page.constraints}
                owners={owners}
                pending={pending}
                uncertain={uncertain}
                error={formError}
                conflict={conflict}
                editing={editor.kind === "edit"}
                onSubmit={() => {
                  void submit();
                }}
                onClose={closeEditor}
                onReload={() => {
                  if (conflict) {
                    setEditor({ ...editor, base: conflict });
                    setDraft(draftOf(conflict));
                    setConflict(null);
                    setFormError(null);
                    command.current = null;
                  }
                }}
                onReapply={() => {
                  void submit(true);
                }}
              />
              {ownerAfter && (
                <Button
                  disabled={
                    pending || owners.length >= page.constraints.max_page_size
                  }
                  onClick={() => {
                    void moreOwners();
                  }}
                >
                  Thêm nhân viên
                </Button>
              )}
            </>
          )}
        </CompanyDialog>
      )}
    </div>
  );
}
