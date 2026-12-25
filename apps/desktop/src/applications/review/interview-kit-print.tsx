import { useEffect, useRef } from "react";
import { IconClipboardList } from "@tabler/icons-react";
import { Button } from "@cv/ui/components/ui/button";
import { formatTimestamp, recommendationLabel } from "../../format";
import type { IntegrityReport } from "../integrity";
import type { SavedAssessmentPrint } from "../print-sheet";
import { notesOmittedText, type TimelineReport } from "../timeline";
import { useRedact } from "./blind-pane";
import {
  buildInterviewKit,
  interviewKitTitle,
  type InterviewKit,
} from "./interview-kit-model";

/**
 * 1-click "Phiếu phỏng vấn" button in the review header: reads the latest saved assessment
 * through the shared print controller, builds an immutable printable interview sheet
 * (honoring blind mode), and opens the system print / Save-as-PDF dialog without leaving files.
 */
export function InterviewKitButton({
  print,
  candidateName,
  positionTitle,
  companyName,
  stageLabel,
  blindOn,
  timelineReport,
  integrityReport,
  reportsLoading = false,
}: {
  print: SavedAssessmentPrint;
  /** The name shown on screen: blind alias while blind scoring is on. */
  candidateName: string;
  positionTitle: string;
  companyName: string;
  stageLabel: string;
  blindOn: boolean;
  timelineReport: TimelineReport | null;
  integrityReport: IntegrityReport | null;
  reportsLoading?: boolean;
}) {
  const redact = useRedact();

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

  function startPrint() {
    if (reportsLoading) return;
    print.start((context) => {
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
      return {
        title: interviewKitTitle(kit),
        blind: kit.blind,
        content: <InterviewKitSheet kit={kit} />,
      };
    }, "interview-kit");
  }

  const loadingSelf =
    print.status === "loading" && print.source === "interview-kit";
  const failedSelf =
    print.status === "failed" && print.source === "interview-kit";
  const label = loadingSelf
    ? "Đang tạo phiếu…"
    : reportsLoading
      ? "Đang đọc CV…"
      : "Phiếu phỏng vấn";

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={print.status === "loading" || reportsLoading}
        aria-busy={loadingSelf}
        onClick={startPrint}
      >
        <IconClipboardList className="size-4" aria-hidden="true" />
        {label}
      </Button>
      {failedSelf && (
        <span role="alert" className="report-print-failed">
          Chưa tạo được phiếu phỏng vấn. Thử lại.
        </span>
      )}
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
      <p>{kit.savedNote}</p>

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

      {kit.missingParts.map((line) => (
        <p key={line}>{line}</p>
      ))}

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
