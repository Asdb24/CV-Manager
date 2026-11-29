import { useId } from "react";
import {
  IconArrowRight,
  IconBriefcase2,
  IconBuilding,
  IconInfoCircle,
  IconUserCircle,
  IconUsers,
} from "@tabler/icons-react";
import type { StaffRoute } from "@cv/ui/reference/StaffFrame";
import { Button } from "@cv/ui/reference/components/ui/button";
import "./overview.css";

export type OverviewDeskProps = {
  navigate: (route: StaffRoute) => void;
  account: string;
  role: string;
  connection: string;
};

/** Navigation and session context only; the authenticated host owns all data. */
export function OverviewDesk({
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
              <dt>Không gian</dt>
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

      <div className="overview-desk-availability">
        <IconInfoCircle size={18} stroke={1.75} aria-hidden="true" />
        <p>
          Nhân viên chấm hồ sơ theo bộ tiêu chí đã duyệt; đề xuất AI chỉ để tham
          khảo và không được tính là điểm. Mức “Chưa rõ” không được tính là 0.
          Đối chiếu, phân công hồ sơ và báo cáo chưa có trong phiên bản này.
        </p>
      </div>
    </div>
  );
}
