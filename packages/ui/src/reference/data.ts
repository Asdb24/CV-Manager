export type CandidateStatus = "draft" | "pending" | "approved" | "reviewing";
export type Candidate = {
  id: string;
  name: string;
  initials: string;
  role: string;
  source: string;
  received: string;
  owner: string;
  status: CandidateStatus;
  version: number;
  levels: [number | null, number | null];
};
export const initialCandidates: [Candidate, Candidate, ...Candidate[]] = [
  {
    id: "HS-0042",
    name: "Nguyễn Minh An",
    initials: "MA",
    role: "Frontend Developer",
    source: "Website",
    received: "09:24",
    owner: "Linh Nguyễn",
    status: "draft",
    version: 2,
    levels: [5, 3],
  },
  {
    id: "HS-0041",
    name: "Trần Thu Hà",
    initials: "TH",
    role: "Frontend Developer",
    source: "Website",
    received: "09:10",
    owner: "Linh Nguyễn",
    status: "pending",
    version: 1,
    levels: [4, 4],
  },
  {
    id: "HS-0040",
    name: "Lê Quốc Bảo",
    initials: "QB",
    role: "Backend Developer",
    source: "Website",
    received: "08:56",
    owner: "Hoàng Vũ",
    status: "approved",
    version: 3,
    levels: [4, 5],
  },
  {
    id: "HS-0039",
    name: "Phạm Gia Hân",
    initials: "GH",
    role: "QA Engineer",
    source: "Hồ sơ tự do",
    received: "08:42",
    owner: "Chưa phân công",
    status: "draft",
    version: 1,
    levels: [null, 4],
  },
  {
    id: "HS-0038",
    name: "Đặng Tuấn Kiệt",
    initials: "TK",
    role: "Frontend Developer",
    source: "Website",
    received: "08:35",
    owner: "Linh Nguyễn",
    status: "approved",
    version: 2,
    levels: [4, 3],
  },
  {
    id: "HS-0037",
    name: "Võ Ngọc Mai",
    initials: "NM",
    role: "Product Designer",
    source: "Website",
    received: "08:20",
    owner: "Hoàng Vũ",
    status: "draft",
    version: 1,
    levels: [3, null],
  },
];
export const statusLabels: Record<CandidateStatus, string> = {
  draft: "Đang xử lý",
  pending: "Chờ quản trị duyệt",
  approved: "Đã duyệt · Đã khóa",
  reviewing: "Đang rà soát",
};
export const total = (levels: Candidate["levels"]) => {
  const [react, typescript] = levels;
  return react === null || typescript === null
    ? null
    : (react * 60 + typescript * 40) / 100;
};
export const formatScore = (value: number | null) =>
  value === null
    ? "Chưa xác định"
    : value.toLocaleString("vi-VN", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
export type Job = {
  id: string;
  title: string;
  team: string;
  location: string;
  mode: string;
  type: string;
  tools: string;
  intro: string;
  tasks: string[];
  needs: string[];
};
export const jobs: [Job, Job, Job] = [
  {
    id: "frontend",
    title: "Frontend Developer",
    team: "Kỹ thuật",
    location: "TP. Hồ Chí Minh",
    mode: "Hybrid",
    type: "Toàn thời gian",
    tools: "React · TypeScript",
    intro:
      "Phát triển giao diện React và TypeScript, từ component dùng chung đến biểu mẫu.",
    tasks: [
      "Phát triển giao diện web bằng React và TypeScript.",
      "Đối chiếu giao diện với thiết kế và dữ liệu trả về từ API.",
      "Kiểm tra biểu mẫu bằng bàn phím và ở kích thước màn hình nhỏ.",
    ],
    needs: [
      "Có kinh nghiệm xây dựng giao diện React.",
      "Hiểu TypeScript, HTML ngữ nghĩa và CSS responsive.",
      "Giải thích được quyết định kỹ thuật và cách kiểm thử.",
    ],
  },
  {
    id: "backend",
    title: "Backend Developer",
    team: "Kỹ thuật",
    location: "Hà Nội",
    mode: "Tại văn phòng",
    type: "Toàn thời gian",
    tools: "Python · PostgreSQL",
    intro: "Viết API Python, xử lý giao dịch PostgreSQL và kiểm thử tích hợp.",
    tasks: [
      "Viết API Python để đọc và cập nhật dữ liệu PostgreSQL.",
      "Thiết kế giao dịch và kiểm thử tích hợp.",
      "Xử lý lỗi API và kiểm tra kết quả ghi dữ liệu.",
    ],
    needs: [
      "Có kinh nghiệm Python và cơ sở dữ liệu quan hệ.",
      "Hiểu về xác thực và kiểm soát quyền.",
      "Viết kiểm thử tích hợp và mô tả đầu vào, đầu ra của API.",
    ],
  },
  {
    id: "qa",
    title: "QA Engineer",
    team: "Chất lượng",
    location: "TP. Hồ Chí Minh",
    mode: "Hybrid",
    type: "Toàn thời gian",
    tools: "API · Playwright",
    intro:
      "Kiểm thử API và luồng thao tác trên web; ghi lỗi kèm bước tái hiện.",
    tasks: [
      "Viết ca kiểm thử cho luồng thành công và dữ liệu đầu vào không hợp lệ.",
      "Kiểm tra phản hồi API và chạy kiểm thử giao diện bằng Playwright.",
      "Ghi nhận lỗi với bằng chứng có thể tái hiện.",
    ],
    needs: [
      "Có nền tảng kiểm thử phần mềm.",
      "Biết đọc API và kiểm tra dữ liệu.",
      "Mô tả bước tái hiện, kết quả mong đợi và kết quả thực tế khi báo lỗi.",
    ],
  },
];
export type Receipt = { id: string; key: string; name: string; role: string };
export const demoReceipt: Receipt = {
  id: "BN-MAU-0028",
  key: "khoa-mau-28",
  name: "Nguyễn Minh An",
  role: "Frontend Developer",
};
