import type { MemorySessionState } from "@cv/api-client/session";
import { staffAuthorityKey } from "@cv/api-client/company";
import type { CandidateCreate } from "../candidates/client";
import {
  abortableSleep,
  listPdfs,
  PdfFileUnreadableError,
  PdfRequestError,
  readLocalPdf,
  uploadPdf,
  type LocalPdf,
  type PdfRecord,
} from "../documents/client";
import { PDF_READING_TIMEOUT_MS } from "../documents/timeouts";
import { aiJobActiveOrDone, allPages, intakeJob, pdfChoice } from "./matching";
import {
  IntakeError,
  type CandidateRef,
  type IntakePorts,
} from "./orchestrator";
import { call, getItemState, runAi } from "./request";

/** Pages of a candidate's stored PDFs read before the upload step gives up. */
const PDF_PAGES = 20;

/**
 * The orchestrator's ports for one run, bound to the current session: after a
 * sign-out or account change every call stops with an AbortError.
 */
export function intakePorts(
  session: MemorySessionState,
  context: Readonly<{
    runId: string;
    positionId: string;
    /** Shared fields of the batch: source, policies and consent. */
    candidate: Omit<CandidateCreate, "display_name" | "email" | "phone">;
    progressIntervalMs: number;
  }>,
  abortSignal?: AbortSignal,
): IntakePorts {
  const ticket = session.ticket();
  const authority = staffAuthorityKey(session);
  let prepared: (LocalPdf & { file: File }) | null = null;
  const alive = () =>
    !abortSignal?.aborted &&
    authority !== null &&
    session.isCurrent(ticket) &&
    staffAuthorityKey(session) === authority;
  const signal = () => {
    if (!alive())
      throw new DOMException("SCREENING_SESSION_CHANGED", "AbortError");
    return abortSignal ?? new AbortController().signal;
  };
  abortSignal?.addEventListener(
    "abort",
    () => {
      prepared = null;
    },
    { once: true },
  );
  const pdfError = (error: unknown) =>
    error instanceof PdfRequestError
      ? new IntakeError(error.code, error.message, error.refused)
      : error instanceof PdfFileUnreadableError
        ? new IntakeError("INTAKE_FILE_UNREADABLE", error.message, true)
        : error;
  const loadFile = async (file: File) => {
    signal();
    if (prepared?.file === file) return prepared;
    prepared = null;
    try {
      prepared = { file, ...(await readLocalPdf(file, signal)) };
      return prepared;
    } catch (error) {
      throw pdfError(error);
    }
  };
  const target = (candidate: CandidateRef) => ({
    candidate_id: candidate.id,
    revision: candidate.revision,
  });
  const extraction = (candidate: CandidateRef, documentId: string) => ({
    path: { candidate_id: candidate.id, document_id: documentId },
    query: { revision: candidate.revision },
  });
  // The intake needs one row's AI jobs only: read that row, not the board.
  const boardRow = async (applicationId: string) =>
    (await getItemState(session, context.runId, applicationId, signal())) ??
    undefined;
  return {
    newKey: () => crypto.randomUUID(),
    // Monotonic clock for parked retry waits.
    now: () => performance.now(),
    async prepareFile(file) {
      await loadFile(file);
    },
    releaseFile() {
      prepared = null;
    },
    async aiReads(applicationId, documentId, afterBusy = false) {
      const job = intakeJob(await boardRow(applicationId));
      if (job?.source_document_id !== documentId) return false;
      return !afterBusy || aiJobActiveOrDone(job);
    },
    async sleep(ms) {
      const stop = new AbortController();
      const check = () => {
        if (!alive())
          stop.abort(
            new DOMException("SCREENING_SESSION_CHANGED", "AbortError"),
          );
      };
      const unsub = session.subscribe(check);
      check();
      try {
        await abortableSleep(
          ms,
          abortSignal
            ? AbortSignal.any([abortSignal, stop.signal])
            : stop.signal,
        );
      } finally {
        unsub();
      }
    },
    async createCandidate(person, key) {
      const result = await call(() =>
        session.client().POST("/staff/v1/candidates", {
          body: {
            ...context.candidate,
            display_name: person.display_name.trim(),
            email: person.email.trim() || null,
            phone: person.phone.trim() || null,
          },
          params: { header: { "Idempotency-Key": key } },
          signal: signal(),
        }),
      );
      return {
        id: result.candidate.id,
        revision: result.candidate.revision,
        scope: result.candidate.scope_id,
      };
    },
    async createApplication(candidateId, key) {
      const result = await call(() =>
        session.client().POST("/staff/v1/applications", {
          body: { candidate_id: candidateId, position_id: context.positionId },
          params: { header: { "Idempotency-Key": key } },
          signal: signal(),
        }),
      );
      return {
        id: result.application.id,
        scope: result.application.scope_id,
      };
    },
    async reloadCandidate(candidateId) {
      const record = await call(() =>
        session.client().GET("/staff/v1/candidates/{candidate_id}", {
          params: { path: { candidate_id: candidateId } },
          signal: signal(),
        }),
      );
      return {
        id: record.id,
        revision: record.revision,
        scope: record.scope_id,
      };
    },
    async findApplication(candidateId) {
      const page = await call(() =>
        session.client().GET("/staff/v1/applications", {
          params: {
            query: {
              candidate_id: candidateId,
              position_id: context.positionId,
            },
          },
          signal: signal(),
        }),
      );
      const found = page.items[0];
      return found ? { id: found.id, scope: found.scope_id } : null;
    },
    async addItem(applicationId, key) {
      await call(() =>
        session.client().POST("/staff/v1/screening-runs/{run_id}/items", {
          body: { application_id: applicationId },
          params: {
            path: { run_id: context.runId },
            header: { "Idempotency-Key": key },
          },
          signal: signal(),
        }),
      );
    },
    async upload(candidate, file, key) {
      const { name, bytes, digest } = await loadFile(file);
      try {
        const stored = await allPages<PdfRecord, number>(
          (after) =>
            listPdfs(session, target(candidate), signal(), after ?? undefined),
          PDF_PAGES,
        );
        if (stored === null)
          throw new IntakeError(
            "SCREENING_PDF_LIST_TOO_LONG",
            "Ứng viên có quá nhiều CV đã lưu. Mở hồ sơ ứng viên để xử lý.",
            true,
          );
        const choice = pdfChoice(stored, digest);
        if (choice.kind === "reuse") {
          prepared = null;
          return choice.documentId;
        }
        const record = await uploadPdf(
          session,
          target(candidate),
          { name, bytes },
          digest,
          key,
          choice.duplicate,
          signal(),
          context.progressIntervalMs,
          () => {},
        );
        if (!record.document_id)
          throw new IntakeError(
            "PDF_UPLOAD_PENDING",
            "CV chưa sẵn sàng để đọc. Bấm Thử lại sau ít phút.",
          );
        prepared = null;
        return record.document_id;
      } catch (error) {
        throw pdfError(error);
      }
    },
    async startExtraction(candidate, documentId) {
      const status = await call(() =>
        session
          .client({ timeoutMs: PDF_READING_TIMEOUT_MS })
          .POST(
            "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/extraction",
            { params: extraction(candidate, documentId), signal: signal() },
          ),
      );
      return status.state;
    },
    async extractionState(candidate, documentId) {
      const status = await call(() =>
        session
          .client()
          .GET(
            "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/extraction",
            { params: extraction(candidate, documentId), signal: signal() },
          ),
      );
      return status.state;
    },
    async requestAi(applicationId, key) {
      // An application of an earlier rubric (a candidate who applied before) is
      // read on its own rubric, as staff score it; every other one through the run.
      const row = await boardRow(applicationId);
      if (row && !row.rubric_matches_run)
        await call(() =>
          session
            .client()
            .POST("/staff/v1/applications/{application_id}/ai-assessments", {
              params: {
                path: { application_id: applicationId },
                header: { "Idempotency-Key": key },
              },
              signal: signal(),
            }),
        );
      else await runAi(session, context.runId, applicationId, key, signal());
    },
  };
}
