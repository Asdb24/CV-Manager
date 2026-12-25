import { useCallback, useEffect, useRef, useState } from "react";
import {
  applicationRecord,
  type Application,
} from "@cv/api-client/application";
import {
  AssessmentRepository,
  type AiProposalSource,
} from "@cv/api-client/assessment";
import {
  readStaffAccess,
  staffAccessMatches,
  type StaffAccess,
} from "@cv/api-client/company";
import type { MemorySessionState } from "@cv/api-client/session";
import { Button } from "@cv/ui/components/ui/button";
import { checkedCandidate } from "../candidate-adapter";
import type { Candidate } from "../candidates/client";
import { CONSENT_EXPIRED_NOTICE } from "../candidates/consent";
import {
  listPdfs,
  PdfRequestError,
  viewablePdf,
  type PdfRecord,
  type PdfTarget,
} from "../documents/client";
import { usePdfFacts } from "../documents/facts";
import {
  CvAiSource,
  CvPageTarget,
  type CvPageRequest,
} from "../documents/page-target";
import { PdfPane } from "../documents/viewer";
import { rememberScreen } from "../screen-memory";
import { AssessmentPanel } from "./review/assessment-panel";
import {
  BlindNameProvider,
  BlindPane,
  useBlindScoring,
} from "./review/blind-pane";
import { FactsTab } from "./review/facts-tab";
import { IntegrityTab, useIntegrityReport } from "./review/integrity-tab";
import { NextApplicationLine } from "./review/next-application-view";
import { MISSING_UPLOAD } from "./review/quote-pdf";
import { ReviewHeader } from "./review/review-header";
import { TimelineSection, useCvTimeline } from "./review/timeline-section";

/** The uploads staff can open, newest first, or why the list could not be read. */
type Documents =
  | { state: "ready"; records: PdfRecord[] }
  | { state: "failed"; message: string };

type Loaded = {
  application: Application;
  candidate: Candidate;
  access: StaffAccess;
  target: PdfTarget;
  documents: Documents;
  /** Permissions allow scoring and reviewing CV items; combined with `blocked` at render. */
  canWriteBase: boolean;
};

type Failure = {
  applicationId: string;
  message: string;
  candidateId: string | null;
  retry: boolean;
};

/** The page on view and, after a jump from a citation, the quote cited there. */
type Shown = { id: string; page: number; quote: string | null; seq: number };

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

const CONNECTION =
  "Chưa đọc được hồ sơ ứng tuyển. Kiểm tra kết nối rồi bấm Thử lại.";

/**
 * One application on one screen: the CV the assessment and the AI read stays on the left;
 * the right column holds the assessment in tabs (scoring, AI, facts, CV check, history).
 * Citations on the right turn the CV. The CV check only suggests what to look at again.
 */
export function ReviewScreen({
  session,
  applicationId,
  runId = null,
  openReview,
  blocked,
}: {
  session: MemorySessionState;
  applicationId: string;
  runId?: string | null | undefined;
  openReview: (applicationId: string, runId: string | null) => void;
  blocked: boolean;
}) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [source, setSource] = useState<AiProposalSource | null>(null);
  const [shown, setShown] = useState<Shown | null>(null);
  const [paneNotice, setPaneNotice] = useState<string | null>(null);
  const [factsVersion, setFactsVersion] = useState(0);
  const [blindDocumentId, setBlindDocumentId] = useState<string | null>(null);
  const [blindPickedId, setBlindPickedId] = useState<string | null>(null);
  // Raised by the header badge to open the "Kiểm tra CV" tab.
  const [openIntegrity, setOpenIntegrity] = useState(0);
  const integrity = useIntegrityReport(session, applicationId, factsVersion);
  const blindOn = useBlindScoring();
  useEffect(() => {
    setBlindDocumentId(null);
    setBlindPickedId(null);
  }, [applicationId, blindOn]);
  useEffect(() => {
    if (!runId) return;
    rememberScreen(session, `screening.return:${runId}`, applicationId);
  }, [session, runId, applicationId]);
  const timeline = useCvTimeline(session, applicationId, factsVersion);
  const currentLoaded =
    loaded && loaded.application.id === applicationId ? loaded : null;
  const currentFailure =
    failure && failure.applicationId === applicationId ? failure : null;
  const records =
    currentLoaded?.documents.state === "ready"
      ? currentLoaded.documents.records
      : undefined;
  const newest = records?.[0];
  const pdfRecord = shown
    ? records?.find((item) => item.id === shown.id)
    : undefined;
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
        .map((r) => ({ id: r.id, versionNumber: r.version_number }))
    : [];
  const factsChanged = useCallback(() => {
    setFactsVersion((version) => version + 1);
  }, []);
  const factsState = usePdfFacts({
    session,
    target: currentLoaded?.target ?? null,
    documentId: activeDocumentId,
    onChanged: factsChanged,
  });
  const openCv = useCallback((documentId: string) => {
    setPaneNotice(null);
    setReturnTo(null);
    setBlindPickedId(documentId);
    setShown({ id: documentId, page: 1, quote: null, seq: 0 });
  }, []);
  const handleMoved = useCallback((updated: Application) => {
    setLoaded((previous) =>
      previous && previous.application.id === updated.id
        ? { ...previous, application: updated }
        : previous,
    );
  }, []);
  const handleAccessLost = useCallback(() => {
    setAttempt((count) => count + 1);
  }, []);
  // Where a citation was clicked while the CV is stacked above the work.
  const [returnTo, setReturnTo] = useState<HTMLElement | null>(null);
  const pane = useRef<HTMLElement>(null);
  const work = useRef<HTMLDivElement>(null);
  const jumps = useRef(0);

  // A passing session problem does not reload the screen: `blocked` only limits writing.
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const client = session.client();
    void (async () => {
      let candidateId: string | null = null;
      try {
        const access = await readStaffAccess(session, signal);
        const applicationResult = await client.GET(
          "/staff/v1/applications/{application_id}",
          { params: { path: { application_id: applicationId } }, signal },
        );
        if (!applicationResult.response.ok || !applicationResult.data) {
          setLoaded(null);
          setSource(null);
          setShown(null);
          const status = applicationResult.response.status;
          if (status === 403 || status === 404) {
            setFailure({
              applicationId,
              message:
                "Không tìm thấy hồ sơ ứng tuyển này hoặc bạn không có quyền xem.",
              candidateId: null,
              retry: false,
            });
            return;
          }
          setFailure({
            applicationId,
            message: CONNECTION,
            candidateId: null,
            retry: true,
          });
          return;
        }
        const application = applicationRecord(applicationResult.data);
        candidateId = application.candidate_id;
        const candidateResult = await client.GET(
          "/staff/v1/candidates/{candidate_id}",
          {
            params: { path: { candidate_id: application.candidate_id } },
            signal,
          },
        );
        if (!candidateResult.response.ok || !candidateResult.data) {
          setLoaded(null);
          setSource(null);
          setShown(null);
          setFailure({
            applicationId,
            message: "Không đọc được thông tin ứng viên của hồ sơ này.",
            candidateId,
            retry: true,
          });
          return;
        }
        const candidate = candidateResult.data;
        // Same rule and wording as the applications of the candidate profile.
        if (candidate.consent_status !== "active" || candidate.archived_at) {
          setLoaded(null);
          setSource(null);
          setShown(null);
          setFailure({
            applicationId,
            message: candidate.archived_at
              ? "Ứng viên đã được lưu trữ. Khôi phục ứng viên trước khi mở hồ sơ ứng tuyển."
              : candidate.consent_status === "expired"
                ? CONSENT_EXPIRED_NOTICE
                : "Chưa thể mở hồ sơ ứng tuyển khi quyền hoặc đồng ý của ứng viên chưa có hiệu lực. Xem trạng thái đồng ý trong hồ sơ ứng viên.",
            candidateId,
            retry: false,
          });
          return;
        }
        const target: PdfTarget = {
          candidate_id: candidate.id,
          revision: candidate.revision,
        };
        let documents: Documents;
        try {
          const records: PdfRecord[] = [];
          let after: number | undefined;
          do {
            const page = await listPdfs(session, target, signal, after);
            records.push(...page.items.filter(viewablePdf));
            after = page.next_after ?? undefined;
          } while (after !== undefined);
          records.sort((a, b) => b.version_number - a.version_number);
          documents = { state: "ready", records };
        } catch (error) {
          if (signal.aborted) return;
          // The assessment stays usable; only the CV pane says what went wrong.
          documents = {
            state: "failed",
            message:
              error instanceof PdfRequestError
                ? error.message
                : "Chưa đọc được danh sách CV. Kiểm tra kết nối rồi bấm Thử lại.",
          };
        }
        let latest: AiProposalSource | null = null;
        try {
          latest =
            (
              await new AssessmentRepository(session).latestAi(
                applicationId,
                signal,
              )
            ).proposal?.source ?? null;
        } catch {
          // Without the AI state the newest CV is shown, as a new AI run would read it.
        }
        if (signal.aborted) return;
        const canWriteBase =
          staffAccessMatches(session, access) &&
          access.permissions.includes("candidate.write");
        const records =
          documents.state === "ready" ? documents.records : ([] as PdfRecord[]);
        const fromSource =
          latest && latest.state !== "unavailable"
            ? records.find((record) => record.id === latest.document_id)
            : undefined;
        const first = fromSource ?? records[0];
        setLoaded({
          application,
          candidate: checkedCandidate(candidate),
          access,
          target,
          documents,
          canWriteBase,
        });
        setSource((previous) =>
          sameSource(previous, latest) ? previous : latest,
        );
        // A retry keeps the page on view when its upload is still there.
        setShown((previous) =>
          previous && records.some((record) => record.id === previous.id)
            ? previous
            : first
              ? { id: first.id, page: 1, quote: null, seq: 0 }
              : null,
        );
        setFailure(null);
      } catch {
        if (!signal.aborted)
          setFailure({
            applicationId,
            message: CONNECTION,
            candidateId,
            retry: true,
          });
      }
    })();
    return () => {
      controller.abort();
    };
  }, [session, applicationId, attempt]);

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
      const cv = pane.current?.getBoundingClientRect();
      const side = work.current?.getBoundingClientRect();
      const stacked = !!cv && !!side && cv.right > side.left;
      if (stacked) {
        const origin = document.activeElement;
        setReturnTo(origin instanceof HTMLElement ? origin : null);
        pane.current?.scrollIntoView({ block: "start" });
      } else setReturnTo(null);
    },
    [records, blindOn, activeDocumentId],
  );
  const reportSource = useCallback((next: AiProposalSource) => {
    setSource((previous) => (sameSource(previous, next) ? previous : next));
  }, []);

  const loadedAppId = currentLoaded?.application.id ?? null;
  const integrityReport =
    integrity.state.kind === "ready" &&
    loadedAppId !== null &&
    integrity.state.report.application_id === loadedAppId
      ? integrity.state.report
      : null;
  const timelineReport =
    timeline.state.kind === "ready" &&
    loadedAppId !== null &&
    timeline.state.report.application_id === loadedAppId
      ? timeline.state.report
      : null;

  function body() {
    if (currentFailure)
      return (
        <section
          className="grid justify-items-start gap-3 rounded-[var(--radius-card)] border border-[color-mix(in_oklab,var(--destructive)_35%,var(--border))] bg-card p-5 shadow-[var(--shadow-card)]"
          role="alert"
        >
          <h2 className="m-0 text-[1.0625rem] font-bold text-foreground">
            Chưa mở được màn hình chấm điểm
          </h2>
          <p className="m-0 text-muted-foreground">{currentFailure.message}</p>
          <div className="flex flex-wrap gap-2">
            {currentFailure.retry && (
              <Button
                type="button"
                onClick={() => {
                  setFailure(null);
                  setLoaded(null);
                  setAttempt((count) => count + 1);
                }}
              >
                Thử lại
              </Button>
            )}
            {currentFailure.candidateId ? (
              <Button variant="outline" asChild>
                <a
                  href={`#candidates/${encodeURIComponent(currentFailure.candidateId)}`}
                >
                  Mở hồ sơ ứng viên
                </a>
              </Button>
            ) : (
              <Button variant="outline" asChild>
                <a
                  href={
                    runId
                      ? `#screening/${encodeURIComponent(runId)}`
                      : "#review"
                  }
                >
                  {runId ? "Về lượt sàng lọc" : "Về danh sách chấm điểm"}
                </a>
              </Button>
            )}
          </div>
        </section>
      );
    if (!currentLoaded)
      return (
        <p role="status" className="m-0 p-4 text-sm text-muted-foreground">
          Đang mở hồ sơ ứng tuyển…
        </p>
      );

    const { application, target, documents } = currentLoaded;
    const canWrite = !blocked && currentLoaded.canWriteBase;
    const record = pdfRecord;
    const readByAi =
      !!record &&
      !!source &&
      source.state !== "unavailable" &&
      record.id === source.document_id;
    const note = !record ? null : readByAi ? (
      <p className="pdf-pane-note">
        Bản CV mà đề xuất AI gần nhất đã đọc
        {source.state === "replaced" ? "; ứng viên đã có bản CV mới hơn." : "."}
      </p>
    ) : record.id === newest?.id ? (
      <p className="pdf-pane-note">
        {source
          ? `Bản CV mới nhất của ứng viên; đề xuất AI gần nhất đọc phiên bản ${String(source.version_number)}.`
          : "Bản CV mới nhất của ứng viên; AI đọc bản này khi chạy đề xuất."}
      </p>
    ) : (
      <p className="pdf-pane-note">
        Phiên bản cũ hơn; bản mới nhất là phiên bản{" "}
        {newest?.version_number ?? record.version_number}.
      </p>
    );
    const back = returnTo && (
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => {
          returnTo.scrollIntoView({ block: "center" });
          returnTo.focus({ preventScroll: true });
          setReturnTo(null);
        }}
      >
        Quay lại bảng chấm
      </Button>
    );

    return (
      <div className="review-split grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
        <section
          ref={pane}
          className="static flex min-w-0 max-h-none flex-col gap-2.5 overflow-visible rounded-[var(--radius-card)] border border-border bg-card p-3.5 shadow-[var(--shadow-panel,var(--shadow-card))] lg:sticky lg:top-[var(--shell-sticky-top)] lg:max-h-[calc(100dvh-88px)] lg:overflow-auto [&_.pdf-pane]:flex! [&_.pdf-pane]:min-h-0 [&_.pdf-pane]:flex-auto [&_.pdf-pane]:flex-col [&_.pdf-viewer-pages]:min-h-48! [&_.pdf-viewer-pages]:max-h-[55dvh]! [&_.pdf-viewer-pages]:flex-none! [&_.pdf-viewer-pages]:rounded-[var(--radius)] [&_.pdf-viewer-pages]:bg-[color-mix(in_oklab,var(--muted)_50%,var(--card))]! [&_.pdf-viewer-pages]:p-2 lg:[&_.pdf-viewer-pages]:max-h-none! lg:[&_.pdf-viewer-pages]:flex-auto! [&_.pdf-viewer-pages_canvas]:shadow-[var(--shadow-card)]"
          aria-label={blindOn ? "Bản chữ AI đọc của CV" : "CV của ứng viên"}
        >
          {paneNotice && (
            <p
              role="alert"
              className="m-0 rounded-[var(--radius)] border border-[color-mix(in_oklab,var(--destructive)_35%,var(--border))] bg-destructive-soft px-3 py-2.5 text-[0.8125rem] font-medium text-destructive-soft-fg"
            >
              {paneNotice}
            </p>
          )}
          {blindOn ? (
            <BlindPane
              key={application.id}
              session={session}
              applicationId={application.id}
              requestedId={blindPickedId}
              refreshKey={factsVersion}
              documentId={shown && shown.seq > 0 ? shown.id : null}
              page={shown?.page ?? 1}
              jump={shown?.seq ?? 0}
              quote={shown?.quote ?? null}
              aiSource={
                source && source.state !== "unavailable"
                  ? {
                      documentId: source.document_id,
                      version: source.version_number,
                    }
                  : null
              }
              clearQuote={() => {
                if (shown) setShown({ ...shown, quote: null });
                setReturnTo(null);
              }}
              actions={back}
              onDocument={setBlindDocumentId}
            />
          ) : record && shown ? (
            <div className="flex min-h-0 flex-auto flex-col">
              <PdfPane
                key={record.id}
                session={session}
                target={target}
                record={record}
                page={shown.page}
                setPage={(page) => {
                  setShown({ id: record.id, page, quote: null, seq: 0 });
                }}
                note={note}
                quote={
                  shown.quote ? { text: shown.quote, seq: shown.seq } : null
                }
                clearQuote={() => {
                  setShown({ ...shown, quote: null });
                  setReturnTo(null);
                }}
                actions={back}
              />
            </div>
          ) : documents.state === "failed" ? (
            <div className="grid justify-items-start gap-2 p-2" role="alert">
              <h2 className="m-0 text-base font-semibold text-foreground">
                Chưa mở được CV
              </h2>
              <p className="m-0 text-muted-foreground">{documents.message}</p>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setAttempt((count) => count + 1);
                }}
              >
                Thử lại
              </Button>
            </div>
          ) : (
            <div className="grid justify-items-start gap-2 p-2">
              <h2 className="m-0 text-base font-semibold text-foreground">
                Chưa có CV để xem
              </h2>
              <p className="m-0 text-muted-foreground">
                Ứng viên chưa có tệp CV PDF mở được. Tải CV trong hồ sơ ứng
                viên, mục Tài liệu CV; bạn vẫn có thể chấm theo bộ tiêu chí.
              </p>
            </div>
          )}
        </section>
        <div
          ref={work}
          className="@container/review-work flex min-w-0 flex-col rounded-[var(--radius-card)] border border-border bg-card px-4 pt-3.5 pb-4 text-sm leading-[1.6] text-foreground shadow-[var(--shadow-panel,var(--shadow-card))] [&_.assessment-panel]:my-0 [&_.pdf-facts]:max-h-none! [&_.pdf-facts]:overflow-visible! [&_.pdf-facts]:p-0! [&_:is(p,h3,h4,td,dd)]:[overflow-wrap:anywhere]"
        >
          <AssessmentPanel
            session={session}
            applicationId={application.id}
            canWrite={canWrite}
            headingLevel={2}
            refreshKey={factsVersion}
            factsState={factsState}
            factsVersionNumber={shownVersion}
            viewingNewestCv={viewingNewest}
            otherCvVersions={otherCvVersions}
            onOpenCv={openCv}
            facts={
              activeDocumentId !== null
                ? (level) => (
                    <div className="grid min-w-0 grid-cols-1 gap-4 [&>section]:mt-0">
                      <FactsTab
                        facts={factsState}
                        canWrite={canWrite}
                        headingLevel={level}
                        goTo={(page, quote) => {
                          showPage({
                            documentId: activeDocumentId,
                            page,
                            quote,
                          });
                        }}
                      />
                      <TimelineSection
                        state={timeline.state}
                        retry={timeline.retry}
                        shownDocumentId={activeDocumentId}
                        headingLevel={level}
                        goTo={(documentId, page, quote) => {
                          showPage({ documentId, page, quote });
                        }}
                      />
                    </div>
                  )
                : null
            }
            integrity={(level) => (
              <IntegrityTab
                state={integrity.state}
                retry={integrity.retry}
                shownDocumentId={activeDocumentId}
                goTo={(documentId, page) => {
                  // No quote: an excerpt is cut or has hidden parts, so it may not match.
                  showPage({ documentId, page });
                }}
                headingLevel={level}
              />
            )}
            integrityCount={integrityReport?.items.length ?? 0}
            openIntegrity={openIntegrity}
            afterSave={
              <NextApplicationLine
                session={session}
                current={{
                  applicationId: application.id,
                  positionId: application.position_id,
                }}
                runId={runId}
                open={(nextId) => {
                  openReview(nextId, runId);
                }}
              />
            }
          />
        </div>
      </div>
    );
  }

  return (
    <CvPageTarget.Provider value={showPage}>
      <CvAiSource.Provider value={reportSource}>
        {/* One tree in every state, so the focused page heading is never replaced. */}
        <BlindNameProvider
          value={currentLoaded?.candidate.display_name ?? null}
        >
          <div data-cv-screen="" className="flex min-w-0 flex-col gap-3">
            <ReviewHeader
              session={session}
              loaded={currentLoaded}
              runId={runId}
              blocked={blocked}
              blindOn={blindOn}
              timelineReport={timelineReport}
              integrityReport={integrityReport}
              reportsLoading={
                timeline.state.kind === "loading" ||
                integrity.state.kind === "loading"
              }
              onOpenIntegrity={() => {
                setOpenIntegrity((count) => count + 1);
              }}
              onMoved={handleMoved}
              onAccessLost={handleAccessLost}
            />
            {body()}
          </div>
        </BlindNameProvider>
      </CvAiSource.Provider>
    </CvPageTarget.Provider>
  );
}
