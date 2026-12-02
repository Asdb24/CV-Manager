import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@cv/ui/reference/components/ui/button";
import { Input } from "@cv/ui/reference/components/ui/input";
import { Textarea } from "@cv/ui/reference/components/ui/textarea";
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

const KIND: Record<string, string> = {
  skill: "Kỹ năng",
  quantity: "Số lượng",
  work_period: "Thời gian làm việc",
  education: "Học vấn",
  job_text: "Mô tả công việc",
};
const DECISION: Record<string, string> = {
  confirmed: "Đã xác nhận",
  corrected: "Đã sửa",
  rejected: "Đã loại",
};
// Refusals that may be resent with the same key: the outcome is unknown.
const RETRYABLE = new Set([
  "DATABASE_UNAVAILABLE",
  "STORAGE_BUSY",
  "PDF_REQUEST_FAILED",
]);

/** "36 tháng" for a duration the parser normalized; nothing otherwise. */
function months(a: FactView["assertion"]): string {
  const q = a.quantity;
  if (!q?.months_numerator || !q.months_denominator) return "";
  const value = Number(q.months_numerator) / Number(q.months_denominator);
  return Number.isFinite(value)
    ? `${value.toLocaleString("vi-VN", { maximumFractionDigits: 1 })} tháng`
    : "";
}

type Draft = { item: number; decision: FactReviewWrite["decision"] };

/** Extracted CV facts with page citations; staff confirm, correct or reject each. */
export function PdfFacts({
  session,
  target,
  documentId,
  canWrite,
  goTo,
  onChanged,
  headingLevel = 3,
}: {
  session: MemorySessionState;
  target: PdfTarget;
  documentId: string;
  canWrite: boolean;
  /** Opens the cited page; `quote` is the fact's text in the CV. */
  goTo: (page: number, quote?: string) => void;
  /** Called after facts were extracted or reviewed, so an assessment beside can read them. */
  onChanged?: () => void;
  headingLevel?: HeadingLevel;
}) {
  const [list, setList] = useState<FactList | null>(null);
  const [missing, setMissing] = useState(false);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [value, setValue] = useState("");
  const [note, setNote] = useState("");
  const pending = useRef<{ item: number; key: string } | null>(null);
  const { candidate_id: candidateId, revision } = target;

  const load = useCallback(
    async (signal?: AbortSignal) => {
      try {
        setList(
          await pdfFacts(
            session,
            { candidate_id: candidateId, revision },
            documentId,
            signal,
          ),
        );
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
    const controller = new AbortController();
    void load(controller.signal);
    return () => {
      controller.abort();
    };
  }, [load]);

  async function extract() {
    setBusy(true);
    setMessage("");
    try {
      const status = await runPdfExtraction(session, target, documentId);
      await load();
      onChanged?.();
      // These runs store no facts, so the list alone would look unchanged.
      if (status.state === "unreadable")
        setMessage(
          "Không đọc được chữ trong CV này nên chưa có dữ kiện. Hãy tải lên bản PDF có lớp văn bản (không phải ảnh chụp hay bản scan), hoặc chấm tay ở mục Ứng tuyển.",
        );
      else if (status.state === "failed")
        setMessage(
          "Chưa trích xuất được dữ kiện từ CV này. Bấm Trích xuất dữ kiện để thử lại; nếu vẫn lỗi, tải lên bản PDF khác hoặc chấm tay ở mục Ứng tuyển.",
        );
    } catch (error) {
      setMessage(
        error instanceof PdfRequestError
          ? error.message
          : "Chưa trích xuất được. Kiểm tra kết nối rồi thử lại.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function submit(fact: FactView, decision: FactReviewWrite["decision"]) {
    const revision = fact.history[0]?.revision ?? 0;
    if (pending.current?.item !== fact.item)
      pending.current = { item: fact.item, key: crypto.randomUUID() };
    setBusy(true);
    setMessage("");
    try {
      await reviewPdfFact(
        session,
        target,
        documentId,
        fact.item,
        pending.current.key,
        {
          expected_revision: revision,
          decision,
          value: decision === "corrected" ? value.trim() : null,
          note: note.trim() || null,
        },
      );
      pending.current = null;
      setDraft(null);
      setValue("");
      setNote("");
      await load();
      onChanged?.();
    } catch (error) {
      const code = error instanceof PdfRequestError ? error.code : null;
      // Keep the key only when the outcome is unknown; a refusal needs a new command.
      if (code !== null && !RETRYABLE.has(code)) pending.current = null;
      if (code === "FACT_REVISION_CONFLICT") {
        await load();
        onChanged?.();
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
      setBusy(false);
    }
  }

  if (missing)
    return (
      <aside className="pdf-facts" aria-label="Dữ kiện trích xuất">
        <LevelHeading level={headingLevel} className="pdf-facts-title">
          Dữ kiện trong CV
        </LevelHeading>
        <p>Tài liệu chưa được trích xuất dữ kiện.</p>
        {canWrite && (
          <Button
            disabled={busy}
            onClick={() => {
              void extract();
            }}
          >
            {busy ? "Đang trích xuất…" : "Trích xuất dữ kiện"}
          </Button>
        )}
        {message && <p role="alert">{message}</p>}
      </aside>
    );
  if (!list)
    return (
      <aside className="pdf-facts" aria-label="Dữ kiện trích xuất">
        <LevelHeading level={headingLevel} className="pdf-facts-title">
          Dữ kiện trong CV
        </LevelHeading>
        <p role="status">{message || "Đang đọc dữ kiện…"}</p>
      </aside>
    );

  const reviewed = list.facts.filter((f) => f.history.length > 0).length;
  return (
    <aside className="pdf-facts" aria-label="Dữ kiện trích xuất">
      <LevelHeading level={headingLevel} className="pdf-facts-title">
        Dữ kiện trong CV
      </LevelHeading>
      <p className="pdf-facts-progress">
        Đã duyệt {reviewed}/{list.facts.length} dữ kiện. Thông tin liên hệ và
        thông tin riêng tư không hiện ở đây và không được dùng để chấm.
      </p>
      {!list.facts.length && (
        <p>
          Chưa tìm thấy kỹ năng, kinh nghiệm hay học vấn nào trong phần chữ đọc
          được của CV. Nếu CV có chữ đọc được, AI vẫn đọc phần chữ đó khi đề
          xuất; bạn cũng có thể chấm tay ở mục Ứng tuyển.
        </p>
      )}
      {message && <p role="alert">{message}</p>}
      <ol className="pdf-facts-list">
        {list.facts.map((fact) => {
          const latest = fact.history[0];
          const a = fact.assertion;
          const editing = draft?.item === fact.item;
          const needsNote = fact.history.length > 0;
          return (
            <li key={fact.item}>
              <div className="pdf-fact-head">
                <span>
                  {KIND[a.kind] ?? a.kind}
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
              <blockquote>{a.quote}</blockquote>
              {a.polarity !== "asserted" && (
                <p className="pdf-fact-flag">
                  {a.polarity === "negated"
                    ? "CV nói không có điều này."
                    : "Câu trong CV chưa rõ nghĩa."}
                </p>
              )}
              <p className="pdf-fact-state">
                {latest
                  ? `${DECISION[latest.decision] ?? latest.decision}${
                      latest.value ? `: ${latest.value}` : ""
                    } · ${latest.actor_login_name ?? "Tài khoản đã xóa"} · ${formatTimestamp(latest.created_at)}`
                  : "Chưa duyệt"}
              </p>
              {latest?.note && <p>Ghi chú: {latest.note}</p>}
              {canWrite &&
                (editing ? (
                  <div className="pdf-fact-form">
                    {draft.decision === "corrected" && (
                      <label>
                        Giá trị đúng
                        <Input
                          value={value}
                          maxLength={2000}
                          onChange={(event) => {
                            setValue(event.target.value);
                          }}
                        />
                      </label>
                    )}
                    {needsNote && (
                      <label>
                        Lý do đổi quyết định
                        <Textarea
                          value={note}
                          onChange={(event) => {
                            setNote(event.target.value);
                          }}
                        />
                      </label>
                    )}
                    <div className="pdf-fact-actions">
                      <Button
                        size="sm"
                        disabled={
                          busy ||
                          (draft.decision === "corrected" && !value.trim()) ||
                          (needsNote && !note.trim())
                        }
                        onClick={() => {
                          void submit(fact, draft.decision);
                        }}
                      >
                        Lưu
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => {
                          setDraft(null);
                          setValue("");
                          setNote("");
                        }}
                      >
                        Hủy
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="pdf-fact-actions">
                    {(["confirmed", "corrected", "rejected"] as const).map(
                      (decision) => (
                        <Button
                          key={decision}
                          size="sm"
                          variant="outline"
                          // The current decision stays visibly selected.
                          aria-pressed={latest?.decision === decision}
                          className={
                            latest?.decision === decision
                              ? "pdf-fact-chosen"
                              : undefined
                          }
                          disabled={busy}
                          onClick={() => {
                            // A first confirmation or rejection needs nothing more.
                            if (decision !== "corrected" && !needsNote)
                              void submit(fact, decision);
                            else {
                              setDraft({ item: fact.item, decision });
                              setValue(latest?.value ?? a.quote);
                            }
                          }}
                        >
                          {decision === "confirmed"
                            ? "Xác nhận"
                            : decision === "corrected"
                              ? "Sửa"
                              : "Loại"}
                        </Button>
                      ),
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
