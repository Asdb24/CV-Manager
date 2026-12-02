import { useContext, useEffect, useRef, useState } from "react";
import {
  AssessmentRequestError,
  type AiCriterionProposal,
  type AiCriterionReason,
  type AiCriterionStatus,
  type AiJob,
  type AiProposal,
  type AiProposalSource,
  type AiQuoteKind,
  type AssessmentContext,
  type AssessmentRepository,
} from "@cv/api-client/assessment";
import type { MemorySessionState } from "@cv/api-client/session";
import { Badge } from "@cv/ui/reference/components/ui/badge";
import { Button } from "@cv/ui/reference/components/ui/button";
import { listPdfs, type PdfRecord, type PdfTarget } from "../documents/client";
import { PdfFacts } from "../documents/facts";
import { CvAiSource, CvPageTarget } from "../documents/page-target";
import { PdfViewer } from "../documents/viewer";
import { formatTimestamp } from "../format";
import { deeper, LevelHeading, type HeadingLevel } from "../heading-level";

const POLL_INTERVAL_MS = 3500;
const PROBABILITY_LEVELS = ["1", "2", "3", "4", "5"] as const;

const UNAVAILABLE_REASONS: Record<string, string> = {
  AI_DISABLED: "Tính năng đề xuất AI đang tắt trong cấu hình hệ thống.",
  LOCAL_AI_RUNTIME_MISSING: "Thiếu chương trình chạy mô hình AI trên máy.",
  LOCAL_AI_MODEL_MISSING: "Chưa cài đặt đầy đủ tệp mô hình AI trên máy.",
  LOCAL_AI_MODEL_CORRUPT: "Tệp mô hình AI bị hỏng hoặc không khớp mã kiểm tra.",
  LOCAL_AI_PROMPT_MISMATCH:
    "Cấu hình chỉ thị AI chưa khớp bản kiểm định hiện tại.",
  LOCAL_AI_CHECKING:
    "Hệ thống đang kiểm tra tệp mô hình AI; trang sẽ tự cập nhật khi kiểm tra xong.",
  LOCAL_AI_RUNNER_STOPPED:
    "Trình chạy AI cục bộ đang dừng hoạt động. Cần khởi động lại dịch vụ: đóng ứng dụng rồi mở lại bằng lệnh khởi động dịch vụ và ứng dụng.",
};

// Reasons that clear by themselves: the API hashes the pinned models in the background after
// it starts. The others need someone to fix the installation and restart the API.
const TRANSIENT_REASONS: ReadonlySet<string> = new Set(["LOCAL_AI_CHECKING"]);

function readinessReason(context: AssessmentContext): string | null {
  return context.ai === "unavailable"
    ? (context.ai_reason ?? "AI_DISABLED")
    : null;
}

// Mirrors MESSAGES_VI from apps/worker/src/cv_worker/local_ai/supervisor.py.
const JOB_ERROR_MESSAGES: Record<string, string> = {
  AI_RUNTIME_MISSING: "Thiếu chương trình chạy mô hình AI.",
  AI_MODEL_MISSING: "Thiếu tệp mô hình AI.",
  AI_MODEL_CORRUPT: "Tệp mô hình AI bị hỏng hoặc không khớp mã kiểm tra.",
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
  AI_CV_TEXT_MISSING:
    "AI chưa có chữ của CV để đọc: CV chưa được trích xuất, hoặc không trang nào đọc được. Nếu chưa trích xuất, bấm “Trích xuất dữ kiện” ở mục “Dữ kiện trong CV” rồi bấm “Chạy lại”. Nếu đã trích xuất mà vẫn báo lỗi này, hãy tải lên bản PDF khác có lớp văn bản hoặc chấm tay.",
  AI_CV_TEXT_INVALID:
    "Không kiểm chứng được phần chữ đã trích xuất của CV; hãy chấm tay.",
  AI_INPUT_INVALID: "Bộ tiêu chí hoặc dữ liệu đầu vào không dùng được cho AI.",
  AI_RUNNER_FAILED:
    "Lượt chạy AI gặp lỗi không mong đợi; hãy thử lại hoặc chấm tay.",
};

const CRITERION_STATUS_LABELS: Record<AiCriterionStatus, string> = {
  MATCH: "Khớp",
  PARTIAL: "Khớp một phần",
  NOT_SHOWN: "CV chưa thể hiện",
  UNKNOWN: "Chưa rõ",
};

const CRITERION_REASON_LABELS: Partial<Record<AiCriterionReason, string>> = {
  no_quotes: "Không có trích dẫn hợp lệ",
  low_confidence: "AI chưa đủ chắc chắn",
  declared_only: "CV chỉ liệt kê, mức bị giới hạn",
};

const QUOTE_KIND_LABELS: Record<AiQuoteKind, string> = {
  DECLARED: "Chỉ liệt kê",
  CONTEXTUAL: "Có ngữ cảnh",
  SUPPORTED: "Có sản phẩm/kết quả",
};

function viewable(record: PdfRecord): boolean {
  return (
    !record.removed_at &&
    !record.invalidated_at &&
    record.security_state === "not_required"
  );
}

// What a reviewer needs to know when the CV the AI read is no longer the newest one.
function sourceNote(source: AiProposalSource): string | null {
  const version = String(source.version_number);
  if (source.state === "replaced") {
    return `CV của ứng viên đã có phiên bản mới hơn sau khi AI chạy. Các trích dẫn dưới đây thuộc phiên bản ${version} mà AI đã đọc; bấm số trang sẽ mở đúng phiên bản đó. Hãy chạy lại AI nếu muốn đánh giá theo CV mới.`;
  }
  if (source.state === "unavailable") {
    return `Phiên bản ${version} của CV mà AI đã đọc đã bị gỡ hoặc không còn được phép mở, nên không mở được trang của các trích dẫn dưới đây. Hãy chạy lại AI hoặc chấm tay theo CV hiện có.`;
  }
  return null;
}

function missingSourceText(source: AiProposalSource): string {
  return `Không mở được phiên bản ${String(source.version_number)} của CV mà AI đã đọc: tệp đã bị gỡ hoặc không còn được phép mở. Hệ thống không mở phiên bản khác vì số trang của trích dẫn có thể không khớp.`;
}

function unavailableMessage(reason: string | null): string {
  return (
    (reason ? UNAVAILABLE_REASONS[reason] : undefined) ??
    "Mô hình AI cục bộ hiện chưa sẵn sàng."
  );
}

function jobErrorMessage(errorCode: string | null): string {
  return (
    (errorCode ? JOB_ERROR_MESSAGES[errorCode] : undefined) ??
    "Lượt chạy AI không hoàn tất; bạn có thể thử chạy lại hoặc chấm tay."
  );
}

function outcomeUnknown(status: number): boolean {
  return status === 0 || status === 408 || status === 429 || status >= 500;
}

function formatPercent(probability: number): string {
  const clamped = Math.max(0, Math.min(1, probability));
  const percent = clamped * 100;
  return `${percent.toLocaleString("vi-VN", {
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
    <p aria-live="off">
      Thường mất 3–5 phút
      {Number.isNaN(start) ? "." : ` · đã chờ ${formatElapsed(now - start)}`}
    </p>
  );
}

// Stable callback reference so PdfViewer effects do not rerun on parent renders.
const noopPreview = () => undefined;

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

export interface AiProposalBlockProps {
  session: MemorySessionState;
  repository: AssessmentRepository;
  applicationId: string;
  context: AssessmentContext;
  editable: boolean;
  canWrite: boolean;
  saving: boolean;
  appliedProposalId: string | null;
  appliedCriteria: ReadonlySet<string>;
  onApplyCriterion: (
    proposal: AiProposal,
    criterion: AiCriterionProposal,
  ) => void;
  onApplyAll: (proposal: AiProposal) => void;
  onClearApplied: () => void;
  /**
   * The CV has facts to review but none is confirmed yet. Every level needs a reviewed fact
   * as its basis, so a proposal cannot be used until the facts are reviewed and AI runs again.
   */
  reviewFirst?: boolean;
  /** Rank of the block heading; its sections go one deeper. */
  headingLevel?: HeadingLevel;
}

export function AiProposalBlock({
  session,
  repository,
  applicationId,
  context,
  editable,
  canWrite,
  saving,
  appliedProposalId,
  appliedCriteria,
  onApplyCriterion,
  onApplyAll,
  onClearApplied,
  reviewFirst = false,
  headingLevel = 5,
}: AiProposalBlockProps) {
  const sectionLevel = deeper(headingLevel);
  const [unavailableReason, setUnavailableReason] = useState<string | null>(
    readinessReason(context),
  );
  const [job, setJob] = useState<AiJob | null>(context.job);
  const [proposal, setProposal] = useState<AiProposal | null>(context.proposal);
  const [requesting, setRequesting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  // Said once in the live region when the model check finishes while the page is open.
  const [readinessNote, setReadinessNote] = useState<
    "ready" | "unavailable" | null
  >(null);
  const [openingPdf, setOpeningPdf] = useState(false);
  const [pdfViewer, setPdfViewer] = useState<{
    target: PdfTarget;
    record: PdfRecord;
    page: number;
  } | null>(null);

  // Reused when an AI start request outcome is unknown.
  const pendingKey = useRef<string | null>(null);
  const pdfCache = useRef<{ target: PdfTarget; record: PdfRecord } | null>(
    null,
  );
  const pdfAbort = useRef<AbortController | null>(null);
  // Set when the screen shows the CV beside this block: quotes turn that view.
  const showCvPage = useContext(CvPageTarget);
  // Told which upload the newest proposal read, so that view can name it after a new run.
  const reportSource = useContext(CvAiSource);
  const source = proposal?.source;
  useEffect(() => {
    if (source) reportSource?.(source);
  }, [source, reportSource]);

  // Sync baseline state whenever assessment context refreshes from the server.
  useEffect(() => {
    setUnavailableReason(readinessReason(context));
    if (context.job !== null) setJob(context.job);
    if (context.proposal !== null) setProposal(context.proposal);
  }, [context]);

  // Fetch the latest AI job and proposal on mount so existing proposals or failed jobs appear immediately.
  useEffect(() => {
    const controller = new AbortController();
    void repository
      .latestAi(applicationId, controller.signal)
      .then((latest) => {
        if (controller.signal.aborted) return;
        if (latest.job !== null || latest.proposal !== null) {
          setJob(latest.job);
          setProposal(latest.proposal);
        }
      })
      .catch(() => {
        // Keep initial context state if the background check fails.
      });
    return () => {
      controller.abort();
    };
  }, [repository, applicationId]);

  useEffect(() => {
    return () => {
      pdfAbort.current?.abort();
    };
  }, []);

  const effectiveState: "unavailable" | "running" | "failed" | "idle" =
    unavailableReason !== null
      ? "unavailable"
      : job?.state === "queued" || job?.state === "running"
        ? "running"
        : job?.state === "failed"
          ? "failed"
          : !job && context.ai === "running"
            ? "running"
            : !job && context.ai === "failed"
              ? "failed"
              : "idle";

  const activeErrorCode =
    effectiveState === "failed" ? (job?.error_code ?? context.ai_reason) : null;

  // Poll latest AI status every 3.5 seconds while a job is queued or running.
  useEffect(() => {
    if (effectiveState !== "running") return;
    const controller = new AbortController();
    let timer: number | undefined;

    const poll = async () => {
      try {
        const latest = await repository.latestAi(
          applicationId,
          controller.signal,
        );
        if (controller.signal.aborted) return;
        if (latest.job !== null || latest.proposal !== null) {
          setJob(latest.job);
          setProposal(latest.proposal);
        }
        if (
          latest.job?.state === "completed" ||
          latest.job?.state === "failed"
        ) {
          return;
        }
      } catch {
        if (controller.signal.aborted) return;
      }
      timer = window.setTimeout(() => {
        void poll();
      }, POLL_INTERVAL_MS);
    };

    timer = window.setTimeout(() => {
      void poll();
    }, POLL_INTERVAL_MS);

    return () => {
      controller.abort();
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [effectiveState, repository, applicationId]);

  // While the API is still checking the model files, read readiness again at the same pace
  // until it gives a lasting answer. Only the AI fields are taken from the fresh context, so
  // the staff's unsaved manual scoring is never replaced.
  const checkingModels =
    unavailableReason !== null && TRANSIENT_REASONS.has(unavailableReason);
  useEffect(() => {
    if (!checkingModels) return;
    const controller = new AbortController();
    let timer: number | undefined;

    const poll = async () => {
      try {
        const fresh = await repository.context(
          applicationId,
          controller.signal,
        );
        if (controller.signal.aborted) return;
        const reason = readinessReason(fresh);
        if (reason === null || !TRANSIENT_REASONS.has(reason)) {
          setUnavailableReason(reason);
          if (fresh.job !== null) setJob(fresh.job);
          if (fresh.proposal !== null) setProposal(fresh.proposal);
          setReadinessNote(reason === null ? "ready" : "unavailable");
          return;
        }
      } catch {
        if (controller.signal.aborted) return;
      }
      timer = window.setTimeout(() => {
        void poll();
      }, POLL_INTERVAL_MS);
    };

    timer = window.setTimeout(() => {
      void poll();
    }, POLL_INTERVAL_MS);

    return () => {
      controller.abort();
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [checkingModels, repository, applicationId]);

  async function runAi() {
    setRequesting(true);
    setNotice(null);
    setReadinessNote(null);
    pendingKey.current ??= crypto.randomUUID();
    try {
      const created = await repository.requestAi(
        applicationId,
        pendingKey.current,
      );
      pendingKey.current = null;
      setUnavailableReason(null);
      setJob(created);
      if (created.state === "completed") {
        const latest = await repository.latestAi(applicationId);
        setJob(latest.job);
        setProposal(latest.proposal);
      }
    } catch (error) {
      const failure = error instanceof AssessmentRequestError ? error : null;
      if (!failure || !outcomeUnknown(failure.status)) {
        pendingKey.current = null;
      }
      if (failure?.status === 409 && failure.code === "AI_UNAVAILABLE") {
        setUnavailableReason(failure.reason ?? "AI_DISABLED");
      } else if (failure?.status === 409 && failure.code === "AI_BUSY") {
        // AI_BUSY means this application already has a queued or running job:
        // show that job (the running state polls it) instead of starting another.
        try {
          const latest = await repository.latestAi(applicationId);
          if (latest.job === null) throw new Error("AI_JOB_NOT_FOUND");
          setJob(latest.job);
          setProposal(latest.proposal);
        } catch {
          setNotice(
            "AI đang chạy cho hồ sơ này nhưng chưa đọc được trạng thái. Hãy thử lại.",
          );
        }
      } else {
        setNotice(
          failure?.detail ?? "Chưa khởi chạy được đề xuất AI. Hãy thử lại.",
        );
      }
    } finally {
      setRequesting(false);
    }
  }

  // Opens the upload the proposal was made from: quote pages and offsets belong to it, so
  // a newer or another upload is never opened in its place.
  async function openQuotePage(source: AiProposalSource, page: number) {
    setNotice(null);
    const missing = missingSourceText(source);
    if (source.state === "unavailable") {
      setNotice(missing);
      return;
    }
    const cached = pdfCache.current;
    if (cached?.record.id === source.document_id) {
      setPdfViewer({ ...cached, page });
      return;
    }
    pdfAbort.current?.abort();
    const controller = new AbortController();
    pdfAbort.current = controller;
    setOpeningPdf(true);
    try {
      const applicationResult = await session
        .client()
        .GET("/staff/v1/applications/{application_id}", {
          params: { path: { application_id: applicationId } },
          signal: controller.signal,
        });
      if (!applicationResult.response.ok || !applicationResult.data) {
        setNotice("Không tìm thấy thông tin hồ sơ để mở tệp PDF.");
        return;
      }
      const candidateId = applicationResult.data.candidate_id;
      const candidateResult = await session
        .client()
        .GET("/staff/v1/candidates/{candidate_id}", {
          params: { path: { candidate_id: candidateId } },
          signal: controller.signal,
        });
      if (!candidateResult.response.ok || !candidateResult.data) {
        setNotice("Không đọc được thông tin ứng viên để mở tệp PDF.");
        return;
      }
      const target: PdfTarget = {
        candidate_id: candidateId,
        revision: candidateResult.data.revision,
      };
      let record: PdfRecord | undefined;
      let after: number | undefined;
      do {
        const pdfPage = await listPdfs(
          session,
          target,
          controller.signal,
          after,
        );
        if (controller.signal.aborted) return;
        record = pdfPage.items.find((item) => item.id === source.document_id);
        after = pdfPage.next_after ?? undefined;
      } while (record === undefined && after !== undefined);
      if (record === undefined || !viewable(record)) {
        setNotice(missing);
        return;
      }
      pdfCache.current = { target, record };
      setPdfViewer({ target, record, page });
    } catch {
      if (!controller.signal.aborted) {
        setNotice("Chưa mở được tài liệu PDF. Hãy thử lại.");
      }
    } finally {
      if (!controller.signal.aborted) setOpeningPdf(false);
    }
  }

  const rubricReady = context.unavailable_reason === null;
  const runDisabled =
    effectiveState === "unavailable" ||
    effectiveState === "running" ||
    requesting ||
    !editable ||
    !rubricReady;

  // Invites a run only when this staff member can start one for this application now.
  const readinessText =
    readinessNote === "unavailable"
      ? "Đã kiểm tra xong mô hình AI nhưng AI vẫn chưa khả dụng."
      : editable && rubricReady
        ? "Đã kiểm tra xong mô hình AI. Bạn có thể chạy đề xuất AI."
        : "Đã kiểm tra xong mô hình AI; AI đã sẵn sàng.";

  const runButtonLabel =
    effectiveState === "failed"
      ? "Chạy lại"
      : effectiveState === "running"
        ? "AI đang đánh giá…"
        : "Chạy đề xuất AI";

  const isStaleProposal =
    proposal !== null && job !== null && proposal.job_id !== job.id;

  const proposalApplied =
    proposal !== null && appliedProposalId === proposal.id;

  const sourceNotice = proposal === null ? null : sourceNote(proposal.source);
  const sourceUnavailable = proposal?.source.state === "unavailable";

  const usableFactIds = new Set(context.facts.map((fact) => fact.review_id));
  const criterionTitles = new Map(
    context.criteria.map((criterion) => [criterion.key, criterion.title]),
  );

  return (
    <section className="ai-proposal-panel" aria-label="Đề xuất AI">
      <header className="ai-proposal-header">
        <div className="ai-proposal-title-group">
          <LevelHeading level={headingLevel} className="ai-proposal-title">
            Đề xuất AI
          </LevelHeading>
          <p className="ai-proposal-disclaimer">
            Đề xuất của AI chỉ để tham khảo; nhân viên quyết định mức cuối cùng.
          </p>
        </div>
        <div className="ai-proposal-actions">
          {proposal !== null && rubricReady && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!editable || saving || reviewFirst}
              onClick={() => {
                onApplyAll(proposal);
              }}
            >
              Dùng tất cả đề xuất
            </Button>
          )}
          {appliedProposalId !== null && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={!editable || saving}
              onClick={onClearApplied}
            >
              Bỏ gắn đề xuất AI
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            variant={effectiveState === "failed" ? "outline" : "default"}
            disabled={runDisabled}
            aria-label={runButtonLabel}
            onClick={() => {
              void runAi();
            }}
          >
            {runButtonLabel}
          </Button>
        </div>
      </header>

      {reviewFirst && editable && rubricReady && (
        <p className="ai-proposal-note" role="note">
          {proposal !== null
            ? "Chưa dùng được đề xuất AI vì CV chưa có dữ kiện nào được duyệt, mà mỗi mức cần ít nhất một dữ kiện làm căn cứ. Duyệt dữ kiện ở mục “Dữ kiện trong CV” trước, rồi chạy lại AI để AI gắn căn cứ cho từng mức."
            : "Nên duyệt dữ kiện ở mục “Dữ kiện trong CV” trước khi chạy AI. Mỗi mức cần ít nhất một dữ kiện đã duyệt làm căn cứ, nên đề xuất chạy khi chưa duyệt sẽ không dùng được."}
        </p>
      )}

      {appliedProposalId !== null && !proposalApplied && (
        <p className="ai-proposal-note" role="note">
          Đang gắn đề xuất từ lần chạy trước. Chọn “Dùng tất cả đề xuất” để gắn
          đề xuất đang hiện, hoặc chọn “Bỏ gắn đề xuất AI”.
        </p>
      )}

      <div aria-live="polite" className="ai-proposal-live">
        {effectiveState === "running" && (
          <div className="ai-proposal-status ai-proposal-status-running">
            <strong>AI đang đánh giá…</strong>
            {job?.state === "queued" && <p>Đang chờ đến lượt chạy.</p>}
            <p>
              Quá trình đánh giá có thể mất vài phút cho mỗi CV. Bạn vẫn có thể
              chấm thủ công trong lúc chờ.
            </p>
            {job !== null &&
              (job.state === "queued" || job.state === "running") && (
                <AiWaitTime key={job.id} since={job.created_at} />
              )}
          </div>
        )}
        {effectiveState !== "running" &&
          !checkingModels &&
          readinessNote !== null && (
            <p className="ai-proposal-note">{readinessText}</p>
          )}
      </div>

      {effectiveState === "unavailable" && (
        <div className="ai-proposal-status" role="note">
          <strong>AI chưa khả dụng</strong>
          <p>
            {unavailableMessage(unavailableReason)} Bạn vẫn có thể chấm thủ công
            theo bộ tiêu chí.
          </p>
        </div>
      )}

      {effectiveState === "failed" && (
        <div
          className="ai-proposal-status ai-proposal-status-error"
          role="alert"
        >
          <strong>Chạy đề xuất AI không thành công</strong>
          <p>{jobErrorMessage(activeErrorCode)}</p>
        </div>
      )}

      {notice && (
        <p role="alert" className="application-feedback ai-proposal-notice">
          {notice}
        </p>
      )}

      {proposal !== null && (
        <div className="ai-proposal-body">
          <div className="ai-proposal-meta-row">
            <p className="ai-proposal-meta">
              Tạo lúc{" "}
              <time dateTime={proposal.created_at}>
                {formatTimestamp(proposal.created_at)}
              </time>
              {proposal.rejected_quotes > 0 &&
                ` · ${String(proposal.rejected_quotes)} trích dẫn không khớp CV đã bị loại`}
            </p>
            {isStaleProposal && (
              <Badge variant="outline" className="ai-stale-badge">
                Đề xuất từ lần chạy trước
              </Badge>
            )}
          </div>

          {sourceNotice !== null && (
            <p className="ai-proposal-note" role="note">
              {sourceNotice}
            </p>
          )}

          <div className="ai-general-grid">
            <section
              className="ai-general-card"
              aria-label="Tóm tắt đề xuất AI"
            >
              <LevelHeading level={sectionLevel} className="ai-section-title">
                Tóm tắt
              </LevelHeading>
              <p>{proposal.summary_vi || "Chưa có nội dung tóm tắt."}</p>
            </section>

            <section className="ai-general-card" aria-label="Điều cần xác minh">
              <LevelHeading level={sectionLevel} className="ai-section-title">
                Điều cần xác minh
              </LevelHeading>
              {proposal.verify_items_vi.length > 0 ? (
                <ul>
                  {proposal.verify_items_vi.map((item, index) => (
                    <li key={`${String(index)}-${item}`}>{item}</li>
                  ))}
                </ul>
              ) : (
                <p className="application-help">
                  Chưa có mục cần xác minh thêm.
                </p>
              )}
            </section>

            <section className="ai-general-card" aria-label="Câu hỏi phỏng vấn">
              <LevelHeading level={sectionLevel} className="ai-section-title">
                Câu hỏi phỏng vấn
              </LevelHeading>
              {proposal.interview_questions_vi.length > 0 ? (
                <ul>
                  {proposal.interview_questions_vi.map((item, index) => (
                    <li key={`${String(index)}-${item}`}>{item}</li>
                  ))}
                </ul>
              ) : (
                <p className="application-help">
                  Chưa có gợi ý câu hỏi phỏng vấn.
                </p>
              )}
            </section>
          </div>

          <div
            className="ai-criteria-list"
            role="list"
            aria-label="Phiếu giải thích theo tiêu chí"
          >
            {proposal.criteria.map((item) => {
              const title =
                criterionTitles.get(item.criterion_key) ?? item.criterion_key;
              const statusLabel = CRITERION_STATUS_LABELS[item.status];
              const reasonLabel = CRITERION_REASON_LABELS[item.reason];
              const hasLevel = typeof item.level === "number";
              const usableSuggestedCount = item.suggested_review_ids.filter(
                (id) => usableFactIds.has(id),
              ).length;
              const applyDisabled =
                !editable ||
                saving ||
                !rubricReady ||
                reviewFirst ||
                (!hasLevel && usableSuggestedCount === 0);
              const criterionApplied =
                proposalApplied && appliedCriteria.has(item.criterion_key);
              const probabilities = item.probabilities;

              return (
                <article
                  key={item.criterion_key}
                  className="ai-criterion-card"
                  role="listitem"
                  aria-label={`Đề xuất AI cho tiêu chí ${title}`}
                >
                  <header className="ai-criterion-header">
                    <div className="ai-criterion-heading">
                      <LevelHeading
                        level={sectionLevel}
                        className="ai-section-title"
                      >
                        {title}
                      </LevelHeading>
                      <div className="ai-criterion-badges">
                        <Badge
                          variant={
                            item.status === "MATCH"
                              ? "default"
                              : item.status === "PARTIAL"
                                ? "secondary"
                                : "outline"
                          }
                        >
                          {statusLabel}
                        </Badge>
                        <span className="ai-criterion-level">
                          {hasLevel
                            ? `Mức đề xuất: ${String(item.level)}/5`
                            : "Chưa rõ"}
                        </span>
                        {reasonLabel && (
                          <span className="ai-criterion-reason">
                            ({reasonLabel})
                          </span>
                        )}
                      </div>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant={criterionApplied ? "secondary" : "outline"}
                      disabled={applyDisabled}
                      aria-label={`Dùng đề xuất cho ${title}`}
                      onClick={() => {
                        onApplyCriterion(proposal, item);
                      }}
                    >
                      Dùng đề xuất
                    </Button>
                  </header>

                  {item.explanation_vi.trim() !== "" && (
                    <div className="ai-criterion-section">
                      <strong>Giải thích</strong>
                      <p>{item.explanation_vi}</p>
                    </div>
                  )}

                  {item.missing_vi.trim() !== "" && (
                    <div className="ai-criterion-section">
                      <strong>Thông tin còn thiếu</strong>
                      <p>{item.missing_vi}</p>
                    </div>
                  )}

                  {item.jd_keywords.length > 0 && (
                    <div className="ai-criterion-section">
                      <strong>Từ khóa mô tả công việc</strong>
                      <ul
                        className="ai-keyword-list"
                        aria-label={`Từ khóa của ${title}`}
                      >
                        {item.jd_keywords.map((keyword, index) => (
                          <li key={`${String(index)}-${keyword}`}>
                            <Badge
                              variant="outline"
                              className="ai-keyword-chip"
                            >
                              {keyword}
                            </Badge>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {item.quotes.length > 0 && (
                    <div className="ai-criterion-section">
                      <strong>Trích dẫn trong CV</strong>
                      <ul className="ai-quote-list">
                        {item.quotes.map((quote, index) => (
                          <li
                            key={`${String(quote.page)}-${String(quote.start)}-${String(index)}`}
                            className="ai-quote-item"
                          >
                            <blockquote className="ai-quote-text">
                              {quote.text}
                            </blockquote>
                            <div className="ai-quote-meta">
                              <Badge variant="secondary">
                                {QUOTE_KIND_LABELS[quote.kind]}
                              </Badge>
                              <Button
                                type="button"
                                variant="link"
                                size="sm"
                                className="ai-quote-page-btn"
                                disabled={openingPdf || sourceUnavailable}
                                aria-label={
                                  showCvPage
                                    ? `Xem trang ${String(quote.page)} trong CV`
                                    : `Mở PDF tại trang ${String(quote.page)}`
                                }
                                onClick={() => {
                                  if (!showCvPage) {
                                    void openQuotePage(
                                      proposal.source,
                                      quote.page,
                                    );
                                  } else if (
                                    proposal.source.state === "unavailable"
                                  ) {
                                    setNotice(
                                      missingSourceText(proposal.source),
                                    );
                                  } else {
                                    setNotice(null);
                                    showCvPage({
                                      documentId: proposal.source.document_id,
                                      page: quote.page,
                                      quote: quote.text,
                                    });
                                  }
                                }}
                              >
                                {showCvPage ? "Xem trang" : "Trang"}{" "}
                                {quote.page}
                              </Button>
                            </div>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {probabilities !== null && (
                    <details className="ai-probabilities">
                      <summary>Phân bố xác suất các mức 1–5</summary>
                      <table
                        className="ai-prob-table"
                        aria-label={`Xác suất các mức cho ${title}`}
                      >
                        <thead>
                          <tr>
                            <th scope="col">Mức</th>
                            <th scope="col">Biểu đồ</th>
                            <th scope="col">Tỉ lệ</th>
                          </tr>
                        </thead>
                        <tbody>
                          {PROBABILITY_LEVELS.map((lvl) => {
                            const raw = probabilities[lvl] ?? 0;
                            const pctNumber = Math.max(
                              0,
                              Math.min(100, raw * 100),
                            );
                            const pctText = formatPercent(raw);
                            return (
                              <tr key={lvl}>
                                <th scope="row">Mức {lvl}</th>
                                <td>
                                  <div
                                    className="ai-prob-track"
                                    aria-hidden="true"
                                  >
                                    <div
                                      className="ai-prob-fill"
                                      style={{
                                        width: `${String(pctNumber)}%`,
                                      }}
                                    />
                                  </div>
                                </td>
                                <td aria-label={`Mức ${lvl}: ${pctText}`}>
                                  {pctText}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </details>
                  )}
                </article>
              );
            })}
          </div>
        </div>
      )}

      {pdfViewer && (
        <PdfViewer
          key={`${pdfViewer.record.id}:${String(pdfViewer.page)}`}
          session={session}
          target={pdfViewer.target}
          record={pdfViewer.record}
          close={() => {
            setPdfViewer(null);
          }}
          onPreview={noopPreview}
          aside={(goTo) => (
            <QuotePdfAside
              initialPage={pdfViewer.page}
              goTo={goTo}
              session={session}
              target={pdfViewer.target}
              documentId={pdfViewer.record.id}
              canWrite={canWrite}
            />
          )}
        />
      )}
    </section>
  );
}
