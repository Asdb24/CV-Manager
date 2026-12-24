import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { MemorySessionState } from "@cv/api-client/session";
import { UiStateNotice } from "@cv/ui";
import { Button } from "@cv/ui/components/ui/button";
import { Input } from "@cv/ui/components/ui/input";
import { Label } from "@cv/ui/components/ui/label";
import type { CandidateFailure, CandidateMetadata } from "../candidates/client";
import { CandidateDialog } from "../candidates/dialog";
import {
  batchCandidateConsent,
  candidateDraft,
  type CandidateDraft,
} from "../candidates/draft";
import { CandidatePolicyFields } from "../candidates/policy-fields";
import { neighbourAfterRemoval } from "../focus";
import { formatLocalMinute } from "../format";
import {
  createRun,
  findDuplicates,
  intakeLimits,
  previewPdf,
  type IntakePreview,
} from "./client";
import { ConfirmTable } from "./confirm-table";
import { DiscardBatch } from "./discard-batch";
import { FileDrop, type ReadingState } from "./file-drop";
import {
  batchConflicts,
  DraftRows,
  draftRow,
  fileProblem,
  rowChecking,
  rowProblem,
  RUN_TITLE_CHARACTERS,
  startNote,
  withPerson,
  withReused,
  type DraftRow,
  type RowControl,
  type RowProblem,
} from "./matching";
import { IntakeError, intakeRow, refusesFile } from "./orchestrator";
import { startIntake } from "./store";

function personOf(preview: IntakePreview | null) {
  const first = (kind: "email" | "phone") =>
    preview?.contacts.find((item) => item.kind === kind)?.value ?? "";
  return {
    display_name: preview?.display_name ?? "",
    email: first("email"),
    phone: first("phone"),
  };
}

const isPdf = (file: File) =>
  file.type === "application/pdf" ||
  file.name.toLocaleLowerCase("en").endsWith(".pdf");

const failureText = (error: unknown, fallback: string) =>
  error instanceof IntakeError ? error.message : fallback;

const cssEscape = (value: string) =>
  typeof CSS !== "undefined" && typeof CSS.escape === "function"
    ? CSS.escape(value)
    : value.replace(/["\\]/gu, "\\$&");

function draftRowIdOf(target: EventTarget | null): string | null {
  const host =
    typeof Element !== "undefined"
      ? target instanceof Element
        ? target
        : null
      : typeof HTMLElement !== "undefined" && target instanceof HTMLElement
        ? target
        : null;
  return (
    host?.closest("[data-draft-row]")?.getAttribute("data-draft-row") ?? null
  );
}

type FocusRequest =
  | { kind: "remove"; id: string | null }
  | { kind: "control"; rowId: string; control: RowControl };

/**
 * Drop many CVs into one position: each is read in memory to prefill a row,
 * staff confirm the rows and one consent block for the batch, then a queue
 * files them one by one and the board opens.
 */
export function IntakeDialog({
  session,
  positionId,
  positionTitle,
  progressIntervalMs,
  syntheticAttestation,
  onClose,
  onStarted,
}: {
  session: MemorySessionState;
  positionId: string;
  positionTitle: string;
  progressIntervalMs: number;
  syntheticAttestation: boolean;
  onClose: () => void;
  onStarted: (runId: string) => void;
}) {
  const titleInputId = useId();
  const titleHintId = useId();
  const [title, setTitle] = useState(
    () => `Lô ${formatLocalMinute(new Date())}`,
  );
  const [rows, setRows] = useState<readonly DraftRow[]>([]);
  const [drafts] = useState(() => new DraftRows(setRows));
  const [reading, setReading] = useState<ReadingState | null>(null);
  const [starting, setStarting] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [metadata, setMetadata] = useState<CandidateMetadata | null>(null);
  const [draft, setDraft] = useState<CandidateDraft>(() =>
    candidateDraft(null),
  );
  const [consentFailure, setConsentFailure] = useState<CandidateFailure | null>(
    null,
  );
  const [policiesPending, setPoliciesPending] = useState(false);
  const [reveal, setReveal] = useState<Readonly<{
    id: string;
    seq: number;
  }> | null>(null);
  const [titleLocked, setTitleLocked] = useState(false);
  const runKey = useRef(crypto.randomUUID());
  const maxBytes = useRef<number | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const consentBlock = useRef<HTMLDivElement>(null);
  const removedIds = useRef(new Set<string>());
  const nextFocus = useRef<FocusRequest | null>(null);
  const readingRef = useRef(false);
  // Defer regrouping during pointerdown so buttons never shift before click.
  const pointerDown = useRef(false);
  const pendingHold = useRef<string | null | undefined>(undefined);
  const flushTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  function clearPendingHold() {
    pendingHold.current = undefined;
    if (flushTimer.current !== null) {
      clearTimeout(flushTimer.current);
      flushTimer.current = null;
    }
  }

  useEffect(() => {
    const release = () => {
      if (!pointerDown.current) return;
      pointerDown.current = false;
      if (pendingHold.current === undefined) return;
      if (flushTimer.current !== null) clearTimeout(flushTimer.current);
      flushTimer.current = setTimeout(() => {
        flushTimer.current = null;
        if (pendingHold.current === undefined) return;
        const nextId = pendingHold.current;
        pendingHold.current = undefined;
        drafts.hold(nextId);
      }, 0);
    };
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);
    return () => {
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", release);
      clearPendingHold();
    };
  }, [drafts]);

  useEffect(() => {
    const request = nextFocus.current;
    if (!request) return;
    nextFocus.current = null;
    const scope = formRef.current;
    if (!scope) return;
    const selector =
      request.kind === "control"
        ? `[data-draft-row="${cssEscape(request.rowId)}"] [data-row-control="${request.control}"]`
        : request.id !== null
          ? `[data-draft-row="${cssEscape(request.id)}"] [data-row-control="remove"]`
          : null;
    const fallback =
      request.kind === "remove"
        ? (scope.querySelector<HTMLElement>("[data-ready-toggle]") ??
          scope.querySelector<HTMLElement>("[data-choose-files]"))
        : null;
    (
      (selector ? scope.querySelector<HTMLElement>(selector) : null) ?? fallback
    )?.focus();
  }, [reveal, rows]);

  const alive = useRef(new AbortController());
  useEffect(() => {
    const controller = new AbortController();
    alive.current = controller;
    void loadPolicies(null, controller.signal);
    return () => {
      controller.abort();
    };
  }, []);

  async function loadPolicies(
    previous: CandidateMetadata | null,
    signal: AbortSignal,
  ) {
    setPoliciesPending(true);
    try {
      const after = previous?.next_after ?? null;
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
      const incoming = new Set(page.policies.map((item) => item.id));
      const merged: CandidateMetadata = previous
        ? {
            ...page,
            policies: [
              ...previous.policies.filter((item) => !incoming.has(item.id)),
              ...page.policies,
            ],
          }
        : page;
      setMetadata(merged);
      if (previous === null) setDraft(candidateDraft(null, merged));
    } catch {
      if (!signal.aborted)
        setMessage("Chưa đọc được chính sách ứng viên. Kiểm tra kết nối.");
    } finally {
      if (!signal.aborted) setPoliciesPending(false);
    }
  }

  async function recheckRows(ids: readonly string[]) {
    const started = drafts.beginChecks(ids);
    if (started.length === 0) return;
    const signal = alive.current.signal;
    const closed = () => signal.aborted;
    const limit = metadata?.constraints.search_characters ?? 120;
    for (const item of started) {
      if (
        closed() ||
        removedIds.current.has(item.id) ||
        !drafts.newest(item.id, item.token)
      )
        continue;
      let matches: DraftRow["matches"] = null;
      try {
        matches = await findDuplicates(session, item.person, limit, signal);
      } catch (error) {
        if (closed() || !drafts.newest(item.id, item.token)) continue;
        setMessage(
          failureText(error, "Chưa kiểm tra được ứng viên trùng. Thử lại sau."),
        );
      }
      if (closed()) return;
      drafts.endCheck(item.id, item.token, matches);
    }
  }

  async function readFiles(files: readonly File[]) {
    if (readingRef.current) {
      setMessage(
        "Đang đọc các tệp vừa thả. Thả lại các tệp này sau khi đọc xong.",
      );
      return;
    }
    readingRef.current = true;
    const signal = alive.current.signal;
    const added: DraftRow[] = [];
    try {
      setMessage("");
      const pdfs = files.filter((file) => isPdf(file) && file.size > 0);
      const skipped = files.length - pdfs.length;
      const skippedNote =
        skipped > 0
          ? `Bỏ qua ${String(skipped)} tệp rỗng hoặc không phải PDF.`
          : "";
      if (pdfs.length === 0) {
        setMessage(skippedNote || "Chọn ít nhất một tệp PDF.");
        return;
      }
      setReading({ done: 0, total: pdfs.length, name: pdfs[0]?.name ?? "" });
      try {
        maxBytes.current ??= await intakeLimits(session, signal);
      } catch (error) {
        if (!signal.aborted)
          setMessage(
            failureText(error, "Chưa đọc được giới hạn tệp. Thả lại các tệp."),
          );
        return;
      }
      const limit = maxBytes.current;
      for (let index = 0; index < pdfs.length; index += 1) {
        const file = pdfs[index];
        if (!file) continue;
        setReading({ done: index, total: pdfs.length, name: file.name });
        let readPreview: IntakePreview | null = null;
        let note: string | null = null;
        let blocked = fileProblem(file, limit);
        if (blocked === null) {
          try {
            readPreview = await previewPdf(session, file, signal);
          } catch (error) {
            if (signal.aborted) return;
            if (error instanceof IntakeError && refusesFile(error.code))
              blocked = error.message;
            else
              note = failureText(
                error,
                "Chưa đọc được CV để điền sẵn. Hãy nhập thông tin bằng tay.",
              );
          }
        }
        if (signal.aborted) return;
        added.push(
          draftRow(
            crypto.randomUUID(),
            file,
            personOf(readPreview),
            note,
            blocked,
          ),
        );
      }
      drafts.update((list) => [...list, ...added]);
      setMessage(skippedNote);
    } finally {
      readingRef.current = false;
      setReading(null);
    }
    if (added.length > 0) await recheckRows(added.map((row) => row.id));
  }

  function handleRemove(id: string) {
    removedIds.current.add(id);
    const current = drafts.rows();
    const group = current.find((item) => item.id === id)?.group ?? "fix";
    const groupIds = current
      .filter((item) => item.group === group)
      .map((item) => item.id);
    nextFocus.current = {
      kind: "remove",
      id: neighbourAfterRemoval(groupIds, id),
    };
    drafts.update((list) => list.filter((item) => item.id !== id));
  }

  function requestClose() {
    if (starting || discardOpen) return;
    if (drafts.rows().length > 0 || readingRef.current) setDiscardOpen(true);
    else onClose();
  }

  function discard() {
    setDiscardOpen(false);
    alive.current.abort();
    onClose();
  }

  async function start() {
    if (readingRef.current || starting || !metadata) return;
    if (drafts.rows().length === 0) return;
    clearPendingHold();
    drafts.hold(null);

    const recheckIds = drafts
      .rows()
      .filter(
        (row) =>
          row.blocked === null &&
          (row.check === "stale" || row.check === "failed"),
      )
      .map((row) => row.id);
    if (recheckIds.length > 0) void recheckRows(recheckIds);

    const latest = drafts.rows();
    const conflicts = batchConflicts(latest);
    let blocking: { row: DraftRow; problem: RowProblem } | null = null;
    for (const row of latest) {
      const problem = rowProblem(row, conflicts.get(row.id) ?? null);
      if (problem !== null) {
        blocking = { row, problem };
        break;
      }
    }
    if (blocking) {
      setMessage(`${blocking.row.file.name}: ${blocking.problem.text}`);
      nextFocus.current = {
        kind: "control",
        rowId: blocking.row.id,
        control: blocking.problem.at,
      };
      setReveal((prev) => ({
        id: blocking.row.id,
        seq: (prev?.seq ?? 0) + 1,
      }));
      return;
    }

    const checkingCount = latest.filter(rowChecking).length;
    if (checkingCount > 0) {
      setMessage(
        `Đang kiểm tra trùng ${String(checkingCount)} CV. Bấm Bắt đầu lại khi kiểm tra xong.`,
      );
      return;
    }

    const consent = batchCandidateConsent(
      draft,
      metadata,
      syntheticAttestation,
    );
    if (!consent.ok) {
      setConsentFailure(consent.failure);
      setMessage(consent.message);
      consentBlock.current?.focus();
      return;
    }

    setStarting(true);
    setConsentFailure(null);
    setMessage("");
    try {
      const run = await createRun(session, positionId, title, runKey.current);
      const queued = latest.map((row) => {
        const hit = row.matches?.find((match) => match.id === row.choice);
        const ref = hit
          ? { id: hit.id, revision: hit.revision, scope: hit.scope_id }
          : null;
        return intakeRow(row.id, row.file, row.person, ref, () =>
          crypto.randomUUID(),
        );
      });
      startIntake(
        session,
        {
          runId: run.id,
          positionId,
          candidate: consent.candidate,
          progressIntervalMs,
        },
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
      setStarting(false);
    }
  }

  const footerNote = useMemo(() => {
    if (rows.length === 0) return "";
    const conflicts = batchConflicts(rows);
    let fix = 0;
    let checking = 0;
    for (const row of rows) {
      if (rowProblem(row, conflicts.get(row.id) ?? null) !== null) fix += 1;
      else if (rowChecking(row)) checking += 1;
    }
    return startNote({ fix, checking });
  }, [rows]);

  return (
    <>
      <CandidateDialog
        title={`Sàng lọc lô · ${positionTitle}`}
        size="wide"
        pending={starting || discardOpen}
        onClose={requestClose}
      >
        <form
          ref={formRef}
          className="grid min-w-0 gap-4"
          aria-label="Sàng lọc lô"
          autoComplete="off"
          onPointerDownCapture={() => {
            pointerDown.current = true;
          }}
          onFocus={(event) => {
            const nextId = draftRowIdOf(event.target);
            if (pointerDown.current) {
              pendingHold.current = nextId;
              return;
            }
            clearPendingHold();
            drafts.hold(nextId);
          }}
          onSubmit={(event) => {
            event.preventDefault();
            void start();
          }}
        >
          <fieldset
            disabled={starting}
            className="grid min-w-0 gap-3 rounded-[var(--radius-card,0.75rem)] border border-border bg-muted/20 p-4"
          >
            <legend className="px-1.5 text-sm font-semibold text-foreground">
              CV của lô
            </legend>
            <div className="flex min-w-0 flex-col gap-1.5">
              <Label htmlFor={titleInputId}>
                Tên lượt sàng lọc{" "}
                <span className="text-destructive" aria-hidden="true">
                  *
                </span>
              </Label>
              <Input
                id={titleInputId}
                aria-label="Tên lượt sàng lọc"
                required
                value={title}
                disabled={titleLocked}
                maxLength={RUN_TITLE_CHARACTERS}
                aria-describedby={titleLocked ? titleHintId : undefined}
                onChange={(event) => {
                  setTitle(event.target.value);
                }}
              />
              {titleLocked && (
                <p
                  id={titleHintId}
                  className="m-0 text-xs text-muted-foreground"
                >
                  Giữ nguyên tên để bấm Bắt đầu lại không mở thêm một lượt.
                </p>
              )}
            </div>
            <FileDrop
              reading={reading}
              disabled={reading !== null || starting}
              onFiles={(files) => {
                void readFiles(files);
              }}
            />
          </fieldset>

          <div
            ref={consentBlock}
            role="group"
            aria-label="Nguồn, chính sách và đồng ý của lô"
            tabIndex={-1}
            data-batch-consent=""
            className="grid min-w-0 gap-4 outline-none focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {metadata ? (
              <CandidatePolicyFields
                draft={draft}
                onChange={(next) => {
                  setDraft(next);
                  if (consentFailure !== null) setConsentFailure(null);
                }}
                metadata={metadata}
                syntheticAttestation={syntheticAttestation}
                busy={starting}
                failure={consentFailure}
                onPoliciesMore={() => {
                  void loadPolicies(metadata, alive.current.signal);
                }}
                policiesPending={policiesPending}
              />
            ) : (
              <p role="status" className="m-0 text-sm text-muted-foreground">
                Đang tải chính sách ứng viên…
              </p>
            )}
            <p className="m-0 text-xs text-muted-foreground">
              Nguồn, chính sách và sự đồng ý trên áp dụng cho từng ứng viên mới
              của lô; mỗi ứng viên vẫn được ghi nhận đồng ý riêng.
            </p>
          </div>

          {rows.length > 0 && (
            <ConfirmTable
              rows={rows}
              disabled={starting}
              reveal={reveal}
              onPerson={(id, person) => {
                drafts.update((list) =>
                  list.map((item) =>
                    item.id === id ? withPerson(item, person) : item,
                  ),
                );
              }}
              onChoice={(id, choice) => {
                drafts.update((list) =>
                  list.map((item) =>
                    item.id === id ? { ...item, choice } : item,
                  ),
                );
              }}
              onRecheck={(id) => {
                void recheckRows([id]);
              }}
              onReuseAll={() => {
                drafts.update(withReused);
              }}
              onRemove={handleRemove}
            />
          )}

          <div className="sticky -bottom-6 -mx-6 -mb-6 z-10 grid gap-3 border-t border-border bg-popover px-6 py-4">
            {message && (
              <UiStateNotice kind="error" className="my-0" title={message} />
            )}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p role="status" className="m-0 text-sm text-muted-foreground">
                {footerNote}
              </p>
              <div className="flex flex-wrap items-center justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={starting}
                  onClick={requestClose}
                >
                  Đóng
                </Button>
                <Button
                  type="submit"
                  variant="default"
                  disabled={
                    reading !== null ||
                    starting ||
                    rows.length === 0 ||
                    !metadata
                  }
                >
                  {starting
                    ? "Đang mở lượt…"
                    : `Bắt đầu nạp ${String(rows.length)} CV`}
                </Button>
              </div>
            </div>
          </div>
        </form>
      </CandidateDialog>
      <DiscardBatch
        count={rows.length + (reading?.total ?? 0)}
        open={discardOpen}
        onStay={() => {
          setDiscardOpen(false);
        }}
        onDiscard={discard}
      />
    </>
  );
}
