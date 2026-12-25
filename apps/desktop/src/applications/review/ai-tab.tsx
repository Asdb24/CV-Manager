import { useEffect, useRef, useState } from "react";
import type {
  AiProposalSource,
  AssessmentContext,
} from "@cv/api-client/assessment";
import type { MemorySessionState } from "@cv/api-client/session";
import { IconCpu } from "@tabler/icons-react";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@cv/ui/components/ui/accordion";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import type { PdfTarget } from "../../documents/client";
import { PdfFacts } from "../../documents/facts";
import { PdfViewer } from "../../documents/viewer";
import { formatTimestamp } from "../../format";
import { LevelHeading, type HeadingLevel } from "../../heading-level";
import { LOCAL_AI_UNAVAILABLE_REASONS } from "../../local-ai-reasons";
import type { QuoteViewer } from "./quote-pdf";
import type { AiProposalState } from "./use-ai-proposal";
import { useRedact } from "./blind-pane";
import { FairnessCheckButton } from "./fairness-dialog";

const PROBABILITY_LEVELS = ["1", "2", "3", "4", "5"] as const;

const UNAVAILABLE_REASONS: Record<string, string> = {
  ...LOCAL_AI_UNAVAILABLE_REASONS,
  LOCAL_AI_CHECKING:
    "Hệ thống đang kiểm tra tệp mô hình AI; trang sẽ tự cập nhật khi kiểm tra xong.",
  AI_DISABLED: "Tính năng đề xuất AI đang tắt trong cấu hình hệ thống.",
  LOCAL_AI_PROMPT_MISMATCH:
    "Cấu hình chỉ thị AI chưa khớp bản kiểm định hiện tại.",
};

// Mirrors MESSAGES_VI from apps/worker/src/cv_worker/local_ai/supervisor.py.
export const JOB_ERROR_MESSAGES: Record<string, string> = {
  AI_RUNTIME_MISSING: "Thiếu chương trình chạy mô hình AI.",
  AI_MODEL_MISSING: "Thiếu tệp mô hình AI.",
  AI_MODEL_CORRUPT: "Tệp mô hình AI bị hỏng hoặc không khớp mã kiểm tra.",
  AI_DEVICE_UNAVAILABLE:
    "Không dùng được GPU đã chọn cho AI. Kiểm tra GPU hoặc chọn chạy bằng CPU, rồi bấm “Chạy lại”.",
  AI_MEMORY_UNAVAILABLE:
    "Máy không còn đủ RAM trống để nạp mô hình AI. Đóng bớt ứng dụng khác rồi bấm “Chạy lại”.",
  AI_MEMORY_LIMIT:
    "Mô hình AI dùng vượt mức RAM cho phép nên đã bị dừng. Đóng bớt ứng dụng khác rồi bấm “Chạy lại”.",
  AI_START_TIMEOUT:
    "Mô hình AI không khởi động kịp thời gian cho phép. Bấm “Chạy lại” hoặc chấm tay.",
  AI_TIMEOUT:
    "Mô hình AI không trả lời kịp thời gian cho phép. Bấm “Chạy lại” hoặc chấm tay.",
  AI_OUTPUT_INVALID:
    "Mô hình AI trả về kết quả không hợp lệ. Bấm “Chạy lại” hoặc chấm tay.",
  AI_CRASHED:
    "Tiến trình mô hình AI dừng bất thường. Bấm “Chạy lại” hoặc chấm tay.",
  AI_INTERRUPTED:
    "Lượt chạy AI bị ngắt trước khi xong. Bấm “Chạy lại” hoặc chấm tay.",
  AI_INPUT_TOO_LONG:
    "CV và mô tả công việc quá dài để mô hình AI đọc hết; hãy chấm tay.",
  AI_JOB_WITHDRAWN:
    "Hồ sơ, vị trí hoặc công ty đã được lưu trữ, CV đã được gỡ hoặc đồng ý xử lý dữ liệu không còn hiệu lực nên AI dừng lại.",
  AI_CV_TEXT_MISSING:
    "AI chưa có chữ của CV để đọc: CV chưa được đọc, hoặc không trang nào đọc được. Nếu chưa đọc, bấm “Đọc CV” ở mục “Thông tin trong CV” rồi bấm “Chạy lại”. Nếu đã đọc mà vẫn báo lỗi này, hãy tải lên bản PDF khác có lớp văn bản hoặc chấm tay.",
  AI_CV_TEXT_INVALID:
    "Không kiểm chứng được phần chữ đã đọc từ CV; hãy chấm tay.",
  AI_INPUT_INVALID: "Bộ tiêu chí hoặc dữ liệu đầu vào không dùng được cho AI.",
  AI_RUNNER_FAILED:
    "Lượt chạy AI gặp lỗi không mong đợi; hãy thử lại hoặc chấm tay.",
};

function unavailableMessage(reason: string | null): string {
  return (
    (reason ? UNAVAILABLE_REASONS[reason] : undefined) ??
    "Mô hình AI cục bộ hiện chưa sẵn sàng."
  );
}

function jobErrorMessage(errorCode: string | null | undefined): string {
  return (
    (errorCode ? JOB_ERROR_MESSAGES[errorCode] : undefined) ??
    "Lượt chạy AI không hoàn tất; bạn có thể thử chạy lại hoặc chấm tay."
  );
}

// What a reviewer needs to know when the CV the AI read is no longer the newest one.
function sourceNote(source: AiProposalSource): string | null {
  const version = String(source.version_number);
  if (source.state === "replaced") {
    return `CV của ứng viên đã có phiên bản mới hơn sau khi AI chạy. Các trích dẫn thuộc phiên bản ${version} mà AI đã đọc; bấm số trang sẽ mở đúng phiên bản đó. Hãy chạy lại AI nếu muốn đánh giá theo CV mới.`;
  }
  if (source.state === "unavailable") {
    return `Phiên bản ${version} của CV mà AI đã đọc đã bị gỡ hoặc không còn được phép mở, nên không mở được trang của các trích dẫn. Hãy chạy lại AI hoặc chấm tay theo CV hiện có.`;
  }
  return null;
}

function formatPercent(probability: number): string {
  const clamped = Math.max(0, Math.min(1, probability));
  return `${(clamped * 100).toLocaleString("vi-VN", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 1,
  })}%`;
}

function formatElapsed(milliseconds: number): string {
  const total = Math.max(0, Math.floor(milliseconds / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${String(minutes)}:${String(seconds).padStart(2, "0")}`;
}

// Counts the wait from when the job was created. The line is not live, so screen readers
// are not told the time every second.
function AiWaitTime({ since }: { since: string }) {
  const start = Date.parse(since);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => {
      window.clearInterval(timer);
    };
  }, []);
  return (
    <p aria-live="off" className="tabular-nums">
      Thường mất 3–5 phút
      {Number.isNaN(start) ? "." : ` · đã chờ ${formatElapsed(now - start)}`}
    </p>
  );
}

/**
 * The AI run and what it says about the CV as a whole: summary, points to verify,
 * interview questions and the probability of each level. Advice only: per-criterion
 * suggestions are used from the scoring tab, where staff decide every level.
 */
export function AiTab({
  ai,
  context,
  editable,
  reviewFirst,
  mustAttest,
  headingLevel,
  session,
  applicationId,
  canWrite,
}: {
  ai: AiProposalState;
  context: AssessmentContext;
  editable: boolean;
  /**
   * The CV has facts to review but none is confirmed yet. Every level needs a reviewed fact
   * as its basis, so a proposal cannot be used until the facts are reviewed.
   */
  reviewFirst: boolean;
  /** The CV has no citable facts and the person has not ticked the attestation box yet. */
  mustAttest: boolean;
  headingLevel: HeadingLevel;
  session: MemorySessionState;
  applicationId: string;
  canWrite: boolean;
}) {
  const redact = useRedact();
  // Focus goes here when a run is asked for: the button pressed is disabled until it ends.
  const liveRegion = useRef<HTMLDivElement>(null);
  const { proposal, job, state } = ai;
  const readinessText =
    ai.readinessNote === "unavailable"
      ? "Đã kiểm tra xong mô hình AI nhưng AI vẫn chưa khả dụng."
      : editable && ai.rubricReady
        ? "Đã kiểm tra xong mô hình AI. Bạn có thể chạy đề xuất AI."
        : "Đã kiểm tra xong mô hình AI; AI đã sẵn sàng.";
  const hasCurrentProposal =
    proposal !== null && proposal.source.state === "current";
  const runLabel =
    state === "running"
      ? "AI đang đánh giá…"
      : state === "failed"
        ? "Chạy lại"
        : hasCurrentProposal
          ? "Cho AI đọc lại"
          : "Cho AI đọc CV này";
  const runVariant =
    state === "failed" || hasCurrentProposal ? "outline" : "default";
  const titles = new Map(context.criteria.map((c) => [c.key, c.title]));
  const sourceNotice = proposal === null ? null : sourceNote(proposal.source);
  const withProbabilities =
    proposal?.criteria.filter((item) => item.probabilities !== null) ?? [];

  return (
    <section
      className="relative grid min-w-0 grid-cols-1 gap-3"
      aria-label="Đề xuất AI"
    >
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="grid min-w-0 flex-[1_1_14rem] gap-1">
          <LevelHeading
            level={headingLevel}
            className="m-0 text-[0.9375rem] font-bold leading-[1.35] text-foreground [overflow-wrap:anywhere]"
          >
            Đề xuất AI
          </LevelHeading>
          <p className="m-0 text-[0.8125rem] text-muted-foreground">
            Đề xuất của AI chỉ để tham khảo; nhân viên quyết định mức cuối cùng.
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant={runVariant}
          disabled={ai.runDisabled}
          onClick={() => {
            liveRegion.current?.focus();
            void ai.run();
          }}
        >
          <IconCpu className="size-4" aria-hidden="true" />
          {runLabel}
        </Button>
      </header>

      {reviewFirst && editable && ai.rubricReady && (
        <p className="m-0 text-[0.8125rem] text-muted-foreground" role="note">
          Xác nhận thông tin máy đọc từ CV ở tab Chấm điểm trước, rồi bấm “Dùng
          tất cả đề xuất”.
        </p>
      )}

      {mustAttest && editable && ai.rubricReady && proposal !== null && (
        <p className="m-0 text-[0.8125rem] text-muted-foreground" role="note">
          Đánh dấu ô “Tôi đã đọc CV và chấm theo CV này” ở tab Chấm điểm trước,
          rồi bấm “Dùng đề xuất” hoặc “Dùng tất cả đề xuất”.
        </p>
      )}

      {/* Keep the live region in the accessibility tree while empty so screen readers announce what appears in it. */}
      <div
        ref={liveRegion}
        aria-live="polite"
        tabIndex={-1}
        className="empty:absolute empty:size-px empty:overflow-hidden empty:[clip-path:inset(50%)] focus-visible:rounded-[var(--radius)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        {ai.requesting && state !== "running" && (
          <p className="m-0 text-[0.8125rem] text-muted-foreground">
            Đang gửi yêu cầu cho AI…
          </p>
        )}
        {state === "running" && (
          <div className="grid gap-1 rounded-[var(--radius)] border border-[color-mix(in_oklab,var(--brand-mark)_45%,var(--border))] bg-[color-mix(in_oklab,var(--accent)_65%,var(--card))] px-3.5 py-3 text-foreground [&_p]:m-0 [&_p]:text-[0.8125rem] [&_p]:text-foreground">
            <strong>AI đang đánh giá…</strong>
            {ai.busy !== null && (
              <p>
                AI đang đọc hồ sơ này cho một lượt sàng lọc theo bộ tiêu chí
                khác. Kết quả đó là ước tính trên bảng sàng lọc, không hiện ở
                đây; khi xong, bạn có thể chạy đề xuất AI theo bộ tiêu chí của
                hồ sơ.
              </p>
            )}
            {job?.state === "queued" && <p>Đang chờ đến lượt chạy.</p>}
            <p>
              Quá trình đánh giá có thể mất vài phút cho mỗi CV. Bạn vẫn có thể
              chấm thủ công ở tab Chấm điểm trong lúc chờ.
            </p>
            {job !== null &&
              (job.state === "queued" || job.state === "running") && (
                <AiWaitTime key={job.id} since={job.created_at} />
              )}
            {ai.busy !== null && (
              <AiWaitTime key={ai.busy.id} since={ai.busy.created_at} />
            )}
          </div>
        )}
        {state !== "running" &&
          !ai.checkingModels &&
          ai.readinessNote !== null && (
            <p className="m-0 text-[0.8125rem] text-muted-foreground">
              {readinessText}
            </p>
          )}
        {state !== "running" &&
          ai.finished === "proposal" &&
          proposal !== null && (
            <p className="m-0 text-[0.8125rem] text-muted-foreground">
              AI đã đề xuất xong lúc {formatTimestamp(proposal.created_at)}. Tóm
              tắt ở bên dưới; đề xuất cho từng tiêu chí ở tab Chấm điểm, nơi
              nhân viên quyết định mức.
            </p>
          )}
        {state !== "running" && ai.finished === "screening" && (
          <p className="m-0 text-[0.8125rem] text-muted-foreground">
            Lượt sàng lọc không còn giữ AI cho hồ sơ này. Bạn có thể chạy đề
            xuất AI theo bộ tiêu chí của hồ sơ.
          </p>
        )}
      </div>

      {state === "unavailable" && (
        <div
          className="grid gap-1 rounded-[var(--radius)] border border-border bg-muted px-3.5 py-3 text-foreground [&_p]:m-0 [&_p]:text-[0.8125rem] [&_p]:text-muted-foreground"
          role="note"
        >
          <strong>AI chưa khả dụng</strong>
          <p>
            {unavailableMessage(ai.unavailableReason)} Bạn vẫn có thể chấm thủ
            công theo bộ tiêu chí.
          </p>
        </div>
      )}

      {state === "failed" && (
        <div
          className="grid gap-1 rounded-[var(--radius)] border border-[color-mix(in_oklab,var(--destructive)_40%,var(--border))] bg-destructive-soft px-3.5 py-3 text-destructive-soft-fg [&_p]:m-0 [&_p]:text-[0.8125rem] [&_p]:text-destructive-soft-fg [&_strong]:text-destructive-soft-fg"
          role="alert"
        >
          <strong>Chạy đề xuất AI không thành công</strong>
          <p>{jobErrorMessage(ai.errorCode)}</p>
        </div>
      )}

      {ai.notice && (
        <p
          role="alert"
          className="m-0 rounded-[var(--radius)] border border-[color-mix(in_oklab,var(--destructive)_35%,var(--border))] bg-destructive-soft px-3 py-2.5 text-[0.8125rem] font-medium text-destructive-soft-fg"
        >
          {ai.notice}
        </p>
      )}

      {proposal !== null && (
        <div className="grid min-w-0 grid-cols-1 gap-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="m-0 text-[0.8125rem] text-muted-foreground">
              Tạo lúc{" "}
              <time dateTime={proposal.created_at} title={proposal.created_at}>
                {formatTimestamp(proposal.created_at)}
              </time>
              {proposal.rejected_quotes > 0 &&
                ` · ${String(proposal.rejected_quotes)} trích dẫn không khớp CV đã bị loại`}
            </p>
            {ai.stale && (
              <Badge variant="warning">Đề xuất từ lần chạy trước</Badge>
            )}
          </div>

          {sourceNotice !== null && (
            <p
              className="m-0 text-[0.8125rem] text-muted-foreground"
              role="note"
            >
              {sourceNotice}
            </p>
          )}

          <Accordion
            type="multiple"
            defaultValue={["summary", "verify", "questions"]}
            className="grid gap-2.5"
          >
            <AccordionItem value="summary">
              <AccordionTrigger>Tóm tắt</AccordionTrigger>
              <AccordionContent>
                <p className="m-0">
                  {redact(proposal.summary_vi) || "Chưa có nội dung tóm tắt."}
                </p>
              </AccordionContent>
            </AccordionItem>
            <AccordionItem value="verify">
              <AccordionTrigger>
                Điều cần xác minh ({proposal.verify_items_vi.length})
              </AccordionTrigger>
              <AccordionContent>
                {proposal.verify_items_vi.length > 0 ? (
                  <ul className="m-0 grid gap-1.5 ps-5">
                    {proposal.verify_items_vi.map((item, index) => (
                      <li key={`${String(index)}-${item}`}>{redact(item)}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="m-0 text-[0.8125rem] text-muted-foreground">
                    Chưa có mục cần xác minh thêm.
                  </p>
                )}
              </AccordionContent>
            </AccordionItem>
            <AccordionItem value="questions">
              <AccordionTrigger>
                Câu hỏi phỏng vấn ({proposal.interview_questions_vi.length})
              </AccordionTrigger>
              <AccordionContent>
                {proposal.interview_questions_vi.length > 0 ? (
                  <ul className="m-0 grid gap-1.5 ps-5">
                    {proposal.interview_questions_vi.map((item, index) => (
                      <li key={`${String(index)}-${item}`}>{redact(item)}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="m-0 text-[0.8125rem] text-muted-foreground">
                    Chưa có gợi ý câu hỏi phỏng vấn.
                  </p>
                )}
              </AccordionContent>
            </AccordionItem>
            {withProbabilities.length > 0 && (
              <AccordionItem value="probabilities">
                <AccordionTrigger>Chi tiết kỹ thuật</AccordionTrigger>
                <AccordionContent className="grid gap-2">
                  <p className="m-0 text-[0.8125rem] text-muted-foreground">
                    Phân bố xác suất các mức 1–5. Dấu ✓ đánh dấu mức AI chọn cho
                    từng tiêu chí.
                  </p>
                  <div
                    className="max-w-full overflow-x-auto focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring"
                    tabIndex={0}
                    role="region"
                    aria-label="Xác suất các mức theo tiêu chí, có thể cuộn ngang"
                  >
                    <table
                      className="w-full border-collapse text-[0.8125rem]"
                      aria-label="Xác suất các mức theo tiêu chí"
                    >
                      <thead>
                        <tr>
                          <th
                            scope="col"
                            className="border-b border-border px-2 py-1.5 text-left align-middle font-semibold text-muted-foreground"
                          >
                            Tiêu chí
                          </th>
                          {PROBABILITY_LEVELS.map((lvl) => (
                            <th
                              key={lvl}
                              scope="col"
                              className="border-b border-border px-2 py-1.5 text-right align-middle font-semibold whitespace-nowrap text-muted-foreground tabular-nums"
                            >
                              Mức {lvl}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {withProbabilities.map((item) => {
                          const title =
                            titles.get(item.criterion_key) ??
                            item.criterion_key;
                          return (
                            <tr key={item.criterion_key}>
                              <th
                                scope="row"
                                className="border-b border-border px-2 py-1.5 text-left align-middle font-medium text-foreground"
                              >
                                {title}
                              </th>
                              {PROBABILITY_LEVELS.map((lvl) => {
                                const raw = item.probabilities?.[lvl] ?? 0;
                                const text = formatPercent(raw);
                                // Bold alone is not read out: the name and a mark say it too.
                                const chosen =
                                  item.level !== null &&
                                  String(item.level) === lvl;
                                return (
                                  <td
                                    key={lvl}
                                    aria-label={`${title}, mức ${lvl}: ${text}${chosen ? " (AI chọn)" : ""}`}
                                    className={
                                      chosen
                                        ? "border-b border-border px-2 py-1.5 text-right align-middle font-mono font-bold whitespace-nowrap text-[var(--brand-text)] tabular-nums"
                                        : "border-b border-border px-2 py-1.5 text-right align-middle font-mono whitespace-nowrap tabular-nums"
                                    }
                                  >
                                    {text}
                                    {chosen && (
                                      <span aria-hidden="true"> ✓</span>
                                    )}
                                  </td>
                                );
                              })}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </AccordionContent>
              </AccordionItem>
            )}
          </Accordion>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
        <p className="m-0 text-[0.8125rem] text-muted-foreground">
          Kiểm tra xem AI có đọc khác đi khi đổi thông tin cá nhân không.
        </p>
        <FairnessCheckButton
          session={session}
          applicationId={applicationId}
          canWrite={canWrite}
        />
      </div>
    </section>
  );
}

function QuotePdfAside({
  initialPage,
  goTo,
  session,
  target,
  documentId,
  canWrite,
}: {
  initialPage: number;
  goTo: (page: number) => void;
  session: MemorySessionState;
  target: PdfTarget;
  documentId: string;
  canWrite: boolean;
}) {
  const jumped = useRef(false);
  useEffect(() => {
    if (!jumped.current && initialPage >= 1) {
      jumped.current = true;
      goTo(initialPage);
    }
  }, [initialPage, goTo]);

  return (
    <PdfFacts
      session={session}
      target={target}
      documentId={documentId}
      canWrite={canWrite}
      goTo={goTo}
    />
  );
}

/** One CV upload in a dialog, turned to the cited page, with its extracted facts beside it. */
export function QuotePdfDialog({
  viewer,
  close,
  session,
  canWrite,
}: {
  viewer: QuoteViewer | null;
  close: () => void;
  session: MemorySessionState;
  canWrite: boolean;
}) {
  if (!viewer) return null;
  return (
    <PdfViewer
      key={`${viewer.record.id}:${String(viewer.page)}`}
      session={session}
      target={viewer.target}
      record={viewer.record}
      close={close}
      returnFocusTo={viewer.opener}
      aside={(goTo) => (
        <QuotePdfAside
          initialPage={viewer.page}
          goTo={goTo}
          session={session}
          target={viewer.target}
          documentId={viewer.record.id}
          canWrite={canWrite}
        />
      )}
    />
  );
}
