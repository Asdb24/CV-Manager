import { useContext, useEffect, useRef, useState } from "react";
import {
  AssessmentRequestError,
  type AiJob,
  type AiProposal,
  type AiProposalSource,
  type AssessmentContext,
  type AssessmentRepository,
} from "@cv/api-client/assessment";
import { outcomeUnknown } from "@cv/api-client/retry";
import type { MemorySessionState } from "@cv/api-client/session";
import type { PdfRecord, PdfTarget } from "../../documents/client";
import { CvAiSource, CvPageTarget } from "../../documents/page-target";
import { focusedControl } from "../../focus";
import {
  findApplicationPdf,
  missingSourceText,
  type QuoteViewer,
} from "./quote-pdf";

const POLL_INTERVAL_MS = 3500;

// Reasons that clear by themselves: the API hashes the pinned models in the background after
// it starts. The others need someone to fix the installation and restart the API.
const TRANSIENT_REASONS: ReadonlySet<string> = new Set(["LOCAL_AI_CHECKING"]);

function readinessReason(context: AssessmentContext): string | null {
  return context.ai === "unavailable"
    ? (context.ai_reason ?? "AI_DISABLED")
    : null;
}

export type AiRunState = "unavailable" | "running" | "failed" | "idle";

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
  // A queued or running job a screening run started on another rubric: nothing else can
  // start until it ends, and its result is an estimate on that run's board, not shown here.
  const [busy, setBusy] = useState<AiJob | null>(null);
  // Once the latest job was read, it decides the state; before that the context does.
  const [latestRead, setLatestRead] = useState(false);
  const [requesting, setRequesting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [quoteNotice, setQuoteNotice] = useState<string | null>(null);
  // Said once in the live region when the model check finishes while the page is open.
  const [readinessNote, setReadinessNote] = useState<
    "ready" | "unavailable" | null
  >(null);
  // Said once in the live region when a run watched here ends: this application's own
  // proposal, or a screening job on another rubric that held it. A failure has its own alert.
  const [finished, setFinished] = useState<"proposal" | "screening" | null>(
    null,
  );
  const watched = useRef<{ job: string | null; busy: boolean }>({
    job: null,
    busy: false,
  });
  const [openingPdf, setOpeningPdf] = useState(false);
  const [viewer, setViewer] = useState<QuoteViewer | null>(null);

  // Reused when an AI start request outcome is unknown.
  const pendingKey = useRef<string | null>(null);
  const runAbortRef = useRef<AbortController | null>(null);
  const requestingRef = useRef(false);
  const pdfCache = useRef<{ target: PdfTarget; record: PdfRecord } | null>(
    null,
  );
  const pdfAbort = useRef<AbortController | null>(null);
  const scopeRef = useRef({ session, repository, applicationId });
  // Set when the screen shows the CV beside the panel: quotes turn that view.
  const showCvPage = useContext(CvPageTarget);
  // Told which upload the newest proposal read, so that view can name it after a new run.
  const reportSource = useContext(CvAiSource);
  const source = proposal?.source;
  useEffect(() => {
    if (source) reportSource?.(source);
  }, [source, reportSource]);

  useEffect(() => {
    pendingKey.current = null;
    runAbortRef.current?.abort();
    runAbortRef.current = null;
    requestingRef.current = false;
    setRequesting(false);
    pdfAbort.current?.abort();
    pdfAbort.current = null;
    pdfCache.current = null;
    if (
      scopeRef.current.session !== session ||
      scopeRef.current.repository !== repository ||
      scopeRef.current.applicationId !== applicationId
    ) {
      scopeRef.current = { session, repository, applicationId };
      watched.current = { job: null, busy: false };
      setOpeningPdf(false);
      setViewer(null);
      setQuoteNotice(null);
      setNotice(null);
      setReadinessNote(null);
      setFinished(null);
      setBusy(null);
      setLatestRead(false);
      setUnavailableReason(null);
      setJob(null);
      setProposal(null);
    }
    return () => {
      pendingKey.current = null;
      runAbortRef.current?.abort();
      runAbortRef.current = null;
      requestingRef.current = false;
      pdfAbort.current?.abort();
      pdfAbort.current = null;
    };
  }, [session, repository, applicationId]);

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
        setBusy(latest.busy ?? null);
        setLatestRead(true);
      })
      .catch(() => {
        // Keep initial context state if the background check fails.
      });
    return () => {
      controller.abort();
    };
  }, [repository, applicationId, loaded]);

  const state: AiRunState =
    unavailableReason !== null
      ? "unavailable"
      : busy !== null || job?.state === "queued" || job?.state === "running"
        ? "running"
        : job?.state === "failed"
          ? "failed"
          : !job && !latestRead && context?.ai === "running"
            ? "running"
            : !job && !latestRead && context?.ai === "failed"
              ? "failed"
              : "idle";

  const errorCode =
    state === "failed" ? (job?.error_code ?? context?.ai_reason) : null;

  // A job seen queued or running that is now completed, or another rubric's job that held the
  // application and has ended, is told once; a page opened after the end says nothing.
  useEffect(() => {
    const running =
      job !== null && (job.state === "queued" || job.state === "running");
    const before = watched.current;
    if (job !== null && job.state === "completed" && before.job === job.id)
      setFinished("proposal");
    else if (before.busy && busy === null && !running) setFinished("screening");
    watched.current = { job: running ? job.id : null, busy: busy !== null };
  }, [job, busy]);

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
        setBusy(latest.busy ?? null);
        setLatestRead(true);
        if (
          !latest.busy &&
          latest.job?.state !== "queued" &&
          latest.job?.state !== "running"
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
    if (requestingRef.current) return;
    requestingRef.current = true;
    runAbortRef.current?.abort();
    const controller = new AbortController();
    const aborted = () => controller.signal.aborted;
    runAbortRef.current = controller;
    setRequesting(true);
    setNotice(null);
    setReadinessNote(null);
    setFinished(null);
    pendingKey.current ??= crypto.randomUUID();
    try {
      const created = await repository.requestAi(
        applicationId,
        pendingKey.current,
        controller.signal,
      );
      if (aborted()) return;
      pendingKey.current = null;
      setUnavailableReason(null);
      setJob(created);
      if (created.state === "completed") {
        try {
          const latest = await repository.latestAi(
            applicationId,
            controller.signal,
          );
          if (aborted()) return;
          setJob(latest.job);
          setProposal(latest.proposal);
          setFinished("proposal");
        } catch {
          if (aborted()) return;
          setNotice(
            "AI đã chạy xong nhưng chưa đọc lại được đề xuất. Hãy tải lại màn hình.",
          );
        }
      }
    } catch (error) {
      if (aborted()) return;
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
          const latest = await repository.latestAi(
            applicationId,
            controller.signal,
          );
          if (aborted()) return;
          const other = latest.busy ?? null;
          if (latest.job === null && other === null)
            throw new Error("AI_JOB_NOT_FOUND");
          if (latest.job !== null) {
            setJob(latest.job);
            setProposal(latest.proposal);
          }
          setBusy(other);
          setLatestRead(true);
        } catch {
          if (aborted()) return;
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
      if (runAbortRef.current === controller) {
        runAbortRef.current = null;
        requestingRef.current = false;
        if (!aborted()) setRequesting(false);
      }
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
    const opener = focusedControl();
    const cached = pdfCache.current;
    if (cached?.record.id === source.document_id) {
      setViewer({ ...cached, page, opener });
      return;
    }
    pdfAbort.current?.abort();
    const controller = new AbortController();
    const aborted = () => controller.signal.aborted;
    pdfAbort.current = controller;
    setOpeningPdf(true);
    try {
      const found = await findApplicationPdf(
        session,
        applicationId,
        source.document_id,
        missing,
        controller.signal,
      );
      if (aborted()) return;
      if (!found.found) {
        setQuoteNotice(found.message);
        return;
      }
      pdfCache.current = { target: found.target, record: found.record };
      setViewer({ target: found.target, record: found.record, page, opener });
    } catch {
      if (!aborted()) {
        setQuoteNotice("Chưa mở được tài liệu PDF. Hãy thử lại.");
      }
    } finally {
      if (pdfAbort.current === controller) {
        pdfAbort.current = null;
        if (!aborted()) setOpeningPdf(false);
      }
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
    /** A run that ended while the page was open, said once in the live region. */
    finished,
    job,
    proposal,
    /** The job a screening run queued on another rubric, while it is unfinished. */
    busy,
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
