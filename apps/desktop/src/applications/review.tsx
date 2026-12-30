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
import type { PdfTarget } from "../documents/client";
import { usePdfFacts } from "../documents/facts";
import { useOwnedGithubStore } from "../documents/github";
import { CvLinksBlindSection, CvLinksSection } from "../documents/links";
import { CvAiSource, CvPageTarget } from "../documents/page-target";
import { PdfPane } from "../documents/viewer";
import { rememberScreen } from "../screen-memory";
import { clearApplicationCommandFor } from "./commands";
import { AssessmentPanel } from "./review/assessment-panel";
import {
  BlindNameProvider,
  BlindPane,
  useBlindScoring,
} from "./review/blind-pane";
import { FactsTab } from "./review/facts-tab";
import { IntegrityTab, useIntegrityReport } from "./review/integrity-tab";
import { NextApplicationLine } from "./review/next-application-view";
import { ReviewHeader } from "./review/review-header";
import { TimelineSection, useCvTimeline } from "./review/timeline-section";
import { loadReviewDocuments, useReviewCv } from "./review/use-review-cv";

type Loaded = {
  application: Application;
  candidate: Candidate;
  access: StaffAccess;
  /** Permissions allow scoring and reviewing CV items; combined with `blocked` at render. */
  canWriteBase: boolean;
};

type Failure = {
  applicationId: string;
  message: string;
  candidateId: string | null;
  retry: boolean;
};

const CONNECTION =
  "Chưa đọc được hồ sơ ứng tuyển. Kiểm tra kết nối rồi bấm Thử lại.";
const NOT_FOUND_OR_DENIED =
  "Không tìm thấy hồ sơ ứng tuyển này hoặc bạn không có quyền xem.";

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
  const [factsVersion, setFactsVersion] = useState(0);
  // Raised by the header badge to open the "Kiểm tra CV" tab.
  const [openIntegrity, setOpenIntegrity] = useState(0);
  const pane = useRef<HTMLElement>(null);
  const work = useRef<HTMLDivElement>(null);
  const integrity = useIntegrityReport(session, applicationId, factsVersion);
  const blindOn = useBlindScoring();
  useEffect(() => {
    if (!runId) return;
    rememberScreen(session, `screening.return:${runId}`, applicationId);
  }, [session, runId, applicationId]);
  const timeline = useCvTimeline(session, applicationId, factsVersion);
  const handleCandidateUpdated = useCallback(
    (candidate: Candidate) => {
      setLoaded((previous) =>
        previous &&
        previous.application.id === applicationId &&
        previous.candidate.id === candidate.id
          ? { ...previous, candidate }
          : previous,
      );
    },
    [applicationId],
  );
  const handleAccessLost = useCallback(() => {
    setAttempt((count) => count + 1);
  }, []);
  const cv = useReviewCv({
    session,
    applicationId,
    blindOn,
    paneRef: pane,
    workRef: work,
    onCandidateUpdated: handleCandidateUpdated,
    onAccessLost: handleAccessLost,
  });
  const currentLoaded =
    loaded && loaded.application.id === applicationId ? loaded : null;
  const currentFailure =
    failure && failure.applicationId === applicationId ? failure : null;
  const factsChanged = useCallback(() => {
    setFactsVersion((version) => version + 1);
  }, []);
  const factsState = usePdfFacts({
    session,
    target: cv.target,
    documentId: cv.activeDocumentId,
    onChanged: factsChanged,
  });
  const githubStore = useOwnedGithubStore(
    session,
    !blindOn &&
      currentLoaded !== null &&
      cv.target !== null &&
      cv.activeDocumentId !== null
      ? {
          target: cv.target,
          documentId: cv.activeDocumentId,
          applicationId: currentLoaded.application.id,
        }
      : null,
    true,
  );
  const handleMoved = useCallback((updated: Application) => {
    setLoaded((previous) =>
      previous &&
      previous.application.id === updated.id &&
      updated.revision >= previous.application.revision
        ? { ...previous, application: updated }
        : previous,
    );
  }, []);

  const { applyInitial, reset: resetCv, cancelRetry } = cv;
  // A passing session problem does not reload the screen: `blocked` only limits writing.
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const aborted = () => signal.aborted;
    const client = session.client();
    void (async () => {
      let candidateId: string | null = null;
      try {
        const access = await readStaffAccess(session, signal);
        const applicationResult = await client.GET(
          "/staff/v1/applications/{application_id}",
          { params: { path: { application_id: applicationId } }, signal },
        );
        if (aborted()) return;
        if (!applicationResult.response.ok || !applicationResult.data) {
          setLoaded(null);
          resetCv();
          const status = applicationResult.response.status;
          if (status === 403 || status === 404) {
            clearApplicationCommandFor(session, { applicationId });
            setFailure({
              applicationId,
              message: NOT_FOUND_OR_DENIED,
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
        if (aborted()) return;
        if (!candidateResult.response.ok || !candidateResult.data) {
          setLoaded(null);
          resetCv();
          const status = candidateResult.response.status;
          if (status === 403 || status === 404) {
            clearApplicationCommandFor(session, { candidateId });
            setFailure({
              applicationId,
              message: NOT_FOUND_OR_DENIED,
              candidateId: null,
              retry: false,
            });
            return;
          }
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
          clearApplicationCommandFor(session, { candidateId });
          setLoaded(null);
          resetCv();
          setFailure({
            applicationId,
            message: candidate.archived_at
              ? "Ứng viên đã lưu trữ. Khôi phục ứng viên để mở hồ sơ."
              : candidate.consent_status === "expired"
                ? CONSENT_EXPIRED_NOTICE
                : "Quyền hoặc đồng ý của ứng viên chưa có hiệu lực. Kiểm tra trong hồ sơ ứng viên.",
            candidateId,
            retry: false,
          });
          return;
        }
        const target: PdfTarget = {
          candidate_id: candidate.id,
          revision: candidate.revision,
        };
        const documents = await loadReviewDocuments(session, target, signal);
        if (documents === null || aborted()) return;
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
        if (aborted()) return;
        const canWriteBase =
          staffAccessMatches(session, access) &&
          access.permissions.includes("candidate.write");
        const checked = checkedCandidate(candidate);
        setLoaded({
          application,
          candidate: checked,
          access,
          canWriteBase,
        });
        applyInitial(
          applicationId,
          target,
          checked.scope_id,
          documents,
          latest,
        );
        setFailure(null);
      } catch {
        if (!aborted()) {
          setLoaded(null);
          resetCv();
          setFailure({
            applicationId,
            message: CONNECTION,
            candidateId,
            retry: true,
          });
        }
      }
    })();
    return () => {
      controller.abort();
      cancelRetry();
    };
  }, [session, applicationId, attempt, applyInitial, resetCv, cancelRetry]);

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
                size="sm"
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
              <Button variant="outline" size="sm" asChild>
                <a
                  href={`#candidates/${encodeURIComponent(currentFailure.candidateId)}`}
                >
                  Mở hồ sơ ứng viên
                </a>
              </Button>
            ) : (
              <Button variant="outline" size="sm" asChild>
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
    const { target, documents, source, newest, shown, activeDocumentId } = cv;
    if (!currentLoaded || !target || !documents)
      return (
        <p role="status" className="m-0 p-4 text-sm text-muted-foreground">
          Đang mở hồ sơ ứng tuyển…
        </p>
      );

    const { application } = currentLoaded;
    const canWrite = !blocked && currentLoaded.canWriteBase;
    const record = cv.pdfRecord;
    const readByAi =
      !!record &&
      !!source &&
      source.state !== "unavailable" &&
      record.id === source.document_id;
    const note = !record ? null : readByAi ? (
      <p className="pdf-pane-note">
        Bản CV AI gần nhất đã đọc.
        {source.state === "replaced" ? " Đã có bản mới hơn." : ""}
      </p>
    ) : record.id === newest?.id ? (
      <p className="pdf-pane-note">
        {source
          ? `Bản CV mới nhất. AI gần nhất đọc bản ${String(source.version_number)}.`
          : "Bản CV mới nhất."}
      </p>
    ) : (
      <p className="pdf-pane-note">
        Bản CV cũ. Mới nhất là bản{" "}
        {newest?.version_number ?? record.version_number}.
      </p>
    );
    const back = cv.hasReturnTo && (
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={cv.returnToWork}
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
          {cv.paneNotice && (
            <p
              role="alert"
              className="m-0 rounded-[var(--radius)] border border-[color-mix(in_oklab,var(--destructive)_35%,var(--border))] bg-destructive-soft px-3 py-2.5 text-[0.8125rem] font-medium text-destructive-soft-fg"
            >
              {cv.paneNotice}
            </p>
          )}
          {blindOn ? (
            <BlindPane
              key={application.id}
              session={session}
              applicationId={application.id}
              requestedId={cv.blindPickedId}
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
              clearQuote={cv.clearQuote}
              actions={back}
              onDocument={cv.setBlindDocumentId}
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
                  cv.setPage(record.id, page);
                }}
                note={note}
                quote={
                  shown.quote ? { text: shown.quote, seq: shown.seq } : null
                }
                clearQuote={cv.clearQuote}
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
                size="sm"
                onClick={cv.retryDocuments}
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
                Tải CV PDF tại mục Tài liệu CV trong hồ sơ ứng viên, hoặc chấm
                trực tiếp.
              </p>
            </div>
          )}
        </section>
        <div
          ref={work}
          className="@container/review-work flex min-w-0 flex-col rounded-[var(--radius-card)] border border-border bg-card px-4 pt-3.5 pb-4 text-sm leading-[1.6] text-foreground shadow-[var(--shadow-panel,var(--shadow-card))] [&_.assessment-panel]:my-0 [&_.pdf-facts]:p-0! [&_:is(p,h3,h4,td,dd)]:[overflow-wrap:anywhere]"
        >
          <AssessmentPanel
            session={session}
            applicationId={application.id}
            canWrite={canWrite}
            headingLevel={2}
            refreshKey={factsVersion}
            githubStore={githubStore}
            factsState={factsState}
            factsVersionNumber={cv.shownVersion}
            viewingNewestCv={cv.viewingNewest}
            otherCvVersions={cv.otherCvVersions}
            onOpenCv={cv.openCv}
            facts={
              activeDocumentId !== null
                ? (level, visible) => (
                    <div className="grid min-w-0 grid-cols-1 gap-4 [&>section]:mt-0">
                      <FactsTab
                        facts={factsState}
                        canWrite={canWrite}
                        headingLevel={level}
                        goTo={(page, quote) => {
                          cv.showPage({
                            documentId: activeDocumentId,
                            page,
                            quote,
                          });
                        }}
                      />
                      {blindOn ? (
                        <CvLinksBlindSection headingLevel={level} />
                      ) : (
                        <CvLinksSection
                          session={session}
                          target={target}
                          documentId={activeDocumentId}
                          headingLevel={level}
                          active={visible}
                          store={githubStore}
                        />
                      )}
                      <TimelineSection
                        state={timeline.state}
                        retry={timeline.retry}
                        shownDocumentId={activeDocumentId}
                        headingLevel={level}
                        goTo={(documentId, page, quote) => {
                          cv.showPage({ documentId, page, quote });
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
                  cv.showPage({ documentId, page });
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
    <CvPageTarget.Provider value={cv.showPage}>
      <CvAiSource.Provider value={cv.reportSource}>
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
