import { useEffect, useRef, useState } from "react";
import type { MemorySessionState } from "@cv/api-client/session";
import { Button, Field, Input, StateNotice } from "@cv/ui";
import type { CandidateMetadata } from "../candidates/client";
import { CandidateDialog } from "../candidates/dialog";
import {
  CandidatePolicyFields,
  candidateBody,
  candidateDraft,
  missingChoices,
  type CandidateDraft,
} from "../candidates/form";
import { formatDate } from "../format";
import {
  createRun,
  findDuplicates,
  previewPdf,
  type IntakePreview,
} from "./client";
import { ConfirmTable, rowProblem, type DraftRow } from "./confirm-table";
import { IntakeError, intakeRow } from "./orchestrator";
import { startIntake } from "./store";

type Phase = "pick" | "reading" | "confirm" | "starting";

function personOf(preview: IntakePreview | null) {
  const first = (kind: "email" | "phone") =>
    preview?.contacts.find((item) => item.kind === kind)?.value ?? "";
  return {
    display_name: preview?.display_name ?? "",
    email: first("email"),
    phone: first("phone"),
  };
}

function isPdf(file: File): boolean {
  return (
    file.type === "application/pdf" ||
    file.name.toLocaleLowerCase("en").endsWith(".pdf")
  );
}

function failureText(error: unknown, fallback: string): string {
  return error instanceof IntakeError ? error.message : fallback;
}

/**
 * Drop many CVs into one position: each is read in memory to prefill a row,
 * staff confirm the rows and one consent block for the batch, then a queue
 * files them one by one and the board opens.
 */
export function IntakeDialog({
  session,
  positionId,
  positionTitle,
  maxFiles,
  progressIntervalMs,
  syntheticAttestation,
  onClose,
  onStarted,
}: {
  session: MemorySessionState;
  positionId: string;
  positionTitle: string;
  maxFiles: number;
  progressIntervalMs: number;
  syntheticAttestation: boolean;
  onClose: () => void;
  onStarted: (runId: string) => void;
}) {
  const [phase, setPhase] = useState<Phase>("pick");
  const [title, setTitle] = useState(
    () => `Lô ${formatDate(new Date().toISOString())}`,
  );
  const [rows, setRows] = useState<DraftRow[]>([]);
  const [read, setRead] = useState(0);
  const [over, setOver] = useState(false);
  const [message, setMessage] = useState("");
  const [metadata, setMetadata] = useState<CandidateMetadata | null>(null);
  const [draft, setDraft] = useState<CandidateDraft>(() =>
    candidateDraft(null),
  );
  const [policiesPending, setPoliciesPending] = useState(false);
  // One key for the run, so a retried start never opens a second run.
  const runKey = useRef(crypto.randomUUID());
  // After a start whose outcome is unknown the title must stay as sent, so the
  // retry with the same key returns that run instead of a conflict.
  const [titleLocked, setTitleLocked] = useState(false);
  const checks = useRef(new Map<string, number>());
  const alive = useRef(new AbortController());
  useEffect(() => {
    const controller = new AbortController();
    alive.current = controller;
    void loadPolicies(null, controller.signal);
    return () => {
      controller.abort();
    };
  }, []);

  async function loadPolicies(after: string | null, signal: AbortSignal) {
    setPoliciesPending(true);
    try {
      const result = await session
        .client()
        .GET("/staff/v1/candidates/metadata", {
          params: { query: after === null ? {} : { after } },
          signal,
        });
      if (signal.aborted) return;
      if (!result.data) {
        setMessage("Chưa đọc được chính sách ứng viên. Đóng rồi mở lại.");
        return;
      }
      const page = result.data;
      setMetadata((previous) => {
        const merged = previous
          ? {
              ...page,
              policies: [
                ...previous.policies.filter(
                  (item) => !page.policies.some((next) => next.id === item.id),
                ),
                ...page.policies,
              ],
            }
          : page;
        if (!previous) setDraft(candidateDraft(null, merged));
        return merged;
      });
    } catch {
      if (!signal.aborted)
        setMessage("Chưa đọc được chính sách ứng viên. Kiểm tra kết nối.");
    } finally {
      if (!signal.aborted) setPoliciesPending(false);
    }
  }

  /** Only the newest check of a row may set its matches; a failed check
   * leaves it unchecked, never "no duplicates". */
  async function checkDuplicates(row: DraftRow) {
    const signal = alive.current.signal;
    const check = (checks.current.get(row.id) ?? 0) + 1;
    checks.current.set(row.id, check);
    const newest = () =>
      !signal.aborted && checks.current.get(row.id) === check;
    setRows((list) =>
      list.map((item) =>
        item.id === row.id
          ? { ...item, matches: null, choice: "", checkFailed: false }
          : item,
      ),
    );
    let matches: DraftRow["matches"] = null;
    try {
      matches = await findDuplicates(session, row.person, signal);
    } catch (error) {
      if (!newest()) return;
      setMessage(
        failureText(error, "Chưa kiểm tra được ứng viên trùng. Thử lại sau."),
      );
    }
    if (!newest()) return;
    setRows((list) =>
      list.map((item) =>
        item.id === row.id
          ? { ...item, matches, checkFailed: matches === null }
          : item,
      ),
    );
  }

  async function readFiles(files: File[]) {
    const signal = alive.current.signal;
    setMessage("");
    const pdfs = files.filter(isPdf);
    const skipped = files.length - pdfs.length;
    const room = Math.max(maxFiles - rows.length, 0);
    const taken = pdfs.slice(0, room);
    const notes: string[] = [];
    if (skipped > 0)
      notes.push(`Bỏ qua ${String(skipped)} tệp không phải PDF.`);
    if (pdfs.length > room)
      notes.push(
        `Một lô nhận tối đa ${String(maxFiles)} CV; bỏ qua ${String(pdfs.length - room)} tệp.`,
      );
    if (taken.length === 0) {
      setMessage(notes.join(" ") || "Chọn ít nhất một tệp PDF.");
      return;
    }
    setPhase("reading");
    setRead(0);
    const added: DraftRow[] = [];
    for (const file of taken) {
      let preview: IntakePreview | null = null;
      let note: string | null = null;
      try {
        preview = await previewPdf(session, file, signal);
      } catch (error) {
        if (signal.aborted) return;
        note = failureText(
          error,
          "Chưa đọc được CV để điền sẵn. Hãy nhập thông tin bằng tay.",
        );
      }
      if (signal.aborted) return;
      added.push({
        id: crypto.randomUUID(),
        file,
        person: personOf(preview),
        matches: null,
        checkFailed: false,
        choice: "",
        note,
      });
      setRead((value) => value + 1);
    }
    setRows((list) => [...list, ...added]);
    setMessage(notes.join(" "));
    setPhase("confirm");
    for (const row of added) await checkDuplicates(row);
  }

  async function start() {
    const blocking = rows.find((row) => rowProblem(row) !== null);
    if (blocking) {
      setMessage(`${blocking.file.name}: ${rowProblem(blocking) ?? ""}`);
      return;
    }
    const missing = missingChoices(draft);
    const shared = candidateBody(
      { ...draft, display_name: "-", email: "-", phone: "" },
      syntheticAttestation,
    );
    if (missing.length > 0 || !shared || !draft.source_description.trim()) {
      setMessage(
        missing[0]?.message ??
          "Chọn loại nguồn, ghi nhận nguồn và xác nhận đồng ý cho cả lô.",
      );
      return;
    }
    const candidate = {
      source_kind: shared.source_kind,
      source_description: shared.source_description,
      source_policy_id: shared.source_policy_id,
      consent_policy_id: shared.consent_policy_id,
      retention_policy_id: shared.retention_policy_id,
      erasure_policy_id: shared.erasure_policy_id,
      resource_policy_id: shared.resource_policy_id,
      consent_expires_at: shared.consent_expires_at,
      consent_confirmed: shared.consent_confirmed,
      synthetic: shared.synthetic,
    };
    setPhase("starting");
    setMessage("");
    try {
      const run = await createRun(session, positionId, title, runKey.current);
      const queued = rows.map((row) => {
        const existing = row.matches?.find((match) => match.id === row.choice);
        return intakeRow(
          row.id,
          row.file,
          row.person,
          existing ? { id: existing.id, revision: existing.revision } : null,
          () => crypto.randomUUID(),
        );
      });
      startIntake(
        session,
        { runId: run.id, positionId, candidate, progressIntervalMs },
        queued,
      );
      onStarted(run.id);
    } catch (error) {
      if (error instanceof IntakeError && error.refused)
        runKey.current = crypto.randomUUID();
      else setTitleLocked(true);
      setMessage(
        failureText(error, "Chưa mở được lượt sàng lọc. Kiểm tra kết nối."),
      );
      setPhase("confirm");
    }
  }

  const busy = phase === "reading" || phase === "starting";
  return (
    <CandidateDialog title={`Sàng lọc lô · ${positionTitle}`} onClose={onClose}>
      <form
        className="candidate-form"
        aria-label="Sàng lọc lô"
        autoComplete="off"
        onSubmit={(event) => {
          event.preventDefault();
          void start();
        }}
      >
        <fieldset disabled={busy}>
          <legend>CV của lô</legend>
          <Field
            label="Tên lượt sàng lọc"
            required
            hint={
              titleLocked
                ? "Giữ nguyên tên để bấm Bắt đầu lại không mở thêm một lượt."
                : null
            }
          >
            <Input
              aria-label="Tên lượt sàng lọc"
              value={title}
              disabled={titleLocked}
              maxLength={120}
              onChange={(_, data) => {
                setTitle(data.value);
              }}
            />
          </Field>
          <div
            className="screening-drop"
            data-over={over}
            onDragOver={(event) => {
              event.preventDefault();
              setOver(true);
            }}
            onDragLeave={() => {
              setOver(false);
            }}
            onDrop={(event) => {
              event.preventDefault();
              setOver(false);
              if (!busy) void readFiles([...event.dataTransfer.files]);
            }}
          >
            <p>
              Thả các tệp PDF vào đây, tối đa {maxFiles} CV mỗi lô. CV chỉ được
              đọc tạm để điền sẵn; chưa lưu gì cho đến khi bạn bấm Bắt đầu.
            </p>
            <label>
              <span className="sr-only">Chọn tệp CV dạng PDF</span>
              <input
                type="file"
                accept="application/pdf,.pdf"
                multiple
                disabled={busy}
                onChange={(event) => {
                  const files = [...(event.target.files ?? [])];
                  event.target.value = "";
                  void readFiles(files);
                }}
              />
            </label>
          </div>
          {phase === "reading" && (
            <p role="status">
              Đang đọc CV {read + 1} trên tổng số tệp đã chọn…
            </p>
          )}
        </fieldset>
        {rows.length > 0 && (
          <ConfirmTable
            rows={rows}
            disabled={busy}
            onChange={(row) => {
              setRows((list) =>
                list.map((item) => (item.id === row.id ? row : item)),
              );
            }}
            onContactEdited={(row) => void checkDuplicates(row)}
            onRemove={(id) => {
              setRows((list) => list.filter((item) => item.id !== id));
            }}
          />
        )}
        {metadata ? (
          <CandidatePolicyFields
            draft={draft}
            onChange={setDraft}
            metadata={metadata}
            syntheticAttestation={syntheticAttestation}
            busy={busy}
            failure={null}
            onPoliciesMore={() =>
              void loadPolicies(metadata.next_after, alive.current.signal)
            }
            policiesPending={policiesPending}
          />
        ) : (
          <p role="status">Đang tải chính sách ứng viên…</p>
        )}
        <p className="screening-muted">
          Nguồn, chính sách và sự đồng ý trên áp dụng cho từng ứng viên mới của
          lô; mỗi ứng viên vẫn được ghi nhận đồng ý riêng.
        </p>
        {message && <StateNotice kind="error" title={message} />}
        <div className="cv-dialog-actions">
          <Button onClick={onClose}>Đóng</Button>
          <Button
            appearance="primary"
            type="submit"
            disabled={busy || rows.length === 0 || !metadata}
          >
            {phase === "starting"
              ? "Đang mở lượt…"
              : `Bắt đầu sàng lọc ${String(rows.length)} CV`}
          </Button>
        </div>
      </form>
    </CandidateDialog>
  );
}
