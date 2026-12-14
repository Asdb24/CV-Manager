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
import { neighbourAfterRemoval } from "../focus";
import { formatDate, localDateOf } from "../format";
import {
  createRun,
  findDuplicates,
  intakeLimits,
  previewPdf,
  type IntakePreview,
} from "./client";
import { ConfirmTable } from "./confirm-table";
import {
  batchConflicts,
  DraftRows,
  draftRow,
  fileProblem,
  refusesFile,
  rowProblem,
  withPerson,
  type DraftRow,
} from "./matching";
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

const PREVIEW_BUSY_TRIES = 40;
const PREVIEW_BUSY_WAIT_MS = 1500;

const wait = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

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
    () => `Lô ${formatDate(localDateOf(new Date()))}`,
  );
  const [rows, setRows] = useState<readonly DraftRow[]>([]);
  // The rows as last set, read by checks that started before a later render.
  const [drafts] = useState(() => new DraftRows(setRows));
  const updateRows = (
    change: (rows: readonly DraftRow[]) => readonly DraftRow[],
  ) => {
    drafts.update(change);
  };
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
  const maxBytes = useRef<number | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  // Where focus goes once a removed row has left the table: the next row's "Bỏ", else the
  // previous row's, else (null) the file button; undefined when no row was just removed.
  const afterRemoval = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    const next = afterRemoval.current;
    if (next === undefined) return;
    afterRemoval.current = undefined;
    picker.current
      ?.closest("dialog")
      ?.querySelector<HTMLElement>(
        next === null
          ? "[data-choose-files]"
          : `[data-remove-row="${CSS.escape(next)}"]`,
      )
      ?.focus();
  }, [rows]);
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

  /** Check the row's current email and phone, read by id when the check starts.
   * Only the newest check of a row may set its matches; a failed check leaves it
   * unchecked, never "no duplicates". */
  async function checkDuplicates(id: string) {
    const started = drafts.beginCheck(id);
    if (!started) return;
    const signal = alive.current.signal;
    let matches: DraftRow["matches"] = null;
    try {
      matches = await findDuplicates(
        session,
        started.person,
        metadata?.constraints.search_characters ?? 120,
        signal,
      );
    } catch (error) {
      if (signal.aborted || !drafts.newest(id, started.token)) return;
      setMessage(
        failureText(error, "Chưa kiểm tra được ứng viên trùng. Thử lại sau."),
      );
    }
    if (signal.aborted) return;
    drafts.endCheck(id, started.token, matches);
  }

  /** The preview shares the PDF slot with uploads and answers busy at once:
   * wait and ask again rather than give up on the file. */
  async function preview(file: File, signal: AbortSignal) {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await previewPdf(session, file, signal);
      } catch (error) {
        if (
          !(error instanceof IntakeError) ||
          error.code !== "PDF_UPLOAD_BUSY" ||
          attempt >= PREVIEW_BUSY_TRIES ||
          signal.aborted
        )
          throw error;
        await wait(PREVIEW_BUSY_WAIT_MS);
      }
    }
  }

  /** One drop at a time: a second drop while the first still reads would see
   * the same room and let the batch pass its limit. */
  const reading = useRef(false);
  async function readFiles(files: File[]) {
    if (reading.current) {
      // Never drop files silently: the drop zone is disabled while reading,
      // so this only answers a drop that arrives in the same moment.
      setMessage(
        "Đang đọc các tệp vừa thả. Thả lại các tệp này sau khi đọc xong.",
      );
      return;
    }
    reading.current = true;
    setPhase("reading");
    let added: readonly DraftRow[] = [];
    try {
      added = await readDropped(files);
    } finally {
      // The rows are in the table now, so the next drop counts them: release
      // before the duplicate checks, which can take a while.
      reading.current = false;
      setPhase((phase) => (phase === "reading" ? "confirm" : phase));
    }
    for (const row of added) await checkDuplicates(row.id);
  }

  /** Read the dropped files into rows; returns the rows it added. */
  async function readDropped(files: File[]): Promise<readonly DraftRow[]> {
    const signal = alive.current.signal;
    setMessage("");
    // An empty file can never be stored: drop it like the CV upload list does.
    const pdfs = files.filter((file) => isPdf(file) && file.size > 0);
    try {
      maxBytes.current ??= await intakeLimits(session, signal);
    } catch (error) {
      if (signal.aborted) return [];
      setMessage(
        failureText(error, "Chưa đọc được giới hạn tệp. Thả lại các tệp."),
      );
      return [];
    }
    const limit = maxBytes.current;
    const skipped = files.length - pdfs.length;
    const room = Math.max(maxFiles - drafts.rows().length, 0);
    const taken = pdfs.slice(0, room);
    const notes: string[] = [];
    if (skipped > 0)
      notes.push(`Bỏ qua ${String(skipped)} tệp rỗng hoặc không phải PDF.`);
    if (pdfs.length > room)
      notes.push(
        `Một lô nhận tối đa ${String(maxFiles)} CV; bỏ qua ${String(pdfs.length - room)} tệp.`,
      );
    if (taken.length === 0) {
      setMessage(notes.join(" ") || "Chọn ít nhất một tệp PDF.");
      return [];
    }
    setPhase("reading");
    setRead(0);
    const added: DraftRow[] = [];
    for (const file of taken) {
      let read: IntakePreview | null = null;
      let note: string | null = null;
      // The upload refuses this file however the preview goes: block it first.
      let blocked = fileProblem(file, limit);
      if (blocked === null)
        try {
          read = await preview(file, signal);
        } catch (error) {
          if (signal.aborted) return [];
          // A refusal of the bytes blocks the row; anything else only means the
          // fields could not be prefilled, and the file can still be stored.
          if (error instanceof IntakeError && refusesFile(error.code))
            blocked = error.message;
          else
            note = failureText(
              error,
              "Chưa đọc được CV để điền sẵn. Hãy nhập thông tin bằng tay.",
            );
        }
      if (signal.aborted) return [];
      added.push(
        draftRow(crypto.randomUUID(), file, personOf(read), note, blocked),
      );
      setRead((value) => value + 1);
    }
    updateRows((list) => [...list, ...added]);
    setMessage(notes.join(" "));
    return added;
  }

  async function start() {
    const latest = drafts.rows();
    const conflicts = batchConflicts(latest);
    const problem = (row: DraftRow) =>
      rowProblem(row, conflicts.get(row.id) ?? null);
    const blocking = latest.find((row) => problem(row) !== null);
    if (blocking) {
      setMessage(`${blocking.file.name}: ${problem(blocking) ?? ""}`);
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
      const queued = latest.map((row) => {
        const existing = row.matches?.find((match) => match.id === row.choice);
        return intakeRow(
          row.id,
          row.file,
          row.person,
          existing
            ? {
                id: existing.id,
                revision: existing.revision,
                scope: existing.scope_id,
              }
            : null,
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
            {/* The native picker shows the browser's English text: hide it and
                open it from a Vietnamese button. The input keeps its label. */}
            <input
              ref={picker}
              className="sr-only"
              tabIndex={-1}
              type="file"
              aria-label="Chọn tệp CV dạng PDF"
              accept="application/pdf,.pdf"
              multiple
              disabled={busy}
              onChange={(event) => {
                const files = [...(event.target.files ?? [])];
                event.target.value = "";
                void readFiles(files);
              }}
            />
            <Button
              data-choose-files
              disabled={busy}
              onClick={() => {
                picker.current?.click();
              }}
            >
              Chọn tệp CV dạng PDF
            </Button>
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
            onPerson={(id, person) => {
              updateRows((list) =>
                list.map((item) =>
                  item.id === id ? withPerson(item, person) : item,
                ),
              );
            }}
            onChoice={(id, choice) => {
              updateRows((list) =>
                list.map((item) =>
                  item.id === id ? { ...item, choice } : item,
                ),
              );
            }}
            onRecheck={(id) => void checkDuplicates(id)}
            onRemove={(id) => {
              // The pressed "Bỏ" leaves with its row: focus moves on, not to the page.
              afterRemoval.current = neighbourAfterRemoval(
                rows.map((item) => item.id),
                id,
              );
              updateRows((list) => list.filter((item) => item.id !== id));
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
