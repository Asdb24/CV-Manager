import { useEffect, useId, useState } from "react";
import {
  IconArrowRight,
  IconChartBar,
  IconBriefcase2,
  IconBuilding,
  IconInfoCircle,
  IconUserCircle,
  IconUsers,
} from "@tabler/icons-react";
import type { StaffRoute } from "@cv/ui/reference/StaffFrame";
import { ReportRepository, type ReportSummary } from "@cv/api-client/report";
import type { MemorySessionState } from "@cv/api-client/session";
import { Button } from "@cv/ui/reference/components/ui/button";
import "./overview.css";

export type OverviewDeskProps = {
  session: MemorySessionState | undefined;
  navigate: (route: StaffRoute) => void;
  account: string;
  role: string;
  connection: string;
};

type Figures =
  | { kind: "loading" }
  | { kind: "ready"; summary: ReportSummary }
  | { kind: "failed" };

/** Agency-wide counts from the report summary; nothing is shown as 0 when unread. */
function OverviewFigures({
  session,
  navigate,
}: {
  session: MemorySessionState;
  navigate: (route: StaffRoute) => void;
}) {
  const id = useId();
  const [figures, setFigures] = useState<Figures>({ kind: "loading" });
  useEffect(() => {
    const controller = new AbortController();
    new ReportRepository(session)
      .summary({ companyId: null, positionId: null }, controller.signal)
      .then(
        (summary) => {
          setFigures({ kind: "ready", summary });
        },
        () => {
          if (!controller.signal.aborted) setFigures({ kind: "failed" });
        },
      );
    return () => {
      controller.abort();
    };
  }, [session]);
  const summary = figures.kind === "ready" ? figures.summary : null;
  return (
    <section
      className="overview-desk-figures"
      aria-labelledby={`${id}-figures`}
    >
      <div className="overview-desk-section-heading">
        <h2 id={`${id}-figures`}>Số liệu hồ sơ</h2>
      </div>
      {figures.kind === "loading" && (
        <p role="status" className="overview-desk-figures-note">
          Đang đọc số liệu…
        </p>
      )}
      {figures.kind === "failed" && (
        <p role="status" className="overview-desk-figures-note">
          Chưa đọc được số liệu. Mở mục Báo cáo để thử lại.
        </p>
      )}
      {summary && (
        <dl className="overview-desk-figure-list">
          <div>
            <dt>Hồ sơ ứng tuyển</dt>
            <dd>{summary.applications}</dd>
          </div>
          <div>
            <dt>Có tổng điểm đã chấm</dt>
            <dd>{summary.assessments.scored}</dd>
          </div>
          <div>
            <dt>Chưa chấm</dt>
            <dd>{summary.assessments.not_assessed}</dd>
          </div>
          <div>
            <dt>Có tiêu chí Chưa rõ</dt>
            <dd>{summary.assessments.total_unknown}</dd>
          </div>
          <div>
            <dt>Đang phỏng vấn</dt>
            <dd>{summary.stages.interview}</dd>
          </div>
          <div>
            <dt>Đã tuyển</dt>
            <dd>{summary.stages.hired}</dd>
          </div>
        </dl>
      )}
      {summary && summary.assessments.not_assessed > 0 && (
        <p className="overview-desk-figures-note">
          Để chấm, mở Ứng viên, chọn hồ sơ, rồi bấm “Mở màn hình đánh giá”.
        </p>
      )}
      <Button
        type="button"
        variant="link"
        onClick={() => {
          navigate("reports");
        }}
      >
        <IconChartBar size={16} aria-hidden="true" />
        Xem báo cáo
        <IconArrowRight size={16} aria-hidden="true" />
      </Button>
    </section>
  );
}

/** Navigation, session context and agency-wide counts read by the authenticated host. */
export function OverviewDesk({
  session,
  navigate,
  account,
  role,
  connection,
}: OverviewDeskProps) {
  const id = useId();
  return (
    <div className="overview-desk">
      <header className="overview-desk-heading">
        <h1 tabIndex={-1}>Tổng quan</h1>
        <p>
          Mở hồ sơ hoặc chuẩn bị thông tin tuyển dụng cho công việc tiếp theo.
        </p>
      </header>

      <div className="overview-desk-layout">
        <section className="overview-desk-work" aria-labelledby={`${id}-work`}>
          <div className="overview-desk-section-heading">
            <h2 id={`${id}-work`}>Hồ sơ và tuyển dụng</h2>
          </div>
          <ul className="overview-desk-worklist">
            <li className="overview-desk-primary">
              <IconUsers size={28} stroke={1.75} aria-hidden="true" />
              <div className="overview-desk-primary-copy">
                <h3>Hồ sơ ứng viên</h3>
                <p>
                  Xem thông tin và lịch sử của hồ sơ bạn được phép truy cập.
                </p>
                <Button
                  type="button"
                  onClick={() => {
                    navigate("candidates");
                  }}
                >
                  Xem ứng viên
                  <IconArrowRight size={18} aria-hidden="true" />
                </Button>
              </div>
            </li>
            <li className="overview-desk-workrow">
              <IconBuilding size={20} stroke={1.5} aria-hidden="true" />
              <div className="overview-desk-row-copy">
                <Button
                  type="button"
                  variant="link"
                  onClick={() => {
                    navigate("companies");
                  }}
                >
                  Xem công ty
                  <IconArrowRight size={16} aria-hidden="true" />
                </Button>
                <p>Xem doanh nghiệp và thông tin liên hệ.</p>
              </div>
            </li>
            <li className="overview-desk-workrow">
              <IconBriefcase2 size={20} stroke={1.5} aria-hidden="true" />
              <div className="overview-desk-row-copy">
                <Button
                  type="button"
                  variant="link"
                  onClick={() => {
                    navigate("positions");
                  }}
                >
                  Quản lý vị trí tuyển dụng
                  <IconArrowRight size={16} aria-hidden="true" />
                </Button>
                <p>Chọn công ty, xem vị trí và bộ tiêu chí.</p>
              </div>
            </li>
          </ul>
        </section>

        <aside
          className="overview-desk-session"
          aria-labelledby={`${id}-session`}
        >
          <div className="overview-desk-session-heading">
            <IconUserCircle size={22} stroke={1.75} aria-hidden="true" />
            <h2 id={`${id}-session`}>Phiên làm việc</h2>
          </div>
          <p className="overview-desk-session-intro">
            Thông tin của phiên đang đăng nhập.
          </p>
          <dl className="overview-desk-session-facts">
            <div>
              <dt>Tài khoản</dt>
              <dd>{account}</dd>
            </div>
            <div>
              <dt>Vai trò</dt>
              <dd>{role}</dd>
            </div>
            <div>
              <dt>Dữ liệu</dt>
              <dd>{connection}</dd>
            </div>
          </dl>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              navigate("settings");
            }}
          >
            Xem cài đặt
          </Button>
        </aside>
      </div>

      {session && <OverviewFigures session={session} navigate={navigate} />}

      <div className="overview-desk-availability">
        <IconInfoCircle size={18} stroke={1.75} aria-hidden="true" />
        <p>
          Nhân viên chấm hồ sơ theo bộ tiêu chí đã duyệt; đề xuất AI chỉ để tham
          khảo và không được tính là điểm. Mức “Chưa rõ” không được tính là 0.
          Đối chiếu nhiều hồ sơ và phân công hồ sơ chưa có trong phiên bản này.
        </p>
      </div>
    </div>
  );
}
