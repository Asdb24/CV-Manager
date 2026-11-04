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
              <span>phù hợp với bạn.</span>
            </h1>
            <p>
              Đọc yêu cầu của từng vị trí trước khi gửi CV. Danh sách sẽ xuất
              hiện sau khi được công bố.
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
              có nội dung văn bản.
            </h2>
            <p>
              Chọn tệp PDF và kiểm tra thông tin liên hệ trước khi gửi hồ sơ.
            </p>
            <div className="guide-receipt">
              <IconKey size={20} aria-hidden="true" />
              <p>Website hiện chưa tiếp nhận CV hoặc cấp biên nhận.</p>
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
            <span>Chưa có dữ liệu công bố</span>
          </div>
          <div className="catalog-empty">
            <h3>Danh sách việc làm chưa khả dụng</h3>
            <p>
              Các vị trí được công bố sẽ xuất hiện tại đây khi dịch vụ sẵn sàng.
            </p>
            <Button disabled={loading} onClick={check}>
              Kiểm tra kết nối
            </Button>
            <p role={error ? "alert" : "status"}>{message}</p>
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
          <h1 tabIndex={-1}>Gửi hồ sơ ứng tuyển.</h1>
        </header>
        <div className="application-layout">
          <aside className="application-context">
            <IconFileText size={26} aria-hidden="true" />
            <h2>Chưa mở tiếp nhận hồ sơ</h2>
            <p>
              Chưa có vị trí hoặc đợt tiếp nhận hồ sơ được công bố để nhận CV.
            </p>
            <p className="prototype-context">
              Không nhập thông tin liên hệ hoặc chọn CV trong khi dịch vụ chưa
              sẵn sàng.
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
              <p>Biểu mẫu hiện chưa tiếp nhận thông tin.</p>
            </div>
            <label htmlFor="applicant-name">Họ và tên (bắt buộc)</label>
            <input id="applicant-name" disabled />
            <label htmlFor="applicant-email">Email liên hệ (bắt buộc)</label>
            <input id="applicant-email" type="email" disabled />
            <label htmlFor="applicant-cv">
              CV dạng PDF có văn bản (bắt buộc)
            </label>
            <input
              id="applicant-cv"
              type="file"
              accept="application/pdf,.pdf"
              disabled
            />
            <Button disabled>Gửi hồ sơ</Button>
          </form>
        </div>
      </>
    );
  if (route === "receipt")
    return (
      <>
        <header className="process-heading">
          <p>Biên nhận</p>
          <h1 tabIndex={-1}>Lưu thông tin tra cứu.</h1>
        </header>
        <section className="receipt-redesign">
          <div className="receipt-heading">
            <IconFileText size={26} aria-hidden="true" />
            <div>
              <h2>Chưa có biên nhận</h2>
              <p>
                Chỉ có biên nhận sau khi máy chủ xác nhận đã tiếp nhận hồ sơ.
              </p>
            </div>
          </div>
          <div className="receipt-actions">
            <Button disabled>Tải biên nhận</Button>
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
        <p>Hồ sơ đã nộp</p>
        <h1 tabIndex={-1}>Tra cứu hồ sơ.</h1>
      </header>
      <div className="tracking-layout">
        <section className="tracking-explainer">
          <IconKey size={28} aria-hidden="true" />
          <h2>
            Mã hồ sơ và khóa
            <br />
            trên biên nhận của bạn.
          </h2>
          <p>
            Dịch vụ tra cứu chưa khả dụng. Không nhập mã hoặc khóa khi chưa có
            dịch vụ được xác nhận.
          </p>
        </section>
        <form
          className="tracking-fields"
          onSubmit={(event) => {
            event.preventDefault();
          }}
        >
          <label htmlFor="tracking-code">Mã hồ sơ</label>
          <input id="tracking-code" disabled />
          <label htmlFor="tracking-key">Khóa tra cứu</label>
          <input id="tracking-key" type="password" disabled />
          <Button disabled>Tra cứu hồ sơ</Button>
        </form>
      </div>
    </>
  );
}
