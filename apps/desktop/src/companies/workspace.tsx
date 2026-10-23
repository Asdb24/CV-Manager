import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Field, Input, Select, Checkbox, StateNotice } from "@cv/ui";
import {
  CompanyRepository,
  CompanyRequestScope,
  companyQueryKey,
  companyFailure,
  type Company,
  type CompanyPage,
  type CompanyPurpose,
  type CompanyOwner,
  type CompanyFailure,
  type CompanyCommand,
} from "@cv/api-client/company";
import type { MemorySessionState } from "@cv/api-client/session";
import type { DesktopAccess } from "./access";
import { CompanyDialog } from "./dialog";
import { CompanyForm, draftOf, type CompanyDraft } from "./form";
import { PositionWorkspace } from "../positions/workspace";
import {
  companyCommands,
  type PendingCompanyCommand as Pending,
} from "./commands";

type Editor = { kind: "create" | "edit" | "archive"; base: Company | null };
export function CompanyWorkspace({
  session,
  access,
  selectedId,
  onSelect,
  blocked,
}: {
  session: MemorySessionState;
  access: DesktopAccess;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  blocked: boolean;
}) {
  const repository = useRef(new CompanyRepository(session)).current;
  const scope = useRef(new CompanyRequestScope()).current;
  const metadata = useRef(new CompanyRequestScope()).current;
  const mutations = useRef(new CompanyRequestScope()).current;
  const [purposes, setPurposes] = useState<CompanyPurpose[]>([]);
  const [purposeAfter, setPurposeAfter] = useState<string | null>(null);
  const [purposeLimit, setPurposeLimit] = useState(0);
  const [purpose, setPurpose] = useState("");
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
  const [suggestions, setSuggestions] = useState<
    CompanyCommand["duplicate_suggestions"]
  >([]);
  const successTarget = useRef<string | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [draft, setDraft] = useState<CompanyDraft>(draftOf(null));
  const [formError, setFormError] = useState<CompanyFailure | null>(null);
  const [conflict, setConflict] = useState<Company | null>(null);
  const [pending, setPending] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const command = useRef<Pending | null>(null);
  const remembered = companyCommands(session);
  const currentPurpose = useRef(purpose);
  currentPurpose.current = purpose;
  const submitting = useRef(false);
  const activeMutation = useRef<string | null>(null);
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
      setSuggestions([]);
    }
    setConflict(null);
  }, [selectedId, purpose, mutations]);

  const loadPurposes = useCallback(
    async (after: string | null = null) => {
      if (blocked) return;
      setLoading(true);
      setFailure(null);
      try {
        const value = await metadata.run(
          companyQueryKey(session, null, "purposes", { after }),
          (signal) => repository.purposes(after, signal),
        );
        if (!value || !alive.current) return;
        setPurposes((previous) =>
          (after ? [...previous, ...value.items] : value.items).slice(
            0,
            value.max_items,
          ),
        );
        setPurposeLimit(value.max_items);
        setPurposeAfter(value.next_after);
        setLoading(false);
      } catch (error) {
        if (alive.current) {
          setFailure(companyFailure(error).record);
          setLoading(false);
        }
      }
    },
    [blocked, metadata, session, repository],
  );
  useEffect(() => {
    void loadPurposes();
  }, [loadPurposes]);

  const load = useCallback(async () => {
    scope.clear();
    if (!purpose || blocked) {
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
      const key = companyQueryKey(session, purpose, "view", {
        selectedId,
        q: query.q,
        after: query.after,
        archived: query.archived,
      });
      const result = await scope.run(key, async (signal) => {
        const [list, roster, detail] = await Promise.all([
          repository.list(
            purpose,
            query.q,
            query.archived,
            query.after,
            signal,
          ),
          repository.owners(purpose, null, signal),
          selectedId
            ? repository.get(purpose, selectedId, signal)
            : Promise.resolve(null),
        ]);
        return { list, roster, detail };
      });
      if (!result || !alive.current || !session.isCurrent(ticket)) return;
      setPage(result.list);
      setOwners(result.roster.items);
      setOwnerAfter(result.roster.next_after);
      setCompany(result.detail);
      setLoading(false);
    } catch (error) {
      if (alive.current && session.isCurrent(ticket)) {
        setFailure(companyFailure(error).record);
        setLoading(false);
      }
    }
  }, [purpose, blocked, selectedId, query, scope, session, repository]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (!purpose || blocked) return;
    let cancelled = false;
    const isCancelled = () => cancelled;
    let validating = false;
    const refresh = async () => {
      if (cancelled || validating || submitting.current) return;
      validating = true;
      const ticket = session.ticket();
      try {
        const value = await scope.run<Company | CompanyPage>(
          companyQueryKey(session, purpose, "rights", { selectedId }),
          (signal) =>
            selectedId
              ? repository.get(purpose, selectedId, signal)
              : repository.list(
                  purpose,
                  query.q,
                  query.archived,
                  query.after,
                  signal,
                ),
        );
        if (isCancelled() || !value || !session.isCurrent(ticket)) return;
        if ("id" in value) {
          setCompany(value);
          const editing = editorRef.current;
          if (
            editing?.kind === "edit" &&
            editing.base &&
            value.revision !== editing.base.revision
          )
            setConflict(value);
        }
      } catch (error) {
        if (!isCancelled() && session.isCurrent(ticket)) {
          setFailure(companyFailure(error).record);
          setPage(null);
          setCompany(null);
        }
      } finally {
        validating = false;
      }
    };
    const timer = setInterval(() => {
      void refresh();
    }, access.configuration.company_ui.session_recheck_ms);
    const focus = () => {
      void refresh();
    };
    window.addEventListener("focus", focus);
    return () => {
      cancelled = true;
      clearInterval(timer);
      window.removeEventListener("focus", focus);
    };
  }, [purpose, blocked, selectedId, query, access, session, repository, scope]);

  function closeEditor() {
    if (submitting.current || pending) return;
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
  function open(kind: Editor["kind"]) {
    const previous = remembered.get(purpose);
    if (previous && session.isCurrent(previous.ticket)) {
      command.current = previous;
      setDraft(previous.draft);
      setEditor({ kind: previous.kind, base: previous.base });
      setFormError(null);
      setConflict(null);
      setUncertain(!previous.active);
      void submit(false, previous);
      return;
    }
    command.current = null;
    setFormError(null);
    setConflict(null);
    setUncertain(false);
    setSuccess("");
    setDraft(draftOf(kind === "create" ? null : company));
    setEditor({ kind, base: kind === "create" ? null : company });
  }
  async function submit(reapply = false, recovered?: Pending) {
    const editing = recovered
      ? { kind: recovered.kind, base: recovered.base }
      : editor;
    if (!editing || !page || submitting.current || !purpose) return;
    if (!recovered && editing.kind !== "archive" && !draft.name.trim()) return;
    if (conflict && !reapply) return;
    const choice =
      reapply && conflict ? { ...editing, base: conflict } : editing;
    if (reapply) {
      command.current = null;
      setEditor(choice);
      setConflict(null);
    }
    const operation: Pending = recovered ??
      command.current ??
      remembered.get(purpose) ?? {
        kind: choice.kind,
        id: choice.base?.id ?? null,
        revision: choice.base?.revision ?? null,
        key: crypto.randomUUID(),
        base: choice.base,
        draft: structuredClone(draft),
        ticket: session.ticket(),
        active: false,
        completion: null,
        body: {
          purpose_id: purpose,
          name: draft.name,
          office_location: draft.office_location.trim()
            ? draft.office_location
            : null,
          contact_email: draft.contact_email.trim()
            ? draft.contact_email
            : null,
          contact_phone: draft.contact_phone.trim()
            ? draft.contact_phone
            : null,
          recruiter_owner_id: draft.recruiter_owner_id || null,
        },
      };
    command.current = operation;
    remembered.set(purpose, operation);
    submitting.current = true;
    activeMutation.current = operation.key;
    setPending(true);
    setFormError(null);
    const ticket = operation.ticket;
    const isCurrent = () =>
      alive.current &&
      session.isCurrent(ticket) &&
      currentPurpose.current === operation.body.purpose_id &&
      command.current === operation;
    try {
      if (!operation.completion || (!operation.active && !recovered)) {
        operation.active = true;
        // The session transport still bounds time and cancels on logout. Form
        // disposal must not abort a command whose server outcome may be committed.
        const signal = new AbortController().signal;
        operation.completion = (async () => {
          if (operation.kind === "create")
            return repository.create(operation.body, operation.key, signal);
          if (!operation.id || operation.revision === null)
            throw new Error("REVISION_REQUIRED");
          if (operation.kind === "archive")
            return repository.archive(
              operation.id,
              { purpose_id: purpose, expected_revision: operation.revision },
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
      const outcome = await operation.completion;
      if (!isCurrent()) return;
      if (!outcome.ok) throw outcome.error;
      const result = outcome.value;
      remembered.delete(purpose);
      confirmed(result, operation.kind);
    } catch (error) {
      if (!isCurrent()) return;
      const failure = companyFailure(error);
      setFormError(failure.record);
      if (
        failure.status === 409 &&
        failure.record.code === "COMPANY_REVISION_CONFLICT" &&
        operation.id
      ) {
        const companyId = operation.id;
        try {
          const current = await mutations.run(
            companyQueryKey(session, purpose, "conflict", { id: operation.id }),
            (signal) => repository.get(purpose, companyId, signal),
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
        if (remembered.get(purpose) === operation) remembered.delete(purpose);
      } else if (failure.status === 0 || failure.status === 503) {
        setUncertain(true);
      } else {
        command.current = null;
        remembered.delete(purpose);
      }
    } finally {
      if (
        alive.current &&
        session.isCurrent(ticket) &&
        currentPurpose.current === purpose &&
        activeMutation.current === operation.key
      ) {
        activeMutation.current = null;
        submitting.current = false;
        setPending(false);
      }
    }
  }
  function confirmed(result: CompanyCommand, kind: Editor["kind"]) {
    successTarget.current = result.company.id;
    command.current = null;
    setUncertain(false);
    setEditor(null);
    setConflict(null);
    setCompany(result.company);
    setSuccess(
      kind === "create"
        ? "Đã tạo công ty."
        : kind === "archive"
          ? "Đã lưu trữ công ty."
          : "Đã cập nhật công ty.",
    );
    setSuggestions(result.duplicate_suggestions);
    if (selectedId !== result.company.id) onSelect(result.company.id);
    else setQuery((previous) => ({ ...previous, serial: previous.serial + 1 }));
  }
  async function moreOwners() {
    if (!ownerAfter || !page || owners.length >= page.constraints.max_page_size)
      return;
    try {
      const result = await scope.run(
        companyQueryKey(session, purpose, "owners", { after: ownerAfter }),
        (signal) => repository.owners(purpose, ownerAfter, signal),
      );
      if (result && alive.current) {
        setOwners((previous) =>
          [...previous, ...result.items].slice(
            0,
            page.constraints.max_page_size,
          ),
        );
        setOwnerAfter(result.next_after);
      }
    } catch (error) {
      if (alive.current) setFailure(companyFailure(error).record);
    }
  }

  if (blocked)
    return (
      <StateNotice kind="error" title="Kết nối gián đoạn">
        Chưa thể xác nhận quyền hiện tại.{" "}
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
          <h1 ref={header} tabIndex={-1}>
            {selectedId ? "Chi tiết công ty" : "Công ty"}
          </h1>
          <p>Thông tin khách hàng và người phụ trách trong cơ quan hiện tại.</p>
        </div>
        {page && !selectedId && (
          <Button
            appearance="primary"
            onClick={() => {
              open("create");
            }}
          >
            Thêm công ty
          </Button>
        )}
      </section>
      <div className="company-scope">
        <Field label="Mục đích được cấp" className="cv-field">
          <Select
            aria-label="Mục đích được cấp"
            value={purpose}
            onChange={(_, data) => {
              if (purpose && purpose !== data.value) onSelect(null);
              setPurpose(data.value);
              setQuery({ q: "", archived: false, after: null, serial: 0 });
            }}
          >
            <option value="">Chọn mục đích để làm việc</option>
            {purposes.map((item) => (
              <option key={item.id} value={item.id}>
                {item.version}
              </option>
            ))}
          </Select>
        </Field>
        {purposeAfter && purposes.length < purposeLimit && (
          <Button
            onClick={() => {
              void loadPurposes(purposeAfter);
            }}
          >
            Thêm mục đích
          </Button>
        )}
      </div>
      {!editor && purpose && remembered.has(purpose) && (
        <StateNotice kind="info" title="Có thao tác chưa đối soát">
          Tiếp tục thao tác đã gửi để xác nhận kết quả bằng cùng khóa.
          <Button
            onClick={() => {
              open("create");
            }}
          >
            Tiếp tục thao tác
          </Button>
        </StateNotice>
      )}
      {success && <StateNotice kind="success" title={success} />}
      {suggestions.length > 0 && (
        <StateNotice kind="info" title="Có công ty trùng tên">
          Các bản ghi vẫn tách riêng. Xem lại:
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
              void load();
            }}
          >
            Tải lại
          </Button>
        </StateNotice>
      )}
      {!purpose ? (
        loading ? (
          <StateNotice kind="loading" title="Đang đọc quyền hiện tại…" />
        ) : (
          <StateNotice
            kind="empty"
            title={
              purposes.length
                ? "Chọn mục đích đã được cấp"
                : "Chưa có mục đích được cấp"
            }
          >
            {purposes.length
              ? "Danh sách công ty sẽ tải sau khi bạn chọn."
              : "Liên hệ quản trị viên để được cấp quyền làm việc."}
          </StateNotice>
        )
      ) : (
        <>
          {selectedId ? (
            <>
              <Button
                onClick={() => {
                  onSelect(null);
                }}
              >
                Về danh sách
              </Button>
              {company && (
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
                    <StateNotice kind="info" title="Bản ghi đã lưu trữ">
                      Liên kết chi tiết vẫn đọc được khi bạn có quyền. Lưu trữ
                      không xóa lịch sử.
                    </StateNotice>
                  ) : (
                    <div className="company-actions">
                      <Button
                        appearance="primary"
                        onClick={() => {
                          open("edit");
                        }}
                      >
                        Sửa công ty
                      </Button>
                      <Button
                        onClick={() => {
                          open("archive");
                        }}
                      >
                        Lưu trữ công ty
                      </Button>
                    </div>
                  )}
                </article>
              )}
              {company && purpose && (
                <PositionWorkspace
                  key={purpose + "/" + company.id}
                  session={session}
                  purpose={purpose}
                  companyId={company.id}
                  archived={company.archived_at !== null}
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
                      ? "Đổi từ khóa hoặc phạm vi lưu trữ."
                      : "Thêm công ty để bắt đầu làm việc."}
                  </StateNotice>
                ))}
              {page && (
                <div className="company-pagination">
                  <span>{page.items.length} bản ghi trong trang</span>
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
      {editor && page && (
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
