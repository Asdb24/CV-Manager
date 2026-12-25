import { useCallback, useEffect, useRef, useState } from "react";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import { Input } from "@cv/ui/components/ui/input";
import { Textarea } from "@cv/ui/components/ui/textarea";
import { RetryKey } from "@cv/api-client/retry";
import type { MemorySessionState } from "@cv/api-client/session";
import {
  PdfRequestError,
  pdfFacts,
  reviewPdfFact,
  runPdfExtraction,
  type FactList,
  type FactReviewWrite,
  type FactView,
  type PdfTarget,
} from "./client";
import { formatTimestamp } from "../format";
import { LevelHeading, type HeadingLevel } from "../heading-level";
import { focusLost } from "../focus";
import {
  FACT_VALUE_MAX_CHARS,
  factActionLabel,
  kindLabel,
} from "../applications/review/draft";
import "./style.css";

export const DECISION: Record<string, string> = {
  confirmed: "Đã xác nhận",
  corrected: "Đã sửa",
  rejected: "Đã loại",
};
/** The word on a review button whose decision is not the current one. */
const ACTION: Record<FactReviewWrite["decision"], string> = {
  confirmed: "Xác nhận",
  corrected: "Sửa",
  rejected: "Loại",
};
/** Recorded when a reviewed fact gets a new decision and no note was typed. */
const DEFAULT_CHANGE_NOTE = "Nhân viên đổi quyết định.";
/** Shared copy when extraction returns "unreadable" (scanned / image-only PDF). */
export const PDF_UNREADABLE_MESSAGE =
  "Không đọc được chữ trong CV này. Hãy tải lên bản PDF có lớp văn bản (không phải ảnh chụp hay bản scan), hoặc chấm tay ở màn hình Chấm điểm.";
// Refusals that may be resent with the same key: the outcome is unknown.
const RETRYABLE = new Set([
  "DATABASE_UNAVAILABLE",
  "STORAGE_BUSY",
  "PDF_REQUEST_FAILED",
]);

/** "36 tháng" for a duration the parser normalized; nothing otherwise. */
export function months(a: FactView["assertion"]): string {
  const q = a.quantity;
  if (!q?.months_numerator || !q.months_denominator) return "";
  const value = Number(q.months_numerator) / Number(q.months_denominator);
  return Number.isFinite(value)
    ? `${value.toLocaleString("vi-VN", { maximumFractionDigits: 1 })} tháng`
    : "";
}

type Draft = { item: number; decision: FactReviewWrite["decision"] };

/**
 * The extracted facts of one upload and the staff's review of them: confirm, correct or
 * reject one fact, or confirm every fact not reviewed yet. Shared by every fact list view.
 */
export function usePdfFacts({
  session,
  target,
  documentId,
  reading = false,
  onChanged,
}: {
  session: MemorySessionState;
  target: PdfTarget;
  documentId: string;
  /** True while the upload queue is reading this CV; reloads once reading ends. */
  reading?: boolean | undefined;
  /** Called after facts were extracted or reviewed, so an assessment beside can read them. */
  onChanged?: (() => void) | undefined;
}) {
  const [list, setList] = useState<FactList | null>(null);
  const [missing, setMissing] = useState(false);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [value, setValue] = useState("");
  const [note, setNote] = useState("");
  const pending = useRef(new RetryKey());
  const lifetimeRef = useRef<AbortController | null>(null);
  const busyRef = useRef(false);
  const { candidate_id: candidateId, revision } = target;

  const load = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const next = await pdfFacts(
          session,
          { candidate_id: candidateId, revision },
          documentId,
          signal,
        );
        if (signal?.aborted) return;
        setList(next);
        setMissing(false);
      } catch (error) {
        if (signal?.aborted) return;
        if (
          error instanceof PdfRequestError &&
          error.code === "FACT_EXTRACTION_REQUIRED"
        ) {
          setMissing(true);
          setList(null);
        } else
          setMessage(
            error instanceof PdfRequestError
              ? error.message
              : "Chưa đọc được dữ kiện.",
          );
      }
    },
    [session, candidateId, revision, documentId],
  );

  useEffect(() => {
    pending.current.settle();
    setList(null);
    setMissing(false);
    setDraft(null);
    setValue("");
    setNote("");
  }, [load]);

  useEffect(() => {
    if (reading) return;
    const controller = new AbortController();
    lifetimeRef.current = controller;
    busyRef.current = false;
    setBusy(false);
    setMessage("");
    void load(controller.signal);
    return () => {
      controller.abort();
      if (lifetimeRef.current === controller) lifetimeRef.current = null;
      busyRef.current = false;
    };
  }, [load, reading]);

  async function extract() {
    const signal = lifetimeRef.current?.signal;
    if (busyRef.current || signal?.aborted) return;
    busyRef.current = true;
    setBusy(true);
    setMessage("");
    try {
      const status = await runPdfExtraction(session, target, documentId);
      onChanged?.();
      if (signal?.aborted) return;
      await load(signal);
      if (signal?.aborted) return;
      // These runs store no facts, so the list alone would look unchanged.
      if (status.state === "unreadable") setMessage(PDF_UNREADABLE_MESSAGE);
      else if (status.state === "failed")
        setMessage(
          "Chưa đọc được CV này. Bấm Đọc CV để thử lại; nếu vẫn lỗi, tải lên bản PDF khác hoặc chấm tay ở màn hình Chấm điểm.",
        );
    } catch (error) {
      if (signal?.aborted) return;
      setMessage(
        error instanceof PdfRequestError
          ? error.message
          : "Chưa đọc được CV. Kiểm tra kết nối rồi thử lại.",
      );
    } finally {
      if (!signal?.aborted) {
        busyRef.current = false;
        setBusy(false);
      }
    }
  }

  /**
   * `typed` is the note and corrected value of this fact's open draft; a one-click
   * decision passes none, so text typed in another fact's draft is never sent here.
   */
  async function submit(
    fact: FactView,
    decision: FactReviewWrite["decision"],
    typed: { note: string; value: string } = { note: "", value: "" },
  ) {
    const signal = lifetimeRef.current?.signal;
    if (busyRef.current || signal?.aborted) return;
    const expectedRevision = fact.history[0]?.revision ?? 0;
    const body: FactReviewWrite = {
      expected_revision: expectedRevision,
      decision,
      value: decision === "corrected" ? typed.value.trim() : null,
      // The service records why a reviewed fact changed; typing it is optional.
      note:
        typed.note.trim() ||
        (fact.history.length > 0 ? DEFAULT_CHANGE_NOTE : null),
    };
    const key = pending.current.for([fact.item, body]);
    busyRef.current = true;
    setBusy(true);
    setMessage("");
    try {
      await reviewPdfFact(session, target, documentId, fact.item, key, body);
      onChanged?.();
      if (signal?.aborted) return;
      pending.current.settle();
      setDraft(null);
      setValue("");
      setNote("");
      await load(signal);
    } catch (error) {
      const code = error instanceof PdfRequestError ? error.code : null;
      if (code === "FACT_REVISION_CONFLICT") onChanged?.();
      if (signal?.aborted) return;
      // Keep the key only when the outcome is unknown; a refusal needs a new command.
      if (code !== null && !RETRYABLE.has(code)) pending.current.settle();
      if (code === "FACT_REVISION_CONFLICT") {
        await load(signal);
        if (signal?.aborted) return;
        setMessage(
          "Dữ kiện vừa được người khác duyệt. Danh sách đã tải lại; kiểm tra rồi duyệt lại nếu cần.",
        );
      } else
        setMessage(
          error instanceof PdfRequestError
            ? error.message
            : "Chưa nhận được kết quả. Bấm lại để gửi lại cùng thao tác.",
        );
    } finally {
      if (!signal?.aborted) {
        busyRef.current = false;
        setBusy(false);
      }
    }
  }

  /** Confirms every fact not reviewed yet, one after another, in a single click. */
  async function confirmAll(open: FactView[]) {
    const signal = lifetimeRef.current?.signal;
    if (busyRef.current || signal?.aborted) return;
    busyRef.current = true;
    setBusy(true);
    setMessage("");
    // An open draft is abandoned: its typed text must not reach a later click.
    setDraft(null);
    setValue("");
    setNote("");
    let done = 0;
    let failure: string | null = null;
    try {
      for (const fact of open) {
        await reviewPdfFact(
          session,
          target,
          documentId,
          fact.item,
          crypto.randomUUID(),
          {
            expected_revision: 0,
            decision: "confirmed",
            value: null,
            note: null,
          },
        );
        done += 1;
      }
    } catch (error) {
      failure =
        error instanceof PdfRequestError
          ? error.message
          : "Chưa nhận được kết quả.";
    } finally {
      onChanged?.();
      if (!signal?.aborted) {
        await load(signal);
        if (!signal?.aborted) {
          if (failure !== null)
            setMessage(
              `Đã xác nhận ${String(done)}/${String(open.length)} dữ kiện rồi dừng lại. ${failure} Bấm lại để xác nhận phần còn lại.`,
            );
          busyRef.current = false;
          setBusy(false);
        }
      }
    }
  }

  return {
    list,
    missing,
    reading,
    message,
    busy,
    draft,
    value,
    setValue,
    note,
    setNote,
    extract,
    submit,
    confirmAll,
    /** Opens the correction form of a fact, filled with its current value. */
    startCorrection: (fact: FactView) => {
      setDraft({ item: fact.item, decision: "corrected" });
      setValue(fact.history[0]?.value ?? fact.assertion.quote);
    },
    cancel: () => {
      setDraft(null);
      setValue("");
      setNote("");
    },
  };
}

export type PdfFactsState = ReturnType<typeof usePdfFacts>;

/** Presentational view for `PdfFacts` (missing, loading, empty, error, and fact list). */
export function PdfFactsView({
  state,
  canWrite,
  goTo,
  headingLevel = 3,
}: {
  state: PdfFactsState;
  canWrite: boolean;
  goTo: (page: number, quote?: string) => void;
  headingLevel?: HeadingLevel;
}) {
  const {
    list,
    missing,
    reading,
    message,
    busy,
    draft,
    value,
    setValue,
    note,
    setNote,
    extract,
    submit,
    confirmAll,
    startCorrection,
    cancel,
  } = state;
  // Focus stays on the list while facts are reviewed: a decision button stays focusable
  // while it saves, the correction form takes focus and gives it back to its "Sửa", and
  // "Xác nhận tất cả" hands it to the count it changes.
  const editButtons = useRef(new Map<number, HTMLButtonElement>());
  const valueInput = useRef<HTMLInputElement>(null);
  const progressLine = useRef<HTMLParagraphElement>(null);
  const returnTo = useRef<number | null>(null);
  useEffect(() => {
    const item = returnTo.current;
    if (item === null || busy) return;
    if (!focusLost(document.activeElement, document.body)) {
      if (draft?.item !== item) returnTo.current = null;
      return;
    }
    if (draft?.item === item) {
      // A correction that was not saved: back to its value.
      valueInput.current?.focus();
      return;
    }
    returnTo.current = null;
    (editButtons.current.get(item) ?? progressLine.current)?.focus();
  }, [busy, draft, list]);
  if (reading)
    return (
      <aside
        data-cv-screen=""
        className="pdf-facts"
        aria-label="Dữ kiện trích xuất"
      >
        <LevelHeading level={headingLevel} className="pdf-facts-title">
          Dữ kiện trong CV
        </LevelHeading>
        <p role="status" className="m-0 text-sm text-muted-foreground">
          Đang đọc CV…
        </p>
      </aside>
    );
  if (missing)
    return (
      <aside
        data-cv-screen=""
        className="pdf-facts"
        aria-label="Dữ kiện trích xuất"
      >
        <LevelHeading level={headingLevel} className="pdf-facts-title">
          Dữ kiện trong CV
        </LevelHeading>
        <p className="m-0 text-sm text-muted-foreground">
          CV này chưa được đọc.
        </p>
        {canWrite && (
          <Button
            variant="default"
            disabled={busy}
            onClick={() => {
              void extract();
            }}
          >
            {busy ? "Đang đọc CV…" : "Đọc CV"}
          </Button>
        )}
        {message && (
          <p
            role="alert"
            className="m-0 rounded-[var(--radius)] border border-destructive/35 bg-destructive-soft px-3 py-2 text-xs font-medium text-destructive-soft-fg"
          >
            {message}
          </p>
        )}
      </aside>
    );
  if (!list)
    return (
      <aside
        data-cv-screen=""
        className="pdf-facts"
        aria-label="Dữ kiện trích xuất"
      >
        <LevelHeading level={headingLevel} className="pdf-facts-title">
          Dữ kiện trong CV
        </LevelHeading>
        <p role="status" className="m-0 text-sm text-muted-foreground">
          {message || "Đang đọc dữ kiện…"}
        </p>
      </aside>
    );

  const reviewed = list.facts.filter((f) => f.history.length > 0).length;
  const open = list.facts.filter((f) => f.history.length === 0);
  return (
    <aside
      data-cv-screen=""
      className="pdf-facts"
      aria-label="Dữ kiện trích xuất"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <LevelHeading level={headingLevel} className="pdf-facts-title">
          Dữ kiện trong CV
        </LevelHeading>
        <Badge
          variant={
            list.facts.length > 0 && open.length === 0 ? "success" : "secondary"
          }
          className="font-mono tabular-nums"
        >
          {reviewed}/{list.facts.length}
        </Badge>
      </div>
      <p
        ref={progressLine}
        tabIndex={-1}
        className="pdf-facts-progress text-xs"
      >
        {list.facts.length > 0 && open.length === 0 ? "✓ " : ""}
        Đã duyệt {reviewed}/{list.facts.length} dữ kiện. Thông tin liên hệ và
        thông tin riêng tư không hiện ở đây và không được dùng để chấm.
      </p>
      {canWrite && open.length > 0 && (
        <Button
          size="sm"
          variant="default"
          disabled={busy}
          onClick={() => {
            // This button is disabled, then gone once nothing is left to confirm: focus
            // waits on the count it changes.
            returnTo.current = null;
            progressLine.current?.focus();
            void confirmAll(open);
          }}
        >
          {busy
            ? "Đang xác nhận…"
            : `Xác nhận tất cả ${String(open.length)} dữ kiện chưa duyệt`}
        </Button>
      )}
      {!list.facts.length && (
        <p className="m-0 text-xs text-muted-foreground">
          Chưa tìm thấy kỹ năng, kinh nghiệm hay học vấn nào trong phần chữ đọc
          được của CV. Nếu CV có chữ đọc được, AI vẫn đọc phần chữ đó khi đề
          xuất; bạn cũng có thể chấm tay ở màn hình Chấm điểm.
        </p>
      )}
      {message && (
        <p
          role="alert"
          className="m-0 rounded-[var(--radius)] border border-destructive/35 bg-destructive-soft px-3 py-2 text-xs font-medium text-destructive-soft-fg"
        >
          {message}
        </p>
      )}
      <ol className="pdf-facts-list">
        {list.facts.map((fact) => {
          const latest = fact.history[0];
          const a = fact.assertion;
          const editing = draft?.item === fact.item;
          const needsNote = fact.history.length > 0;
          return (
            <li
              key={fact.item}
              className="rounded-[var(--radius)] border border-border bg-muted/35 p-3"
            >
              <div className="pdf-fact-head">
                <span className="text-xs font-semibold text-foreground">
                  {kindLabel(a.kind)}
                  {a.alias ? ` · ${a.alias}` : ""}
                  {months(a) ? ` · ${months(a)}` : ""}
                </span>
                <Button
                  variant="link"
                  size="sm"
                  onClick={() => {
                    goTo(a.locator.page, a.quote);
                  }}
                >
                  Trang {a.locator.page}
                </Button>
              </div>
              <blockquote className="text-sm text-foreground">
                {a.quote}
              </blockquote>
              {a.polarity !== "asserted" && (
                <p className="pdf-fact-flag text-xs font-medium text-warning">
                  {a.polarity === "negated"
                    ? "CV nói không có điều này."
                    : "Câu trong CV chưa rõ nghĩa."}
                </p>
              )}
              <p className="pdf-fact-state text-xs">
                {latest ? (
                  <>
                    {`${DECISION[latest.decision] ?? latest.decision}${
                      latest.value ? `: ${latest.value}` : ""
                    } · ${latest.actor_login_name ?? "Tài khoản đã xóa"} · `}
                    <time
                      dateTime={latest.created_at}
                      title={latest.created_at}
                    >
                      {formatTimestamp(latest.created_at)}
                    </time>
                  </>
                ) : (
                  "Chưa duyệt"
                )}
              </p>
              {latest?.note && (
                <p className="m-0 text-xs text-foreground">
                  Ghi chú: {latest.note}
                </p>
              )}
              {canWrite &&
                (editing ? (
                  <div className="pdf-fact-form">
                    {draft.decision === "corrected" && (
                      <label className="text-xs font-semibold text-foreground">
                        Giá trị đúng
                        <Input
                          ref={valueInput}
                          // The form replaces the buttons that opened it: its field takes
                          // focus.
                          autoFocus
                          value={value}
                          maxLength={FACT_VALUE_MAX_CHARS}
                          onChange={(event) => {
                            setValue(event.target.value);
                          }}
                        />
                      </label>
                    )}
                    {needsNote && (
                      <label className="text-xs font-semibold text-foreground">
                        Ghi chú (không bắt buộc)
                        <Textarea
                          value={note}
                          onChange={(event) => {
                            setNote(event.target.value);
                          }}
                          className="resize-y"
                        />
                      </label>
                    )}
                    <div className="pdf-fact-actions">
                      <Button
                        size="sm"
                        variant="default"
                        disabled={
                          busy ||
                          (draft.decision === "corrected" && !value.trim())
                        }
                        onClick={() => {
                          void submit(fact, draft.decision, { note, value });
                        }}
                      >
                        Lưu
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={cancel}
                      >
                        Hủy
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="pdf-fact-actions">
                    {(["confirmed", "corrected", "rejected"] as const).map(
                      (decision) => {
                        const chosen = latest?.decision === decision;
                        // The current decision stays visibly selected and, except a
                        // correction whose value can still be edited, is done.
                        // Unavailable is aria-disabled, not disabled: the button pressed
                        // keeps focus.
                        const unavailable =
                          busy || (chosen && decision !== "corrected");
                        const label = chosen
                          ? (DECISION[decision] ?? decision)
                          : ACTION[decision];
                        return (
                          <Button
                            key={decision}
                            size="sm"
                            variant="outline"
                            // The visible word, then which fact: twenty lines of the same
                            // three buttons are told apart.
                            aria-label={factActionLabel(
                              label,
                              kindLabel(a.kind),
                              a.alias ?? a.quote,
                            )}
                            aria-pressed={chosen}
                            className={chosen ? "pdf-fact-chosen" : undefined}
                            aria-disabled={unavailable || undefined}
                            ref={
                              decision === "corrected"
                                ? (button) => {
                                    if (button)
                                      editButtons.current.set(
                                        fact.item,
                                        button,
                                      );
                                    else editButtons.current.delete(fact.item);
                                  }
                                : undefined
                            }
                            onClick={() => {
                              if (unavailable) return;
                              // Confirming or rejecting saves at once; only a correction
                              // needs the corrected value first.
                              if (decision !== "corrected")
                                void submit(fact, decision);
                              else {
                                returnTo.current = fact.item;
                                startCorrection(fact);
                              }
                            }}
                          >
                            {chosen ? "✓ " : ""}
                            {label}
                          </Button>
                        );
                      },
                    )}
                  </div>
                ))}
            </li>
          );
        })}
      </ol>
    </aside>
  );
}

/** Extracted CV facts with page citations; staff confirm, correct or reject each. */
export function PdfFacts({
  session,
  target,
  documentId,
  canWrite,
  goTo,
  reading = false,
  onChanged,
  headingLevel = 3,
}: {
  session: MemorySessionState;
  target: PdfTarget;
  documentId: string;
  canWrite: boolean;
  /** Opens the cited page; `quote` is the fact's text in the CV. */
  goTo: (page: number, quote?: string) => void;
  /** True while the upload queue is currently reading this CV. */
  reading?: boolean | undefined;
  /** Called after facts were extracted or reviewed, so an assessment beside can read them. */
  onChanged?: () => void;
  headingLevel?: HeadingLevel;
}) {
  const state = usePdfFacts({
    session,
    target,
    documentId,
    reading,
    onChanged,
  });
  return (
    <PdfFactsView
      state={state}
      canWrite={canWrite}
      goTo={goTo}
      headingLevel={headingLevel}
    />
  );
}
