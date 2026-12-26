import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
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
  rejected: "Đã bỏ",
};
const ACTION: Record<FactReviewWrite["decision"], string> = {
  confirmed: "Đúng",
  corrected: "Sửa",
  rejected: "Bỏ",
};
const DECISIONS = ["confirmed", "corrected", "rejected"] as const;
const DEFAULT_CHANGE_NOTE = "Nhân viên đổi quyết định.";
const CONFIRM_BODY: FactReviewWrite = {
  expected_revision: 0,
  decision: "confirmed",
  value: null,
  note: null,
};
export const PDF_UNREADABLE_MESSAGE =
  "Không đọc được chữ trong CV này. Hãy tải lên bản PDF có lớp văn bản (không phải ảnh chụp hay bản scan), hoặc chấm tay ở màn hình Chấm điểm.";
const READ_FAILED_MSG =
  "Chưa đọc được CV này. Bấm Đọc CV để thử lại; nếu vẫn lỗi, tải lên bản PDF khác hoặc chấm tay ở màn hình Chấm điểm.";
const CONFLICT_MSG =
  "Mục này vừa được người khác xem. Danh sách đã tải lại; kiểm tra rồi chọn lại nếu cần.";
const RETRY_MSG = "Chưa nhận được kết quả. Bấm lại để gửi lại cùng thao tác.";
const RETRYABLE = new Set([
  "DATABASE_UNAVAILABLE",
  "STORAGE_BUSY",
  "PDF_REQUEST_FAILED",
]);
const ALERT_CLS =
  "m-0 rounded-[var(--radius)] border border-destructive/35 bg-destructive-soft px-3 py-2 text-xs font-medium text-destructive-soft-fg";
const MUTED_SM = "m-0 text-sm text-muted-foreground";
const LABEL_XS = "text-xs font-semibold text-foreground";
const errText = (error: unknown, fallback: string) =>
  error instanceof PdfRequestError ? error.message : fallback;
const latestHead = (r: FactView["history"][number]) =>
  `${DECISION[r.decision] ?? r.decision}${r.value ? `: ${r.value}` : ""} · ${r.actor_login_name ?? "Tài khoản đã xóa"} · `;

/** "36 tháng" for a duration the parser normalized; nothing otherwise. */
export function months(a: FactView["assertion"]): string {
  const q = a.quantity;
  if (!q?.months_numerator || !q.months_denominator) return "";
  const v = Number(q.months_numerator) / Number(q.months_denominator);
  return Number.isFinite(v)
    ? `${v.toLocaleString("vi-VN", { maximumFractionDigits: 1 })} tháng`
    : "";
}

type Draft = { item: number; decision: "corrected" };
const CLEAR_DRAFT = { draft: null as Draft | null, value: "", note: "" };
const EMPTY = {
  list: null as FactList | null,
  missing: false,
  message: "",
  busy: false,
  ...CLEAR_DRAFT,
  progress: null as { done: number; total: number } | null,
  doneNotice: "",
  stoppedHalfway: false,
};
type DocFields = typeof EMPTY;

function confirmSummary(
  done: number,
  total: number,
  fail: string | null,
): Partial<DocFields> {
  if (fail !== null)
    return {
      progress: null,
      stoppedHalfway: true,
      doneNotice: "",
      message: `Đã xác nhận ${String(done)}/${String(total)} mục rồi dừng lại. ${fail} Bấm lại để xác nhận phần còn lại.`,
    };
  return {
    progress: null,
    stoppedHalfway: false,
    doneNotice:
      done > 0 ? `Đã xác nhận ${String(done)} mục. Bạn có thể chấm điểm.` : "",
  };
}

/** Extracted items of one CV upload and staff review of them. Shared across views. */
export function usePdfFacts({
  session,
  target,
  documentId,
  reading = false,
  onChanged,
}: {
  session: MemorySessionState;
  target: PdfTarget | null;
  documentId: string | null;
  reading?: boolean | undefined;
  onChanged?: (() => void) | undefined;
}) {
  const cid = target?.candidate_id ?? null;
  const rev = target?.revision ?? null;
  const key =
    cid !== null && rev !== null && documentId !== null
      ? `${cid}:${String(rev)}:${documentId}`
      : "";
  const [doc, setDoc] = useState({ key, fields: EMPTY });
  const keyRef = useRef(key);
  keyRef.current = key;
  const pending = useRef(new RetryKey());
  const lifetimeRef = useRef<AbortController | null>(null);
  const busyRef = useRef(false);

  const patch = useCallback((k: string, update: Partial<DocFields>) => {
    if (keyRef.current !== k) return;
    setDoc((prev) => ({
      key: k,
      fields: { ...(prev.key === k ? prev.fields : EMPTY), ...update },
    }));
  }, []);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      if (cid === null || rev === null || documentId === null) return;
      try {
        const next = await pdfFacts(
          session,
          { candidate_id: cid, revision: rev },
          documentId,
          signal,
        );
        if (!signal?.aborted) patch(key, { list: next, missing: false });
      } catch (error) {
        if (signal?.aborted) return;
        const missing =
          error instanceof PdfRequestError &&
          error.code === "FACT_EXTRACTION_REQUIRED";
        patch(
          key,
          missing
            ? { missing: true, list: null }
            : { message: errText(error, "Chưa đọc được thông tin trong CV.") },
        );
      }
    },
    [session, cid, rev, documentId, key, patch],
  );

  useEffect(() => {
    pending.current.settle();
    setDoc({ key, fields: EMPTY });
  }, [load, key]);

  useEffect(() => {
    if (reading || !key) return;
    const controller = new AbortController();
    lifetimeRef.current = controller;
    busyRef.current = false;
    patch(key, { busy: false, message: "" });
    void load(controller.signal);
    return () => {
      controller.abort();
      if (lifetimeRef.current === controller) lifetimeRef.current = null;
      busyRef.current = false;
    };
  }, [load, reading, key, patch]);

  async function runBusy(
    init: Partial<DocFields>,
    task: (
      t: PdfTarget,
      id: string,
      /** Writes to the CV the task began on; nothing once it has left the screen. */
      save: (fields: Partial<DocFields>) => void,
      s: AbortSignal,
    ) => Promise<void>,
  ) {
    const s = lifetimeRef.current?.signal;
    if (!s || s.aborted || busyRef.current || !target || !documentId) return;
    const save = (fields: Partial<DocFields>) => {
      if (!s.aborted) patch(key, fields);
    };
    busyRef.current = true;
    save({
      busy: true,
      message: "",
      doneNotice: "",
      stoppedHalfway: false,
      ...init,
    });
    try {
      await task(target, documentId, save, s);
    } finally {
      if (lifetimeRef.current?.signal === s) busyRef.current = false;
      save({ busy: false });
    }
  }

  const extract = () =>
    runBusy({}, async (active, docId, save, signal) => {
      try {
        const { state } = await runPdfExtraction(session, active, docId);
        onChanged?.();
        if (signal.aborted) return;
        await load(signal);
        if (state === "unreadable" || state === "failed")
          save({
            message:
              state === "unreadable" ? PDF_UNREADABLE_MESSAGE : READ_FAILED_MSG,
          });
      } catch (error) {
        if (!signal.aborted)
          save({
            message: errText(
              error,
              "Chưa đọc được CV. Kiểm tra kết nối rồi thử lại.",
            ),
          });
      }
    });

  const submit = (
    fact: FactView,
    decision: FactReviewWrite["decision"],
    typed = { note: "", value: "" },
  ) =>
    runBusy({}, async (active, docId, save, signal) => {
      const body: FactReviewWrite = {
        expected_revision: fact.history[0]?.revision ?? 0,
        decision,
        value: decision === "corrected" ? typed.value.trim() : null,
        note:
          typed.note.trim() ||
          (fact.history.length > 0 ? DEFAULT_CHANGE_NOTE : null),
      };
      try {
        await reviewPdfFact(
          session,
          active,
          docId,
          fact.item,
          pending.current.for([fact.item, body]),
          body,
        );
        onChanged?.();
        if (signal.aborted) return;
        pending.current.settle();
        save(CLEAR_DRAFT);
        await load(signal);
      } catch (error) {
        const code = error instanceof PdfRequestError ? error.code : null;
        const conflict = code === "FACT_REVISION_CONFLICT";
        if (conflict) onChanged?.();
        if (signal.aborted) return;
        if (code !== null && !RETRYABLE.has(code)) pending.current.settle();
        if (conflict) await load(signal);
        save({
          message: conflict ? CONFLICT_MSG : errText(error, RETRY_MSG),
        });
      }
    });

  const cur = doc.key === key ? doc.fields : EMPTY;
  const unreviewed: readonly FactView[] =
    cur.list?.facts.filter((f) => f.history.length === 0) ?? [];
  const editingItem = cur.draft?.item ?? null;
  const confirmable: readonly FactView[] =
    editingItem === null
      ? unreviewed
      : unreviewed.filter((f) => f.item !== editingItem);
  const count = !key
    ? null
    : cur.missing
      ? 0
      : (cur.list?.facts.length ?? null);

  const confirmAll = () => {
    const open = [...confirmable];
    if (open.length === 0) return Promise.resolve();
    return runBusy(
      { progress: { done: 0, total: open.length } },
      async (active, docId, save, signal) => {
        let done = 0;
        let fail: string | null = null;
        try {
          for (const fact of open) {
            await reviewPdfFact(
              session,
              active,
              docId,
              fact.item,
              crypto.randomUUID(),
              CONFIRM_BODY,
            );
            done += 1;
            save({ progress: { done, total: open.length } });
          }
        } catch (error) {
          fail = errText(error, "Chưa nhận được kết quả.");
        } finally {
          if (!signal.aborted) {
            await load(signal);
            save(confirmSummary(done, open.length, fail));
          }
          onChanged?.();
        }
      },
    );
  };

  return {
    ...cur,
    reading,
    unreviewed,
    confirmable,
    count,
    setValue: (value: string) => {
      patch(key, { value });
    },
    setNote: (note: string) => {
      patch(key, { note });
    },
    extract,
    submit,
    confirmAll,
    startCorrection: (fact: FactView) => {
      patch(key, {
        draft: { item: fact.item, decision: "corrected" },
        value: fact.history[0]?.value ?? fact.assertion.quote,
        note: "",
      });
    },
    cancel: () => {
      patch(key, CLEAR_DRAFT);
    },
  };
}

export type PdfFactsState = ReturnType<typeof usePdfFacts>;

export function confirmAllLabel(
  facts: Pick<PdfFactsState, "confirmable" | "progress">,
): string {
  if (facts.progress)
    return `Đang xác nhận ${String(facts.progress.done)}/${String(facts.progress.total)}…`;
  return `Xác nhận máy đọc đúng ${String(facts.confirmable.length)} mục`;
}

/** Presentational view for `PdfFacts` (missing, loading, empty, error, and item list). */
function PdfFactsView({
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
  const { list, busy, draft } = state;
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
    if (draft?.item === item) valueInput.current?.focus();
    else {
      returnTo.current = null;
      (editButtons.current.get(item) ?? progressLine.current)?.focus();
    }
  }, [busy, draft, list]);

  const shell = (body: ReactNode, badge?: ReactNode) => (
    <aside
      data-cv-screen=""
      className="pdf-facts"
      aria-label="Thông tin trong CV"
    >
      <div
        className={
          badge
            ? "flex flex-wrap items-center justify-between gap-2"
            : undefined
        }
      >
        <LevelHeading level={headingLevel} className="pdf-facts-title">
          Thông tin trong CV
        </LevelHeading>
        {badge}
      </div>
      {body}
    </aside>
  );

  if (state.reading)
    return shell(
      <p role="status" className={MUTED_SM}>
        Đang đọc CV…
      </p>,
    );
  if (state.missing)
    return shell(
      <>
        <p className={MUTED_SM}>CV này chưa được đọc.</p>
        {canWrite && (
          <Button
            disabled={busy}
            onClick={() => {
              void state.extract();
            }}
          >
            {busy ? "Đang đọc CV…" : "Đọc CV"}
          </Button>
        )}
        {state.message && (
          <p role="alert" className={ALERT_CLS}>
            {state.message}
          </p>
        )}
      </>,
    );
  if (!list)
    return shell(
      <p role="status" className={MUTED_SM}>
        {state.message || "Đang đọc thông tin trong CV…"}
      </p>,
    );

  const open = state.unreviewed;
  const reviewed = list.facts.length - open.length;
  const allDone = list.facts.length > 0 && open.length === 0;
  const setEditBtn = (item: number) => (btn: HTMLButtonElement | null) => {
    if (btn) editButtons.current.set(item, btn);
    else editButtons.current.delete(item);
  };

  const renderEdit = (fact: FactView) => (
    <div className="pdf-fact-form">
      <label className={LABEL_XS}>
        Giá trị đúng
        <Input
          ref={valueInput}
          autoFocus
          value={state.value}
          maxLength={FACT_VALUE_MAX_CHARS}
          onChange={(e) => {
            state.setValue(e.target.value);
          }}
        />
      </label>
      {fact.history.length > 0 && (
        <label className={LABEL_XS}>
          Ghi chú (không bắt buộc)
          <Textarea
            value={state.note}
            className="resize-y"
            onChange={(e) => {
              state.setNote(e.target.value);
            }}
          />
        </label>
      )}
      <div className="pdf-fact-actions">
        <Button
          size="sm"
          disabled={busy || !state.value.trim()}
          onClick={() => {
            void state.submit(fact, "corrected", {
              note: state.note,
              value: state.value,
            });
          }}
        >
          Lưu
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={state.cancel}
        >
          Hủy
        </Button>
      </div>
    </div>
  );

  const renderDecisions = (fact: FactView) => {
    const latest = fact.history[0];
    const a = fact.assertion;
    return (
      <div className="pdf-fact-actions">
        {DECISIONS.map((decision) => {
          const chosen = latest?.decision === decision;
          const unavailable = busy || (chosen && decision !== "corrected");
          const label = chosen
            ? (DECISION[decision] ?? decision)
            : ACTION[decision];
          return (
            <Button
              key={decision}
              size="sm"
              variant="outline"
              aria-label={factActionLabel(
                label,
                kindLabel(a.kind),
                a.alias ?? a.quote,
              )}
              aria-pressed={chosen}
              className={chosen ? "pdf-fact-chosen" : undefined}
              aria-disabled={unavailable || undefined}
              ref={decision === "corrected" ? setEditBtn(fact.item) : undefined}
              onClick={() => {
                if (unavailable) return;
                if (decision !== "corrected") void state.submit(fact, decision);
                else {
                  returnTo.current = fact.item;
                  state.startCorrection(fact);
                }
              }}
            >
              {chosen ? "✓ " : ""}
              {label}
            </Button>
          );
        })}
      </div>
    );
  };

  const renderFact = (fact: FactView) => {
    const latest = fact.history[0];
    const a = fact.assertion;
    const head = [kindLabel(a.kind), a.alias, months(a)]
      .filter(Boolean)
      .join(" · ");
    return (
      <li
        key={fact.item}
        className="rounded-[var(--radius)] border border-border bg-muted/35 p-3"
      >
        <div className="pdf-fact-head">
          <span className={LABEL_XS}>{head}</span>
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
        <blockquote className="text-sm text-foreground">{a.quote}</blockquote>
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
              {latestHead(latest)}
              <time dateTime={latest.created_at} title={latest.created_at}>
                {formatTimestamp(latest.created_at)}
              </time>
            </>
          ) : (
            "Chưa xem"
          )}
        </p>
        {latest?.note && (
          <p className="m-0 text-xs text-foreground">Ghi chú: {latest.note}</p>
        )}
        {canWrite &&
          (draft?.item === fact.item
            ? renderEdit(fact)
            : renderDecisions(fact))}
      </li>
    );
  };

  return shell(
    <>
      <p
        ref={progressLine}
        tabIndex={-1}
        className="pdf-facts-progress text-xs"
      >
        {allDone ? "✓ " : ""}
        Đây là những gì máy đọc được từ CV. Bạn chỉ cần xem máy đọc có đúng CV
        không. Đã xem {reviewed}/{list.facts.length}. Thông tin liên hệ và thông
        tin riêng tư không hiện ở đây và không được dùng để chấm.
      </p>
      {canWrite && state.confirmable.length > 0 && (
        <Button
          size="sm"
          disabled={busy}
          onClick={() => {
            returnTo.current = null;
            progressLine.current?.focus();
            void state.confirmAll();
          }}
        >
          {confirmAllLabel(state)}
        </Button>
      )}
      {!list.facts.length && (
        <p className="m-0 text-xs text-muted-foreground">
          Chưa tìm thấy kỹ năng, kinh nghiệm hay học vấn nào trong phần chữ đọc
          được của CV. Nếu CV có chữ đọc được, AI vẫn đọc phần chữ đó khi đề
          xuất; bạn cũng có thể chấm tay ở màn hình Chấm điểm.
        </p>
      )}
      {state.message && (
        <p role="alert" className={ALERT_CLS}>
          {state.message}
        </p>
      )}
      <ol className="pdf-facts-list">{list.facts.map(renderFact)}</ol>
    </>,
    <Badge
      variant={allDone ? "success" : "secondary"}
      className="font-mono tabular-nums"
    >
      {reviewed}/{list.facts.length}
    </Badge>,
  );
}

/** Extracted CV items with page citations; staff confirm, correct or reject each. */
export function PdfFacts({
  canWrite,
  goTo,
  headingLevel = 3,
  ...rest
}: Parameters<typeof usePdfFacts>[0] & {
  target: PdfTarget;
  documentId: string;
  canWrite: boolean;
  goTo: (page: number, quote?: string) => void;
  headingLevel?: HeadingLevel;
}) {
  return (
    <PdfFactsView
      state={usePdfFacts(rest)}
      canWrite={canWrite}
      goTo={goTo}
      headingLevel={headingLevel}
    />
  );
}
