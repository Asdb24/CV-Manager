import type { PreviewRecord } from "./controls";

// Synthetic design data only. No record IDs, contact data, scores or authority from an API.
export const companyExamples: readonly PreviewRecord[] = [
  {
    key: "synthetic-company-a",
    name: "Công ty mẫu An Hòa",
    description: "Dịch vụ phần mềm",
    state: "Đang sử dụng",
  },
  {
    key: "synthetic-company-b",
    name: "Công ty mẫu Nghiên cứu và Phát triển Công nghệ Thông tin Phương Nam",
    description: "Ví dụ tên dài có dấu tiếng Việt",
    state: "Đang sử dụng",
  },
  {
    key: "synthetic-company-c",
    name: "Công ty mẫu Minh Đăng",
    description: "Hồ sơ tổng hợp để thử khôi phục",
    state: "Đã ngừng sử dụng",
  },
];
export const positionExamples: readonly PreviewRecord[] = [
  {
    key: "synthetic-position-a",
    name: "Kỹ sư phát triển ứng dụng Windows",
    description: "Đà Nẵng, làm việc tại văn phòng",
    state: "Bản nháp",
  },
  {
    key: "synthetic-position-b",
    name: "Chuyên viên kiểm thử phần mềm và bảo đảm chất lượng",
    description: "Làm việc kết hợp",
    state: "Bản nháp",
  },
];
export const candidateExamples: readonly PreviewRecord[] = [
  {
    key: "synthetic-candidate-a",
    name: "Nguyễn An Minh (mẫu)",
    description: "Nguồn và mục đích tuyển dụng mẫu",
    state: "Chưa chọn vị trí",
  },
  {
    key: "synthetic-candidate-b",
    name: "Trần Khánh Linh (mẫu)",
    description: "Chưa có hồ sơ PDF mẫu",
    state: "Chưa đánh giá",
  },
];
export const publicJobExamples = [
  {
    key: "synthetic-public-a",
    title: "Kỹ sư phát triển ứng dụng Windows",
    company: "Công ty mẫu An Hòa",
    location: "Đà Nẵng",
    arrangement: "Tại văn phòng",
    type: "Toàn thời gian",
    description:
      "Ví dụ JD: phát triển ứng dụng, kiểm thử và làm việc cùng nhóm sản phẩm.",
  },
  {
    key: "synthetic-public-b",
    title: "Chuyên viên kiểm thử phần mềm",
    company: "Công ty mẫu Phương Nam",
    location: "Thành phố Hồ Chí Minh",
    arrangement: "Kết hợp",
    type: "Toàn thời gian",
    description:
      "Ví dụ JD: xây dựng ca kiểm thử và ghi nhận lỗi có thể tái hiện.",
  },
] as const;
