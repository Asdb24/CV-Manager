import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { MemorySessionState } from "@cv/api-client/session";
import { UiStateNotice } from "@cv/ui";
import { Button } from "@cv/ui/components/ui/button";
import { Input } from "@cv/ui/components/ui/input";
import { Label } from "@cv/ui/components/ui/label";
import type { CandidateFailure, CandidateMetadata } from "../candidates/client";
import { StickyDialogFooter } from "../sticky-dialog-footer";
import { CandidateDialog } from "../candidates/dialog";
import {
  batchCandidateConsent,
  candidateDraft,
  type CandidateDraft,
} from "../candidates/draft";
import { CandidatePolicyFields } from "../candidates/policy-fields";
import { neighbourAfterRemoval } from "../focus";
import { formatDate, formatLocalMinute, localDateOf } from "../format";
import {
  candidateMetadata,
  createRun,
  findDuplicates,
  intakeLimits,
  previewDraftRow,
} from "./client";
import { ConfirmTable } from "./confirm-table";
import { DiscardBatch } from "./discard-batch";
import { FileDrop, type ReadingState } from "./file-drop";
import {
  DraftRows,
  RUN_TITLE_CHARACTERS,
  startNote,
  summarizeDrafts,
  withPerson,
  withReused,
  type DraftRow,
  type RowControl,
} from "./matching";
import { IntakeError, intakeRow } from "./orchestrator";
import { startIntake } from "./store";

const isPdf = (file: File) =>
  file.type === "application/pdf" ||
  file.name.toLocaleLowerCase("en").endsWith(".pdf");

const failureText = (error: unknown, fallback: string) =>
  error instanceof IntakeError ? error.message : fallback;

function draftRowIdOf(target: EventTarget | null): string | null {
  return target instanceof HTMLElement
    ? (target.closest("[data-draft-row]")?.getAttribute("data-draft-row") ??
        null)
    : null;
}

type FocusRequest =
  | { kind: "remove"; id: string | null }
  | { kind: "control"; rowId: string; control: RowControl }
  | { kind: "consent"; field: NonNullable<CandidateFailure["field"]> | null }
  | { kind: "choose" };

/** The batch's shared source and policies, with what the application knows already written. */
function batchDraft(metadata: CandidateMetadata | null): CandidateDraft {
  return {
    ...candidateDraft(null, metadata),
    source_description: `Nạp từ tệp CV ngày ${formatDate(localDateOf(new Date()))}.`,
  };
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
  const [blockingRowId, setBlockingRowId] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [checked, setChecked] = useState(false);
  const [metadata, setMetadata] = useState<CandidateMetadata | null>(null);
  const [draft, setDraft] = useState<CandidateDraft>(() => batchDraft(null));
  const [consentFailure, setConsentFailure] = useState<CandidateFailure | null>(
    null,
  );
  const [policiesPending, setPoliciesPending] = useState(true);
  const [reveal, setReveal] = useState<Readonly<{
    id: string;
    seq: number;
  }> | null>(null);
  const [focusSeq, setFocusSeq] = useState(0);
  const [titleLocked, setTitleLocked] = useState(false);
  const runKey = useRef(crypto.randomUUID());
  const maxBytes = useRef<number | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const consentBlock = useRef<HTMLDivElement>(null);
  const removedIds = useRef(new Set<string>());
  const nextFocus = useRef<FocusRequest | null>(null);
  const readingRef = useRef(false);
  const readAbort = useRef<AbortController | null>(null);
  // Defer regrouping while a pointer is down so buttons never shift before click.
  const unfreezeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  function cancelUnfreeze() {
    if (unfreezeTimer.current !== null) {
      clearTimeout(unfreezeTimer.current);
      unfreezeTimer.current = null;
    }
  }

  useEffect(() => {
    const release = () => {
      cancelUnfreeze();
      unfreezeTimer.current = setTimeout(() => {
        unfreezeTimer.current = null;
        drafts.freeze(false);
      }, 0);
    };
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);
    return () => {
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", release);
      cancelUnfreeze();
      drafts.freeze(false);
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
        ? `[data-draft-row="${request.rowId}"] [data-row-control="${request.control}"]`
        : request.kind === "remove" && request.id !== null
          ? `[data-draft-row="${request.id}"] [data-row-control="remove"]`
          : request.kind === "consent" && request.field !== null
            ? `[data-batch-consent] [data-field="${request.field}"]`
            : request.kind === "choose"
              ? "[data-choose-files]"
              : null;
    const fallback =
      request.kind === "remove"
        ? (scope.querySelector<HTMLElement>("[data-ready-toggle]") ??
          scope.querySelector<HTMLElement>("[data-choose-files]"))
        : request.kind === "consent"
          ? consentBlock.current
          : null;
    const target =
      (selector ? scope.querySelector<HTMLElement>(selector) : null) ??
      fallback;
    target?.focus();
    if (request.kind === "control") drafts.hold(draftRowIdOf(target));
  }, [drafts, focusSeq, reveal, rows]);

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
      const merged = await candidateMetadata(session, previous, signal);
      if (signal.aborted) return;
      if (!merged) {
        setBlockingRowId(null);
        setMessage("Chưa đọc được chính sách ứng viên.");
        return;
      }
      setMetadata(merged);
      if (previous === null) setDraft(batchDraft(merged));
    } catch {
      if (!signal.aborted) {
        setBlockingRowId(null);
        setMessage("Chưa đọc được chính sách ứng viên. Kiểm tra kết nối.");
      }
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
      let checkError: string | null = null;
      try {
        matches = await findDuplicates(session, item.person, limit, signal);
      } catch (error) {
        if (closed() || !drafts.newest(item.id, item.token)) continue;
        checkError =
          error instanceof IntakeError && error.message !== ""
            ? error.message
            : null;
      }
      if (closed()) return;
      drafts.endCheck(item.id, item.token, matches, checkError);
    }
  }

  async function readFiles(files: readonly File[]) {
    if (readingRef.current) {
      setBlockingRowId(null);
      setMessage(
        "Đang đọc các tệp vừa thả. Thả lại các tệp này sau khi đọc xong.",
      );
      return;
    }
    readingRef.current = true;
    const readController = new AbortController();
    readAbort.current = readController;
    const aliveSignal = alive.current.signal;
    const signal = AbortSignal.any([aliveSignal, readController.signal]);
    const added: DraftRow[] = [];
    try {
      setBlockingRowId(null);
      setWaiting(false);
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
      for (const [index, file] of pdfs.entries()) {
        if (signal.aborted) break;
        setReading({ done: index, total: pdfs.length, name: file.name });
        const row = await previewDraftRow(session, file, limit, signal);
        if (!row) break;
        added.push(row);
      }
      if (aliveSignal.aborted) return;
      if (added.length > 0) drafts.update((list) => [...list, ...added]);
      if (skippedNote) setMessage(skippedNote);
    } finally {
      if (readAbort.current === readController) readAbort.current = null;
      readingRef.current = false;
      if (readController.signal.aborted && !aliveSignal.aborted) {
        nextFocus.current = { kind: "choose" };
        setFocusSeq((seq) => seq + 1);
      }
      setReading(null);
    }
    if (added.length > 0) await recheckRows(added.map((row) => row.id));
  }

  function updateRow(id: string, change: (item: DraftRow) => DraftRow) {
    drafts.update((list) =>
      list.map((item) => (item.id === id ? change(item) : item)),
    );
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
    cancelUnfreeze();
    drafts.freeze(false);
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
    const { firstBlocking: blocking, checking: pendingChecks } =
      summarizeDrafts(latest);
    if (blocking) {
      setWaiting(false);
      setMessage("");
      setBlockingRowId(blocking.row.id);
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

    if (pendingChecks > 0) {
      setBlockingRowId(null);
      setMessage("");
      setWaiting(true);
      drafts.hold(
        draftRowIdOf(
          typeof document === "undefined" ? null : document.activeElement,
        ),
      );
      return;
    }

    const consent = batchCandidateConsent(
      draft,
      metadata,
      syntheticAttestation,
    );
    if (!consent.ok) {
      const firstField =
        consent.failure.errors?.find((item) => item.field !== null)?.field ??
        consent.failure.field ??
        null;
      setBlockingRowId(null);
      setWaiting(false);
      setConsentFailure(consent.failure);
      setMessage(consent.message);
      nextFocus.current = { kind: "consent", field: firstField };
      setFocusSeq((seq) => seq + 1);
      return;
    }

    setStarting(true);
    setBlockingRowId(null);
    setWaiting(false);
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

  const summary = useMemo(
    () => summarizeDrafts(rows, blockingRowId),
    [blockingRowId, rows],
  );

  if (blockingRowId !== null && summary.trackedMessage === "")
    setBlockingRowId(null);
  if (waiting && summary.checking === 0) setWaiting(false);

  // A duplicate check ran for the CVs of this batch.
  const checkedNow = rows.length > 0 && (checked || summary.checking > 0);
  if (checkedNow !== checked) setChecked(checkedNow);

  const footerNote =
    rows.length === 0
      ? ""
      : startNote({ fix: summary.fix, checking: summary.checking });
  const checkStatus =
    summary.checking > 0
      ? "Đang kiểm tra trùng CV."
      : checked
        ? footerNote || "Đã kiểm tra trùng xong."
        : "";
  const errorMessage = summary.trackedMessage || message;
  const waitingNotice =
    waiting && summary.checking > 0
      ? `${startNote({ fix: 0, checking: summary.checking })}. Bấm Bắt đầu lại khi kiểm tra xong.`
      : "";

  return (
    <>
      <CandidateDialog
        title={`Nạp CV · ${positionTitle}`}
        size="wide"
        pending={starting || discardOpen}
        onClose={requestClose}
      >
        <form
          ref={formRef}
          className="grid min-w-0 gap-4"
          aria-label="Nạp CV"
          autoComplete="off"
          onPointerDownCapture={() => {
            cancelUnfreeze();
            drafts.freeze(true);
          }}
          onFocus={(event) => {
            drafts.hold(draftRowIdOf(event.target));
          }}
          onBlur={(event) => {
            drafts.hold(draftRowIdOf(event.relatedTarget));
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
            <FileDrop
              reading={reading}
              disabled={reading !== null || starting}
              onFiles={(files) => {
                if (!starting) void readFiles(files);
              }}
              onStopReading={() => {
                readAbort.current?.abort();
              }}
            />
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
                  if (consentFailure !== null) {
                    const result = batchCandidateConsent(
                      next,
                      metadata,
                      syntheticAttestation,
                    );
                    setConsentFailure(result.ok ? null : result.failure);
                    setMessage(result.ok ? "" : result.message);
                  }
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
            ) : policiesPending ? (
              <p role="status" className="m-0 text-sm text-muted-foreground">
                Đang tải chính sách ứng viên…
              </p>
            ) : (
              <UiStateNotice
                kind="error"
                className="my-0"
                title="Chưa đọc được chính sách ứng viên."
                action={
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setMessage("");
                      void loadPolicies(null, alive.current.signal);
                    }}
                  >
                    Thử lại
                  </Button>
                }
              />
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
                updateRow(id, (item) => withPerson(item, person));
              }}
              onChoice={(id, choice) => {
                updateRow(id, (item) => ({ ...item, choice }));
              }}
              onRecheck={(id) => {
                void recheckRows([id]);
              }}
              onReuseAll={() => {
                nextFocus.current = { kind: "remove", id: null };
                drafts.update(withReused);
              }}
              onRemove={handleRemove}
              onRowHold={(id) => {
                drafts.hold(id);
              }}
            />
          )}

          <StickyDialogFooter>
            {errorMessage ? (
              <UiStateNotice
                kind="error"
                className="my-0"
                title={errorMessage}
              />
            ) : (
              waitingNotice && (
                <UiStateNotice
                  kind="info"
                  live={false}
                  className="my-0"
                  title={waitingNotice}
                />
              )
            )}
            <p role="status" aria-live="polite" className="sr-only">
              {checkStatus}
            </p>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="m-0 text-sm text-muted-foreground">{footerNote}</p>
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
          </StickyDialogFooter>
        </form>
      </CandidateDialog>
      <DiscardBatch
        count={rows.length + (reading?.total ?? 0)}
        open={discardOpen}
        runUnknown={titleLocked}
        onStay={() => {
          setDiscardOpen(false);
        }}
        onDiscard={discard}
      />
    </>
  );
}
