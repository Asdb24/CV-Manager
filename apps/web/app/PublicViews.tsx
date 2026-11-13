"use client";

import { Button } from "@cv/ui/reference/components/ui/button";
import { IconArrowLeft, IconFileText, IconKey } from "@tabler/icons-react";

export type PublicRoute = "jobs" | "apply" | "receipt" | "tracking";

/** Unavailable services stay explicit; this module never creates a sample receipt. */
export function PublicViews({
  route,
  navigate,
  check,
  loading,
  message,
  error,
}: {
  route: PublicRoute;
  navigate: (next: PublicRoute) => void;
  check: () => void;
  loading: boolean;
  message: string;
  error: boolean;
}) {
  if (route === "jobs")
    return (
      <>
        <header className="careers-hero">
          <div className="hero-title-group">
            <p className="careers-context">Cơ hội nghề nghiệp</p>
            <h1 tabIndex={-1}>
              Tìm vị trí
              <br />
              <span>phù hợp với bạn</span>
            </h1>
            <p>
              Đối chiếu kinh nghiệm và kỹ năng trong CV với yêu cầu của vị trí
              bạn muốn ứng tuyển.
            </p>
            <a className="browse-link" href="#open-positions">
              Xem vị trí tuyển dụng
            </a>
          </div>
          <aside className="application-guide" aria-label="Hướng dẫn ứng tuyển">
            <span className="guide-icon">
              <IconFileText size={26} aria-hidden="true" />
            </span>
            <h2>
              Chuẩn bị một CV
              <br />
              có nội dung văn bản
            </h2>
            <p>
              Mở tệp PDF và thử chọn, sao chép một đoạn chữ; tránh CV chỉ gồm
              ảnh chụp.
            </p>
            <div className="guide-receipt">
              <IconFileText size={20} aria-hidden="true" />
              <p>Kiểm tra email và số điện thoại liên hệ ghi trong CV.</p>
            </div>
          </aside>
        </header>
        <section
          id="open-positions"
          className="open-positions"
          aria-labelledby="open-heading"
        >
          <div className="catalog-heading">
            <h2 id="open-heading">Vị trí tuyển dụng</h2>
          </div>
          <div className="catalog-empty">
            <h3>Kết nối dịch vụ tuyển dụng</h3>
            <p>Kiểm tra kết nối không tạo hồ sơ hoặc biên nhận.</p>
            <Button
              disabled={loading}
              aria-busy={loading}
              aria-describedby="public-connection-status"
              onClick={check}
            >
              Kiểm tra kết nối
            </Button>
            <p id="public-connection-status" role={error ? "alert" : "status"}>
              {message}
            </p>
          </div>
        </section>
      </>
    );
  if (route === "apply")
    return (
      <>
        <button
          className="back-to-jobs"
          onClick={() => {
            navigate("jobs");
          }}
        >
          <IconArrowLeft size={17} aria-hidden="true" />
          Về danh sách việc làm
        </button>
        <header className="process-heading">
          <p>Ứng tuyển</p>
          <h1 tabIndex={-1}>Gửi hồ sơ ứng tuyển</h1>
        </header>
        <div className="application-layout">
          <aside className="application-context">
            <IconFileText size={26} aria-hidden="true" />
            <h2>Chuẩn bị hồ sơ</h2>
            <p>
              Chuẩn bị họ tên, email liên hệ và CV dạng PDF có thể chọn, sao
              chép chữ.
            </p>
            <p className="prototype-context">
              Kiểm tra họ tên và email trong CV trước khi ứng tuyển.
            </p>
          </aside>
          <form
            className="application-fields"
            onSubmit={(event) => {
              event.preventDefault();
            }}
          >
            <div className="form-section-heading">
              <h2>Thông tin liên hệ</h2>
              <p id="application-unavailable">
                Chưa mở tiếp nhận hồ sơ trong phiên bản hiện tại.
              </p>
            </div>
            <label htmlFor="applicant-name">Họ và tên (bắt buộc)</label>
            <input
              id="applicant-name"
              disabled
              aria-describedby="application-unavailable"
            />
            <label htmlFor="applicant-email">Email liên hệ (bắt buộc)</label>
            <input
              id="applicant-email"
              type="email"
              disabled
              aria-describedby="application-unavailable"
            />
            <label id="applicant-cv-label" htmlFor="applicant-cv">
              CV dạng PDF có văn bản (bắt buộc)
            </label>
            <div className="public-file-control" data-disabled="true">
              <span className="public-file-action" aria-hidden="true">
                Chọn tệp PDF
              </span>
              <span id="applicant-cv-status" className="public-file-status">
                Chưa chọn tệp
              </span>
              <input
                id="applicant-cv"
                type="file"
                accept="application/pdf,.pdf"
                aria-labelledby="applicant-cv-label"
                aria-describedby="applicant-cv-status application-submit-help"
                disabled
              />
            </div>
            <p id="application-submit-help" className="form-footnote">
              Các trường thông tin, chọn tệp và gửi hồ sơ đều đang bị khóa.
            </p>
            <Button disabled aria-describedby="application-submit-help">
              Gửi hồ sơ
            </Button>
          </form>
        </div>
      </>
    );
  if (route === "receipt")
    return (
      <>
        <header className="process-heading">
          <p>Biên nhận</p>
          <h1 tabIndex={-1}>Biên nhận hồ sơ</h1>
        </header>
        <section className="receipt-redesign">
          <div className="receipt-heading">
            <IconFileText size={26} aria-hidden="true" />
            <div>
              <h2>Chưa có biên nhận</h2>
              <p id="receipt-unavailable">
                Chức năng tiếp nhận hồ sơ chưa khả dụng trong phiên bản hiện
                tại, nên chưa có biên nhận để tải.
              </p>
            </div>
          </div>
          <div className="receipt-actions">
            <Button disabled aria-describedby="receipt-unavailable">
              Tải biên nhận
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                navigate("jobs");
              }}
            >
              Về danh sách việc làm
            </Button>
          </div>
        </section>
      </>
    );
  return (
    <>
      <header className="process-heading">
        <p>Thông tin tra cứu</p>
        <h1 tabIndex={-1}>Tra cứu hồ sơ</h1>
      </header>
      <div className="tracking-layout">
        <section className="tracking-explainer">
          <IconKey size={28} aria-hidden="true" />
          <h2>
            Mã hồ sơ và
            <br />
            khóa tra cứu
          </h2>
          <p>
            Mã hồ sơ và khóa tra cứu nằm trên biên nhận xác nhận tiếp nhận hồ
            sơ.
          </p>
        </section>
        <form
          className="tracking-fields"
          onSubmit={(event) => {
            event.preventDefault();
          }}
        >
          <label htmlFor="tracking-code">Mã hồ sơ</label>
          <input
            id="tracking-code"
            disabled
            aria-describedby="tracking-unavailable"
          />
          <label htmlFor="tracking-key">Khóa tra cứu</label>
          <input
            id="tracking-key"
            type="password"
            disabled
            aria-describedby="tracking-unavailable"
          />
          <p id="tracking-unavailable" className="form-footnote">
            Chức năng tra cứu chưa khả dụng trong phiên bản hiện tại; hai trường
            và nút tra cứu đang bị khóa.
          </p>
          <Button disabled aria-describedby="tracking-unavailable">
            Tra cứu hồ sơ
          </Button>
        </form>
      </div>
    </>
  );
}
