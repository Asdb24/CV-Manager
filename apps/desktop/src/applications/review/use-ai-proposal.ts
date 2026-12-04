import { useContext, useEffect, useRef, useState } from "react";
import {
  AssessmentRequestError,
  type AiJob,
  type AiProposal,
  type AiProposalSource,
  type AssessmentContext,
  type AssessmentRepository,
} from "@cv/api-client/assessment";
import type { MemorySessionState } from "@cv/api-client/session";
import {
  listPdfs,
  type PdfRecord,
  type PdfTarget,
} from "../../documents/client";
import { CvAiSource, CvPageTarget } from "../../documents/page-target";

const POLL_INTERVAL_MS = 3500;

// Reasons that clear by themselves: the API hashes the pinned models in the background after
// it starts. The others need someone to fix the installation and restart the API.
const TRANSIENT_REASONS: ReadonlySet<string> = new Set(["LOCAL_AI_CHECKING"]);

function readinessReason(context: AssessmentContext): string | null {
  return context.ai === "unavailable"
    ? (context.ai_reason ?? "AI_DISABLED")
    : null;
}

function outcomeUnknown(status: number): boolean {
  return status === 0 || status === 408 || status === 429 || status >= 500;
}

function viewable(record: PdfRecord): boolean {
  return (
    !record.removed_at &&
    !record.invalidated_at &&
    record.security_state === "not_required"
  );
}

export function missingSourceText(source: AiProposalSource): string {
  return `Không mở được phiên bản ${String(source.version_number)} của CV mà AI đã đọc: tệp đã bị gỡ hoặc không còn được phép mở. Hệ thống không mở phiên bản khác vì số trang của trích dẫn có thể không khớp.`;
}

export type AiRunState = "unavailable" | "running" | "failed" | "idle";
export type QuoteViewer = {
  target: PdfTarget;
  record: PdfRecord;
  page: number;
};

/**
 * The newest AI job and proposal of one application: requests a run, polls while it runs or
 * while the model files are being checked, and opens quoted CV pages. It lives above the tabs
 * of the review panel, so polling goes on whichever tab is shown.
 */
export function useAiProposal({
  session,
  repository,
  applicationId,
  context,
  editable,
}: {
  session: MemorySessionState;
  repository: AssessmentRepository;
  applicationId: string;
  /** Null until the assessment context was read. */
  context: AssessmentContext | null;
  editable: boolean;
}) {
  const [unavailableReason, setUnavailableReason] = useState<string | null>(
    null,
  );
  const [job, setJob] = useState<AiJob | null>(null);
  const [proposal, setProposal] = useState<AiProposal | null>(null);
  const [requesting, setRequesting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [quoteNotice, setQuoteNotice] = useState<string | null>(null);
  // Said once in the live region when the model check finishes while the page is open.
  const [readinessNote, setReadinessNote] = useState<
    "ready" | "unavailable" | null
  >(null);
  const [openingPdf, setOpeningPdf] = useState(false);
  const [viewer, setViewer] = useState<QuoteViewer | null>(null);

  // Reused when an AI start request outcome is unknown.
  const pendingKey = useRef<string | null>(null);
  const pdfCache = useRef<{ target: PdfTarget; record: PdfRecord } | null>(
    null,
  );
  const pdfAbort = useRef<AbortController | null>(null);
  // Set when the screen shows the CV beside the panel: quotes turn that view.
  const showCvPage = useContext(CvPageTarget);
  // Told which upload the newest proposal read, so that view can name it after a new run.
  const reportSource = useContext(CvAiSource);
  const source = proposal?.source;
  useEffect(() => {
    if (source) reportSource?.(source);
  }, [source, reportSource]);

  // Sync baseline state whenever assessment context refreshes from the server.
  useEffect(() => {
    if (!context) return;
    setUnavailableReason(readinessReason(context));
    if (context.job !== null) setJob(context.job);
    if (context.proposal !== null) setProposal(context.proposal);
  }, [context]);

  // Once the context is read, fetch the latest AI job and proposal so existing proposals or
  // failed jobs appear at once. Waiting for the context keeps its older proposal from
  // replacing a newer one read here.
  const loaded = context !== null;
  useEffect(() => {
    if (!loaded) return;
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
  }, [repository, applicationId, loaded]);

  useEffect(() => {
    return () => {
      pdfAbort.current?.abort();
    };
  }, []);

  const state: AiRunState =
    unavailableReason !== null
      ? "unavailable"
      : job?.state === "queued" || job?.state === "running"
        ? "running"
        : job?.state === "failed"
          ? "failed"
          : !job && context?.ai === "running"
            ? "running"
            : !job && context?.ai === "failed"
              ? "failed"
              : "idle";

  const errorCode =
    state === "failed" ? (job?.error_code ?? context?.ai_reason) : null;

  // Poll latest AI status every 3.5 seconds while a job is queued or running.
  useEffect(() => {
    if (state !== "running") return;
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
  }, [state, repository, applicationId]);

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

  async function run() {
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
  async function openInDialog(source: AiProposalSource, page: number) {
    const missing = missingSourceText(source);
    if (source.state === "unavailable") {
      setQuoteNotice(missing);
      return;
    }
    const cached = pdfCache.current;
    if (cached?.record.id === source.document_id) {
      setViewer({ ...cached, page });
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
        setQuoteNotice("Không tìm thấy thông tin hồ sơ để mở tệp PDF.");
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
        setQuoteNotice("Không đọc được thông tin ứng viên để mở tệp PDF.");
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
        setQuoteNotice(missing);
        return;
      }
      pdfCache.current = { target, record };
      setViewer({ target, record, page });
    } catch {
      if (!controller.signal.aborted) {
        setQuoteNotice("Chưa mở được tài liệu PDF. Hãy thử lại.");
      }
    } finally {
      if (!controller.signal.aborted) setOpeningPdf(false);
    }
  }

  /** Turns the CV shown beside the panel to a quote, or opens it in a dialog. */
  function openQuote(page: number, text: string) {
    if (!proposal) return;
    setQuoteNotice(null);
    if (!showCvPage) {
      void openInDialog(proposal.source, page);
    } else if (proposal.source.state === "unavailable") {
      setQuoteNotice(missingSourceText(proposal.source));
    } else {
      showCvPage({
        documentId: proposal.source.document_id,
        page,
        quote: text,
      });
    }
  }

  const rubricReady = context?.unavailable_reason === null;

  return {
    state,
    errorCode,
    unavailableReason,
    checkingModels,
    readinessNote,
    job,
    proposal,
    requesting,
    notice,
    rubricReady,
    runDisabled:
      state === "unavailable" ||
      state === "running" ||
      requesting ||
      !editable ||
      !rubricReady,
    /** A newer run than the proposal shown exists (it failed or is still running). */
    stale: proposal !== null && job !== null && proposal.job_id !== job.id,
    run,
    quotes: {
      inline: showCvPage !== null,
      opening: openingPdf,
      notice: quoteNotice,
      open: openQuote,
      viewer,
      close: () => {
        setViewer(null);
      },
    },
  };
}

export type AiProposalState = ReturnType<typeof useAiProposal>;
