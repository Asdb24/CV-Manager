import { useCallback, useEffect, useRef, useState } from "react";
import type { Application } from "@cv/api-client/application";
import {
  AssessmentRepository,
  type AiProposalSource,
} from "@cv/api-client/assessment";
import { readStaffAccess, staffAccessMatches } from "@cv/api-client/company";
import type { MemorySessionState } from "@cv/api-client/session";
import { IconArrowLeft } from "@tabler/icons-react";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import type { Candidate } from "../candidates/client";
import {
  listPdfs,
  PdfRequestError,
  type PdfRecord,
  type PdfTarget,
} from "../documents/client";
import {
  CvAiSource,
  CvPageTarget,
  type CvPageRequest,
} from "../documents/page-target";
import { PdfPane } from "../documents/viewer";
import { BLIND_NOTE, blindAlias } from "./blind";
import { reportCodes } from "./integrity";
import { IntegrityBadge } from "./integrity-badge";
import { AssessmentPanel } from "./review/assessment-panel";
import {
  BlindNameProvider,
  BlindPane,
  BlindToggle,
  useBlindScoring,
} from "./review/blind-pane";
import { FactsTab } from "./review/facts-tab";
import { FairnessCheckButton } from "./review/fairness-dialog";
import { IntegrityTab, useIntegrityReport } from "./review/integrity-tab";
import { ReportPrintButton } from "./review/report-print";
import { TimelineSection, useCvTimeline } from "./review/timeline-section";
import { useShownFacts } from "./review/use-shown-facts";
import { AiWorkerStatusChip } from "../operations/ai-worker-card";

/** The uploads staff can open, newest first, or why the list could not be read. */
type Documents =
  | { state: "ready"; records: PdfRecord[] }
  | { state: "failed"; message: string };

type Loaded = {
  application: Pick<
    Application,
    "id" | "position_title" | "company_name" | "stage_label"
  >;
  candidate: Pick<Candidate, "id" | "display_name">;
  target: PdfTarget;
  documents: Documents;
  /** Permissions allow scoring assessments (Admin candidate.write or Recruiter application.read.assigned). */
  canWriteBase: boolean;
  /** Permissions allow queueing / re-running AI jobs (`ai.queue`, Admin only). */
  canQueueAi: boolean;
  /** Permissions allow managing AI Worker (`ai.worker.manage`, Admin only). */
  canManageWorker: boolean;
  /** Permissions allow opening the global candidate profile (`candidate.read`, Admin only). */
  canOpenCandidate: boolean;
};

type Failure = {
  message: string;
  candidateId: string | null;
  retry: boolean;
  revoked?: boolean;
  canOpenCandidate?: boolean;
};

/** The page on view and, after a jump from a citation, the quote cited there. */
type Shown = { id: string; page: number; quote: string | null; seq: number };

function viewable(record: PdfRecord): boolean {
  return (
    !record.removed_at &&
    !record.invalidated_at &&
    record.security_state === "not_required"
  );
}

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

// Stable callback reference so the viewer's effects do not rerun on parent renders.
const noopPreview = () => undefined;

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
  blocked,
}: {
  session: MemorySessionState;
  applicationId: string;
  blocked: boolean;
}) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [source, setSource] = useState<AiProposalSource | null>(null);
  const [shown, setShown] = useState<Shown | null>(null);
  const [paneNotice, setPaneNotice] = useState<string | null>(null);
  const [factsVersion, setFactsVersion] = useState(0);
  // Raised by the header badge to open the "Kiểm tra CV" tab.
  const [openIntegrity, setOpenIntegrity] = useState(0);
  const integrity = useIntegrityReport(session, applicationId, factsVersion);
  const blindOn = useBlindScoring();
  const timeline = useCvTimeline(session, applicationId, factsVersion);
  const shownFacts = useShownFacts(
    session,
    loaded?.target ?? null,
    shown?.id ?? null,
    factsVersion,
  );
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
      let canOpenCandidate = false;
      try {
        const access = await readStaffAccess(session, signal);
        const matched = staffAccessMatches(session, access);
        canOpenCandidate =
          matched && access.permissions.includes("candidate.read");
        const applicationResult = await client.GET(
          "/staff/v1/applications/{application_id}",
          { params: { path: { application_id: applicationId } }, signal },
        );
        if (!applicationResult.response.ok || !applicationResult.data) {
          const errRecord = applicationResult.error as
            { code?: unknown; message?: unknown } | undefined;
          const revoked =
            applicationResult.response.status === 403 &&
            errRecord?.code === "BATCH_ACCESS_REVOKED";
          setLoaded(null);
          setSource(null);
          setShown(null);
          setFailure({
            message: revoked
              ? typeof errRecord.message === "string"
                ? errRecord.message
                : "Lô chấm này đã được thu hồi hoặc chuyển giao cho nhân viên khác."
              : "Không tìm thấy hồ sơ ứng tuyển này hoặc bạn không có quyền xem.",
            candidateId: null,
            retry: false,
            revoked,
          });
          return;
        }
        const application = applicationResult.data;
        candidateId = application.candidate_id;
        const candidateResult = await client.GET(
          "/staff/v1/candidates/{candidate_id}",
          {
            params: { path: { candidate_id: application.candidate_id } },
            signal,
          },
        );
        if (!candidateResult.response.ok || !candidateResult.data) {
          const errRecord = candidateResult.error as
            { code?: unknown; message?: unknown } | undefined;
          const revoked =
            candidateResult.response.status === 403 &&
            errRecord?.code === "BATCH_ACCESS_REVOKED";
          setLoaded(null);
          setSource(null);
          setShown(null);
          setFailure({
            message: revoked
              ? "Lô chấm chứa hồ sơ này đã bị thu hồi hoặc chuyển giao cho nhân viên khác."
              : "Không đọc được thông tin ứng viên của hồ sơ này.",
            candidateId: revoked ? null : candidateId,
            retry: !revoked,
            revoked,
            canOpenCandidate: revoked ? false : canOpenCandidate,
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
            message: candidate.archived_at
              ? "Ứng viên đã được lưu trữ. Khôi phục ứng viên trước khi mở hồ sơ ứng tuyển."
              : "Chưa thể mở hồ sơ ứng tuyển khi quyền hoặc đồng ý của ứng viên chưa có hiệu lực. Xem trạng thái đồng ý trong hồ sơ ứng viên.",
            candidateId,
            retry: false,
            canOpenCandidate,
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
            records.push(...page.items.filter(viewable));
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
          matched &&
          (access.permissions.includes("candidate.write") ||
            access.permissions.includes("application.read.assigned"));
        const canQueueAi = matched && access.permissions.includes("ai.queue");
        const canManageWorker =
          matched && access.permissions.includes("ai.worker.manage");
        const records =
          documents.state === "ready" ? documents.records : ([] as PdfRecord[]);
        const fromSource =
          latest && latest.state !== "unavailable"
            ? records.find((record) => record.id === latest.document_id)
            : undefined;
        const first = fromSource ?? records[0];
        setLoaded({
          application,
          candidate,
          target,
          documents,
          canWriteBase,
          canQueueAi,
          canManageWorker,
          canOpenCandidate,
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
            message: CONNECTION,
            candidateId,
            retry: true,
            canOpenCandidate,
          });
      }
    })();
    return () => {
      controller.abort();
    };
  }, [session, applicationId, attempt]);

  const records =
    loaded?.documents.state === "ready" ? loaded.documents.records : undefined;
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
        setPaneNotice(
          "Không mở được bản CV của trích dẫn này: tệp đã bị gỡ hoặc không còn được phép mở.",
        );
        return;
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
    [records, blindOn],
  );
  const reportSource = useCallback((next: AiProposalSource) => {
    setSource((previous) => (sameSource(previous, next) ? previous : next));
  }, []);
  const factsChanged = useCallback(() => {
    setFactsVersion((version) => version + 1);
  }, []);

  const handleAccessRevoked = useCallback((revokedMessage: string) => {
    setLoaded(null);
    setSource(null);
    setShown(null);
    setFailure({
      message: revokedMessage,
      candidateId: null,
      retry: false,
      revoked: true,
    });
  }, []);

  const candidateId = loaded?.candidate.id ?? failure?.candidateId ?? null;
  const integrityReport =
    integrity.state.kind === "ready" ? integrity.state.report : null;
  const heading = (
    <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 rounded-[var(--radius-card)] border border-border bg-card px-4 py-3 shadow-[var(--shadow-card)]">
      <div className="flex min-w-0 flex-[1_1_18rem] flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <h1
            tabIndex={-1}
            className="m-0 text-lg font-bold leading-[1.3] text-foreground"
          >
            Đánh giá hồ sơ
          </h1>
          {loaded && (
            <Badge variant="secondary" className="whitespace-nowrap">
              {loaded.application.stage_label}
            </Badge>
          )}
        </div>
        {loaded && (
          <p className="m-0 text-[0.8125rem] leading-[1.45] text-muted-foreground">
            <strong className="font-semibold text-foreground">
              {blindOn
                ? blindAlias(loaded.application.id)
                : (loaded.candidate.display_name ??
                  "Ứng viên chưa có tên hiển thị")}
            </strong>{" "}
            · {loaded.application.position_title} ·{" "}
            {loaded.application.company_name} · Giai đoạn:{" "}
            {loaded.application.stage_label}
          </p>
        )}
        {blindOn && (
          <p className="m-0 text-xs font-medium text-[var(--brand-text)]">
            {BLIND_NOTE}
          </p>
        )}
      </div>
      <div className="flex min-w-0 max-w-full flex-[0_1_auto] flex-wrap items-center gap-2">
        {loaded && integrityReport && (
          <IntegrityBadge
            summary={{
              count: integrityReport.items.length,
              codes: reportCodes(integrityReport),
            }}
            onOpen={() => {
              setOpenIntegrity((count) => count + 1);
            }}
          />
        )}
        <BlindToggle />
        {loaded && loaded.canQueueAi && (
          <FairnessCheckButton
            session={session}
            applicationId={loaded.application.id}
            canWrite={!blocked && loaded.canWriteBase}
          />
        )}
        {loaded && (
          <ReportPrintButton
            session={session}
            applicationId={loaded.application.id}
            candidateName={
              blindOn
                ? blindAlias(loaded.application.id)
                : (loaded.candidate.display_name ??
                  "Ứng viên chưa có tên hiển thị")
            }
            positionTitle={loaded.application.position_title}
            companyName={loaded.application.company_name}
            stageLabel={loaded.application.stage_label}
          />
        )}
        {candidateId &&
        (loaded?.canOpenCandidate ?? failure?.canOpenCandidate) ? (
          <Button variant="outline" size="sm" asChild>
            <a href={`#candidates/${encodeURIComponent(candidateId)}`}>
              <IconArrowLeft className="size-4" aria-hidden="true" />
              Về hồ sơ ứng viên
            </a>
          </Button>
        ) : (
          <Button variant="outline" size="sm" asChild>
            <a href="#review">
              <IconArrowLeft className="size-4" aria-hidden="true" />
              Về danh sách đánh giá
            </a>
          </Button>
        )}
      </div>
    </header>
  );

  function body() {
    if (failure)
      return (
        <section
          className="grid justify-items-start gap-3 rounded-[var(--radius-card)] border border-[color-mix(in_oklab,var(--destructive)_35%,var(--border))] bg-card p-5 shadow-[var(--shadow-card)]"
          role="alert"
        >
          <h2 className="m-0 text-[1.0625rem] font-bold text-foreground">
            Chưa mở được màn hình đánh giá
          </h2>
          <p className="m-0 text-muted-foreground">{failure.message}</p>
          <div className="flex flex-wrap gap-2">
            {failure.retry && (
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
            {failure.revoked ? (
              <Button variant="outline" asChild>
                <a href="#overview">Về trang Tổng quan</a>
              </Button>
            ) : (
              !failure.candidateId && (
                <Button variant="outline" asChild>
                  <a href="#review">Về danh sách đánh giá</a>
                </Button>
              )
            )}
          </div>
        </section>
      );
    if (!loaded)
      return (
        <p role="status" className="m-0 p-4 text-sm text-muted-foreground">
          Đang mở hồ sơ ứng tuyển…
        </p>
      );

    const { application, target, documents } = loaded;
    const canWrite = !blocked && loaded.canWriteBase;
    const newest =
      documents.state === "ready" ? documents.records[0] : undefined;
    const record =
      shown && documents.state === "ready"
        ? documents.records.find((item) => item.id === shown.id)
        : undefined;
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
      <div className="review-split grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <section
          ref={pane}
          className="static flex min-w-0 max-h-none flex-col gap-2.5 overflow-visible rounded-[var(--radius-card)] border border-border bg-card p-3.5 shadow-[var(--shadow-panel)] lg:sticky lg:top-[72px] lg:max-h-[calc(100dvh-88px)] lg:overflow-auto [&>.pdf-pane]:flex! [&>.pdf-pane]:min-h-0 [&>.pdf-pane]:flex-auto [&>.pdf-pane]:flex-col [&_.pdf-viewer-pages]:min-h-48! [&_.pdf-viewer-pages]:max-h-[55dvh]! [&_.pdf-viewer-pages]:flex-none! [&_.pdf-viewer-pages]:rounded-[var(--radius)] [&_.pdf-viewer-pages]:bg-[color-mix(in_oklab,var(--muted)_50%,var(--card))]! [&_.pdf-viewer-pages]:p-2 lg:[&_.pdf-viewer-pages]:max-h-none! lg:[&_.pdf-viewer-pages]:flex-auto! [&_.pdf-viewer-pages_canvas]:shadow-[var(--shadow-card)]"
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
              session={session}
              applicationId={application.id}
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
            />
          ) : record && shown ? (
            <PdfPane
              key={record.id}
              session={session}
              target={target}
              record={record}
              page={shown.page}
              setPage={(page) => {
                setShown({ id: record.id, page, quote: null, seq: 0 });
              }}
              onPreview={noopPreview}
              note={note}
              quote={shown.quote ? { text: shown.quote, seq: shown.seq } : null}
              clearQuote={() => {
                setShown({ ...shown, quote: null });
                setReturnTo(null);
              }}
              actions={back}
            />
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
          className="@container/review-work flex min-w-0 flex-col rounded-[var(--radius-card)] border border-border bg-card px-4 pt-3.5 pb-4 text-sm leading-[1.6] text-foreground shadow-[var(--shadow-panel)] [&_.assessment-panel]:my-0 [&_.pdf-facts]:max-h-none! [&_.pdf-facts]:overflow-visible! [&_.pdf-facts]:p-0! [&_:is(p,h3,h4,td,dd)]:[overflow-wrap:anywhere]"
        >
          <AssessmentPanel
            session={session}
            applicationId={application.id}
            canWrite={canWrite}
            canQueueAi={!blocked && loaded.canQueueAi}
            onAccessRevoked={handleAccessRevoked}
            headingLevel={2}
            refreshKey={factsVersion}
            shownFacts={shownFacts}
            facts={
              record
                ? (level) => (
                    <>
                      <TimelineSection
                        state={timeline.state}
                        retry={timeline.retry}
                        shownDocumentId={record.id}
                        headingLevel={level}
                        goTo={(documentId, page, quote) => {
                          showPage({ documentId, page, quote });
                        }}
                      />
                      <FactsTab
                        key={record.id}
                        session={session}
                        target={target}
                        documentId={record.id}
                        canWrite={canWrite}
                        headingLevel={level}
                        onChanged={factsChanged}
                        goTo={(page, quote) => {
                          showPage({ documentId: record.id, page, quote });
                        }}
                      />
                    </>
                  )
                : undefined
            }
            integrity={(level) => (
              <IntegrityTab
                state={integrity.state}
                retry={integrity.retry}
                shownDocumentId={record?.id ?? null}
                goTo={(documentId, page) => {
                  // No quote: an excerpt is cut or has hidden parts, so it may not match.
                  showPage({ documentId, page });
                }}
                headingLevel={level}
              />
            )}
            integrityCount={integrityReport?.items.length ?? 0}
            openIntegrity={openIntegrity}
          />
        </div>
      </div>
    );
  }

  return (
    <CvPageTarget.Provider value={showPage}>
      <CvAiSource.Provider value={reportSource}>
        {/* One tree in every state, so the focused page heading is never replaced. */}
        <BlindNameProvider value={loaded?.candidate.display_name ?? null}>
          <div className="flex min-w-0 flex-col gap-3">
            {heading}
            {body()}
            {loaded?.canManageWorker && (
              <AiWorkerStatusChip
                session={session}
                enabled={loaded.canManageWorker}
              />
            )}
          </div>
        </BlindNameProvider>
      </CvAiSource.Provider>
    </CvPageTarget.Provider>
  );
}
