import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { IconClipboardList } from "@tabler/icons-react";
import { AssessmentRepository } from "@cv/api-client/assessment";
import type { MemorySessionState } from "@cv/api-client/session";
import { Button } from "@cv/ui/components/ui/button";
import { formatTimestamp, recommendationLabel } from "../../format";
import type { IntegrityReport } from "../integrity";
import { notesOmittedText, type TimelineReport } from "../timeline";
import { useRedact } from "./blind-pane";
import {
  buildInterviewKit,
  interviewKitTitle,
  type InterviewKit,
} from "./interview-kit-model";
import "../print.css";

type PrintJob = {
  id: number;
  kit: InterviewKit;
};

/**
 * 1-click "Phiếu phỏng vấn" button in the review header: fetches the latest saved assessment
 * context, builds an immutable printable interview sheet (honoring blind mode), and opens
 * the system print / Save-as-PDF dialog without leaving temporary files on disk.
 */
export function InterviewKitButton({
  session,
  applicationId,
  candidateName,
  positionTitle,
  companyName,
  stageLabel,
  blindOn,
  timelineReport,
  integrityReport,
}: {
  session: MemorySessionState;
  applicationId: string;
  /** The name shown on screen: blind alias while blind scoring is on. */
  candidateName: string;
  positionTitle: string;
  companyName: string;
  stageLabel: string;
  blindOn: boolean;
  timelineReport: TimelineReport | null;
  integrityReport: IntegrityReport | null;
}) {
  const redact = useRedact();
  const [status, setStatus] = useState<"idle" | "loading" | "failed">("idle");
  const [printJob, setPrintJob] = useState<PrintJob | null>(null);
  const requestRef = useRef<AbortController | null>(null);
  const jobIdRef = useRef(0);

  // Sync latest display/blind context in an effect so an in-flight fetch snapshots
  // the current blind state when it settles, without mutating refs during render.
  const latestRef = useRef({
    candidateName,
    positionTitle,
    companyName,
    stageLabel,
    blindOn,
    redact,
    timelineReport,
    integrityReport,
  });
  useEffect(() => {
    latestRef.current = {
      candidateName,
      positionTitle,
      companyName,
      stageLabel,
      blindOn,
      redact,
      timelineReport,
      integrityReport,
    };
  }, [
    candidateName,
    positionTitle,
    companyName,
    stageLabel,
    blindOn,
    redact,
    timelineReport,
    integrityReport,
  ]);

  useEffect(() => {
    requestRef.current?.abort();
    requestRef.current = null;
    setStatus("idle");
    setPrintJob(null);
    return () => {
      requestRef.current?.abort();
      requestRef.current = null;
    };
  }, [applicationId, session]);

  // If blind scoring turns on while a non-blind sheet is still mounted, clear it immediately.
  useEffect(() => {
    if (blindOn && printJob && !printJob.kit.blind) {
      setPrintJob(null);
    }
  }, [blindOn, printJob]);

  useEffect(() => {
    if (!printJob) return;
    const activeJobId = printJob.id;
    const previousTitle = document.title;
    document.title = interviewKitTitle(printJob.kit);
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      window.removeEventListener("afterprint", done);
      document.title = previousTitle;
    };
    const done = () => {
      cleanup();
      setPrintJob((current) => (current?.id === activeJobId ? null : current));
    };
    window.addEventListener("afterprint", done, { once: true });
    try {
      window.print();
    } catch {
      cleanup();
      setPrintJob((current) => (current?.id === activeJobId ? null : current));
    }
    return cleanup;
  }, [printJob]);

  function startPrint() {
    if (requestRef.current && !requestRef.current.signal.aborted) return;
    const controller = new AbortController();
    requestRef.current = controller;
    setStatus("loading");
    new AssessmentRepository(session)
      .context(applicationId, controller.signal)
      .then(
        (context) => {
          if (requestRef.current === controller) requestRef.current = null;
          if (controller.signal.aborted) return;
          const current = latestRef.current;
          const kit = buildInterviewKit(
            {
              candidateName: current.candidateName,
              positionTitle: current.positionTitle,
              companyName: current.companyName,
              stageLabel: current.stageLabel,
              blind: current.blindOn,
              context,
              timeline: current.timelineReport,
              integrity: current.integrityReport,
              printedAt: new Date().toISOString(),
            },
            {
              recommendation: recommendationLabel,
              time: formatTimestamp,
              redact: current.redact,
            },
          );
          jobIdRef.current += 1;
          setStatus("idle");
          setPrintJob({ id: jobIdRef.current, kit });
        },
        () => {
          if (requestRef.current === controller) requestRef.current = null;
          if (!controller.signal.aborted) setStatus("failed");
        },
      );
  }

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={status === "loading"}
        aria-busy={status === "loading"}
        onClick={startPrint}
      >
        <IconClipboardList className="size-4" aria-hidden="true" />
        {status === "loading" ? "Đang tạo phiếu…" : "Phiếu phỏng vấn"}
      </Button>
      {status === "failed" && (
        <span role="alert" className="report-print-failed">
          Chưa tạo được phiếu phỏng vấn. Thử lại.
        </span>
      )}
      {printJob &&
        createPortal(<InterviewKitSheet kit={printJob.kit} />, document.body)}
    </>
  );
}

function InterviewKitSheet({ kit }: { kit: InterviewKit }) {
  const omittedNote = notesOmittedText(kit.timelineNotesOmitted);
  const hasAiSuggestions =
    kit.aiVerifyItems.length > 0 || kit.aiQuestions.length > 0;

  return (
    <article className="print-report" lang="vi">
      <h1>Phiếu phỏng vấn ứng viên</h1>
      <dl className="print-report-facts">
        <div>
          <dt>Ứng viên</dt>
          <dd>{kit.candidate}</dd>
        </div>
        <div>
          <dt>Vị trí</dt>
          <dd>
            {kit.position} · {kit.company}
          </dd>
        </div>
        <div>
          <dt>Giai đoạn</dt>
          <dd>{kit.stage}</dd>
        </div>
        <div>
          <dt>Bộ tiêu chí</dt>
          <dd>{kit.rubric}</dd>
        </div>
        <div>
          <dt>Tổng điểm đã chấm</dt>
          <dd>{kit.total}</dd>
        </div>
        <div>
          <dt>Khuyến nghị hiện tại</dt>
          <dd>{kit.recommendation}</dd>
        </div>
      </dl>

      {kit.mandatoryAlerts.length > 0 && (
        <section>
          <h2>Tiêu chí bắt buộc cần kiểm chứng</h2>
          <ul>
            {kit.mandatoryAlerts.map((item) => (
              <li key={item.key}>
                <strong>
                  {item.title} ({item.weight}):
                </strong>{" "}
                {item.rule} — Trạng thái: {item.state}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="print-report-flow">
        <h2>Tiêu chí chưa rõ hoặc chưa chấm (ưu tiên theo trọng số)</h2>
        {!kit.hasRubric ? (
          <p>Hồ sơ chưa gắn bộ tiêu chí nên chưa có tiêu chí cần hỏi.</p>
        ) : kit.unknownCriteria.length > 0 ? (
          <table>
            <thead>
              <tr>
                <th scope="col">Tiêu chí</th>
                <th scope="col">Trọng số</th>
                <th scope="col">Trạng thái</th>
                <th scope="col" className="print-notes-col">
                  Ghi chú phỏng vấn
                </th>
              </tr>
            </thead>
            <tbody>
              {kit.unknownCriteria.map((criterion) => (
                <tr key={criterion.key}>
                  <th scope="row">
                    {criterion.title}
                    {criterion.mandatory && (
                      <small>{criterion.mandatory}</small>
                    )}
                  </th>
                  <td>{criterion.weight}</td>
                  <td>{criterion.status}</td>
                  <td></td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p>
            Tất cả tiêu chí trong bộ tiêu chí đã được nhân viên xác nhận mức
            điểm.
          </p>
        )}
      </section>

      {(kit.timelineNotes.length > 0 || omittedNote !== null) && (
        <section className="print-report-flow">
          <h2>Điểm cần hỏi thêm về dòng thời gian CV</h2>
          {kit.timelineNotes.length > 0 && (
            <ul>
              {kit.timelineNotes.map((item, index) => (
                <li key={`${item.label}-${String(index)}`}>
                  <strong>{item.label}:</strong> {item.text}
                </li>
              ))}
            </ul>
          )}
          {omittedNote && <p className="print-report-note">{omittedNote}</p>}
        </section>
      )}

      {kit.integrityHints.length > 0 && (
        <section>
          <h2>Lưu ý kiểm tra CV (chỉ báo trung tính)</h2>
          <ul>
            {kit.integrityHints.map((hint, index) => (
              <li key={`${hint.label}-${String(index)}`}>
                {hint.label}
                {hint.page !== null ? ` (trang ${String(hint.page)})` : ""}
              </li>
            ))}
          </ul>
        </section>
      )}

      {hasAiSuggestions && (
        <section className="print-report-flow">
          <h2>Gợi ý từ AI (chỉ để tham khảo, chưa xác nhận)</h2>
          {kit.aiSourceNotice && (
            <p className="print-report-note">{kit.aiSourceNotice}</p>
          )}
          {kit.aiVerifyItems.length > 0 && (
            <>
              <p>
                <strong>Điểm AI gợi ý xác minh:</strong>
              </p>
              <ul>
                {kit.aiVerifyItems.map((item, index) => (
                  <li key={`${String(index)}-${item}`}>{item}</li>
                ))}
              </ul>
            </>
          )}
          {kit.aiQuestions.length > 0 && (
            <>
              <p>
                <strong>Câu hỏi phỏng vấn gợi ý:</strong>
              </p>
              <ul>
                {kit.aiQuestions.map((question, index) => (
                  <li key={`${String(index)}-${question}`}>{question}</li>
                ))}
              </ul>
            </>
          )}
        </section>
      )}

      {kit.notes.map((note) => (
        <p key={note} className="print-report-note">
          {note}
        </p>
      ))}
      <p className="print-report-note">In lúc {kit.printedAt}.</p>
    </article>
  );
}
