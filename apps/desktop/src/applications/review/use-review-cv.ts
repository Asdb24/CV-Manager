import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import type { AiProposalSource } from "@cv/api-client/assessment";
import type { MemorySessionState } from "@cv/api-client/session";
import { checkedCandidate } from "../../candidate-adapter";
import type { Candidate } from "../../candidates/client";
import {
  listPdfs,
  PdfRequestError,
  viewablePdf,
  type PdfRecord,
  type PdfTarget,
} from "../../documents/client";
import type { CvPageRequest } from "../../documents/page-target";
import { MISSING_UPLOAD } from "./quote-pdf";

/** The uploads staff can open, newest first, or why the list could not be read. */
type ReviewDocuments =
  | { state: "ready"; records: PdfRecord[] }
  | { state: "failed"; message: string };

/** The page on view and, after a jump from a citation, the quote cited there. */
type ShownCvPage = {
  id: string;
  page: number;
  quote: string | null;
  seq: number;
};

type LoadedCv = {
  applicationId: string;
  target: PdfTarget;
  scopeId: string;
  documents: ReviewDocuments;
};

const DOCUMENTS_FAILED =
  "Chưa đọc được danh sách CV. Kiểm tra kết nối rồi bấm Thử lại.";

function sameSource(
  a: AiProposalSource | null,
  b: AiProposalSource | null,
): boolean {
  return (
    a?.document_id === b?.document_id &&
    a?.state === b?.state &&
    a?.version_number === b?.version_number
  );
}

function pickFirstDocument(
  records: readonly PdfRecord[],
  source: AiProposalSource | null,
): PdfRecord | undefined {
  const fromSource =
    source && source.state !== "unavailable"
      ? records.find((record) => record.id === source.document_id)
      : undefined;
  return fromSource ?? records[0];
}

export async function loadReviewDocuments(
  session: MemorySessionState,
  target: PdfTarget,
  signal: AbortSignal,
): Promise<ReviewDocuments | null> {
  try {
    const records: PdfRecord[] = [];
    let after: number | undefined;
    do {
      const page = await listPdfs(session, target, signal, after);
      records.push(...page.items.filter(viewablePdf));
      after = page.next_after ?? undefined;
    } while (after !== undefined);
    if (signal.aborted) return null;
    records.sort((a, b) => b.version_number - a.version_number);
    return { state: "ready", records };
  } catch (error) {
    if (signal.aborted) return null;
    // The assessment stays usable; only the CV pane says what went wrong.
    return {
      state: "failed",
      message:
        error instanceof PdfRequestError ? error.message : DOCUMENTS_FAILED,
    };
  }
}

/**
 * Manages the CV shown beside an application's assessment: initial upload list,
 * local retry with candidate revision refresh, active version in normal and blind
 * scoring modes, and citation jumps.
 */
export function useReviewCv({
  session,
  applicationId,
  blindOn,
  paneRef,
  workRef,
  onCandidateUpdated,
  onAccessLost,
}: {
  session: MemorySessionState;
  applicationId: string;
  blindOn: boolean;
  paneRef: RefObject<HTMLElement | null>;
  workRef: RefObject<HTMLDivElement | null>;
  onCandidateUpdated: (candidate: Candidate) => void;
  onAccessLost: () => void;
}) {
  const [loadedCv, setLoadedCv] = useState<LoadedCv | null>(null);
  const [source, setSource] = useState<AiProposalSource | null>(null);
  const [shown, setShown] = useState<ShownCvPage | null>(null);
  const [paneNotice, setPaneNotice] = useState<string | null>(null);
  const [blindDocumentId, setBlindDocumentId] = useState<string | null>(null);
  const [blindPickedId, setBlindPickedId] = useState<string | null>(null);
  const [prevMode, setPrevMode] = useState({ applicationId, blindOn });
  // Where a citation was clicked while the CV is stacked above the work.
  const [returnTo, setReturnTo] = useState<HTMLElement | null>(null);

  const jumps = useRef(0);
  const loadedCvRef = useRef<LoadedCv | null>(null);
  loadedCvRef.current = loadedCv;
  const sourceRef = useRef<AiProposalSource | null>(null);
  sourceRef.current = source;
  const retryAbort = useRef<AbortController | null>(null);

  const currentCv =
    loadedCv && loadedCv.applicationId === applicationId ? loadedCv : null;
  const records =
    currentCv?.documents.state === "ready"
      ? currentCv.documents.records
      : undefined;
  const newest = records?.[0];
  const pdfRecord = shown
    ? records?.find((item) => item.id === shown.id)
    : undefined;

  if (prevMode.applicationId !== applicationId) {
    setPrevMode({ applicationId, blindOn });
    setBlindDocumentId(null);
    setBlindPickedId(null);
    setShown(null);
    setPaneNotice(null);
    setReturnTo(null);
  } else if (prevMode.blindOn !== blindOn) {
    setPrevMode({ applicationId, blindOn });
    if (blindOn) {
      setBlindDocumentId(null);
      setBlindPickedId(pdfRecord?.id ?? null);
    } else {
      const keepId = blindPickedId ?? blindDocumentId ?? newest?.id ?? null;
      setBlindDocumentId(null);
      setBlindPickedId(null);
      if (
        keepId !== null &&
        shown?.id !== keepId &&
        records?.some((item) => item.id === keepId)
      ) {
        setShown({ id: keepId, page: 1, quote: null, seq: 0 });
      }
    }
  }

  const activeDocumentId = blindOn
    ? (blindPickedId ?? blindDocumentId ?? newest?.id ?? null)
    : (pdfRecord?.id ?? null);
  const shownRecord = activeDocumentId
    ? records?.find((item) => item.id === activeDocumentId)
    : undefined;
  const viewingNewest =
    !newest || !activeDocumentId || activeDocumentId === newest.id;
  const shownVersion = shownRecord?.version_number ?? null;
  const otherCvVersions = activeDocumentId
    ? (records ?? [])
        .filter((item) => item.id !== activeDocumentId)
        .map((record) => ({
          id: record.id,
          versionNumber: record.version_number,
        }))
    : [];

  const cancelRetry = useCallback(() => {
    retryAbort.current?.abort();
    retryAbort.current = null;
  }, []);

  useEffect(() => cancelRetry, [cancelRetry]);

  const applyInitial = useCallback(
    (
      appId: string,
      target: PdfTarget,
      scopeId: string,
      documents: ReviewDocuments,
      latest: AiProposalSource | null,
    ) => {
      const nextRecords: readonly PdfRecord[] =
        documents.state === "ready" ? documents.records : [];
      const first = pickFirstDocument(nextRecords, latest);
      setLoadedCv({ applicationId: appId, target, scopeId, documents });
      setSource((previous) =>
        sameSource(previous, latest) ? previous : latest,
      );
      // A retry keeps the page on view when its upload is still there.
      setShown((previous) =>
        previous && nextRecords.some((record) => record.id === previous.id)
          ? previous
          : first
            ? { id: first.id, page: 1, quote: null, seq: 0 }
            : null,
      );
    },
    [],
  );

  const reset = useCallback(() => {
    setLoadedCv(null);
    setSource(null);
    setShown(null);
    setPaneNotice(null);
    setReturnTo(null);
  }, []);

  const retryDocuments = useCallback(() => {
    const active = loadedCvRef.current;
    if (!active || active.applicationId !== applicationId) return;
    retryAbort.current?.abort();
    const controller = new AbortController();
    retryAbort.current = controller;
    const { signal } = controller;
    const aborted = () => signal.aborted;
    const candidateId = active.target.candidate_id;
    void (async () => {
      try {
        let refreshed: Candidate | null = null;
        try {
          const candidateResult = await session
            .client()
            .GET("/staff/v1/candidates/{candidate_id}", {
              params: { path: { candidate_id: candidateId } },
              signal,
            });
          if (aborted()) return;
          const status = candidateResult.response.status;
          if (status === 401 || status === 403 || status === 404) {
            onAccessLost();
            return;
          }
          if (candidateResult.response.ok && candidateResult.data) {
            refreshed = checkedCandidate(candidateResult.data);
          }
        } catch {
          if (aborted()) return;
        }
        if (refreshed === null) {
          setLoadedCv((previous) =>
            previous && previous.applicationId === applicationId
              ? {
                  ...previous,
                  documents: { state: "failed", message: DOCUMENTS_FAILED },
                }
              : previous,
          );
          return;
        }
        const candidate = refreshed;
        if (
          candidate.consent_status !== "active" ||
          candidate.archived_at !== null ||
          candidate.scope_id !== active.scopeId
        ) {
          onAccessLost();
          return;
        }
        onCandidateUpdated(candidate);
        const resolvedTarget: PdfTarget = {
          candidate_id: candidate.id,
          revision: candidate.revision,
        };
        const documents = await loadReviewDocuments(
          session,
          resolvedTarget,
          signal,
        );
        if (documents === null || aborted()) return;
        setLoadedCv((previous) =>
          previous && previous.applicationId === applicationId
            ? {
                ...previous,
                target: resolvedTarget,
                scopeId: candidate.scope_id,
                documents,
              }
            : previous,
        );
        if (documents.state === "ready") {
          const nextRecords = documents.records;
          const first = pickFirstDocument(nextRecords, sourceRef.current);
          setShown((previous) =>
            previous && nextRecords.some((record) => record.id === previous.id)
              ? previous
              : first
                ? { id: first.id, page: 1, quote: null, seq: 0 }
                : null,
          );
        }
      } finally {
        if (retryAbort.current === controller) {
          retryAbort.current = null;
        }
      }
    })();
  }, [session, applicationId, onCandidateUpdated, onAccessLost]);

  const openCv = useCallback((documentId: string) => {
    setPaneNotice(null);
    setReturnTo(null);
    setBlindPickedId(documentId);
    setShown({ id: documentId, page: 1, quote: null, seq: 0 });
  }, []);

  const showPage = useCallback(
    ({ documentId, page, quote }: CvPageRequest) => {
      const record = records?.find((item) => item.id === documentId);
      if (!record && blindOn) {
        // The blind text comes from its own read: it needs no PDF the screen can open.
        setPaneNotice(null);
        jumps.current += 1;
        setShown({
          id: documentId,
          page: Math.max(1, page),
          quote: quote?.trim() ? quote.trim() : null,
          seq: jumps.current,
        });
        return;
      }
      if (!record) {
        setPaneNotice(MISSING_UPLOAD);
        return;
      }
      if (blindOn && record.id !== activeDocumentId) {
        setBlindPickedId(record.id);
      }
      setPaneNotice(null);
      jumps.current += 1;
      setShown({
        id: record.id,
        page: Math.min(Math.max(1, page), record.page_count),
        quote: quote?.trim() ? quote.trim() : null,
        seq: jumps.current,
      });
      // Side by side the CV stays in view; stacked, go up to it and offer a way back.
      const cv = paneRef.current?.getBoundingClientRect();
      const side = workRef.current?.getBoundingClientRect();
      const stacked = !!cv && !!side && cv.right > side.left;
      if (stacked) {
        const origin = document.activeElement;
        setReturnTo(origin instanceof HTMLElement ? origin : null);
        paneRef.current?.scrollIntoView({ block: "start" });
      } else setReturnTo(null);
    },
    [records, blindOn, activeDocumentId, paneRef, workRef],
  );

  const setPage = useCallback((documentId: string, page: number) => {
    setShown({ id: documentId, page, quote: null, seq: 0 });
  }, []);

  const clearQuote = useCallback(() => {
    setShown((previous) =>
      previous ? { ...previous, quote: null } : previous,
    );
    setReturnTo(null);
  }, []);

  const returnToWork = useCallback(() => {
    if (!returnTo) return;
    returnTo.scrollIntoView({ block: "center" });
    returnTo.focus({ preventScroll: true });
    setReturnTo(null);
  }, [returnTo]);

  const reportSource = useCallback((next: AiProposalSource) => {
    setSource((previous) => (sameSource(previous, next) ? previous : next));
  }, []);

  return {
    target: currentCv?.target ?? null,
    documents: currentCv?.documents ?? null,
    source,
    newest,
    pdfRecord,
    shown,
    blindPickedId,
    activeDocumentId,
    viewingNewest,
    shownVersion,
    otherCvVersions,
    paneNotice,
    hasReturnTo: returnTo !== null,
    openCv,
    showPage,
    setPage,
    clearQuote,
    returnToWork,
    reportSource,
    setBlindDocumentId,
    retryDocuments,
    applyInitial,
    reset,
    cancelRetry,
  };
}
