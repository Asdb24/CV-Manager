// Public GitHub profile lookup and local AI summary helpers.
// Type-only schema imports so Node can run this module directly in tests.
import type { components } from "../../../../packages/api-client/src/generated/staff";
import { formatDate, formatTimestamp } from "../format";

export type GithubProject = components["schemas"]["GithubProject"];
export type GithubProfile = components["schemas"]["GithubProfile"];
export type GithubReport = components["schemas"]["GithubReport"];
export type GithubSummaryItem = components["schemas"]["GithubSummaryItem"];
export type GithubSummaryState = components["schemas"]["GithubSummaryState"];

export const INITIAL_PROJECTS = 5;
export const MAX_SUMMARY_POLL_ERRORS = 5;
export const POLL_MS = { start: 2_000, step: 2_000, max: 10_000 } as const;

export const TEXT = {
  panel: "Thông tin GitHub",
  fetch: "Lấy thông tin GitHub",
  refetch: "Lấy lại",
  loading: "Đang lấy từ GitHub…",
  retry: "Thử lại",
  fetchFailed: "Chưa lấy được thông tin từ GitHub. Hãy thử lại.",
  fetchTimeout: "Quá thời gian chờ lấy thông tin từ GitHub.",
  openFailed:
    "Chưa mở được trình duyệt. Bạn có thể chép địa chỉ và mở bằng tay.",
  fork: "Sao chép từ kho khác",
  archived: "Đã đóng",
  open: "Mở",
  noProjects: "Không có dự án công khai nào.",
  summaryTitle: "AI tóm tắt, chưa kiểm chứng",
  summaryWaiting: "AI đang đọc các dự án…",
  summaryEmpty: "Các dự án không ghi đủ thông tin để tóm tắt.",
  summaryFailed: "Chưa tóm tắt được nội dung GitHub. Bấm Lấy lại để làm lại.",
} as const;

const STAMP = /^(\d{2}\/\d{2}\/\d{4}) (\d{2}:\d{2})$/u;

export const githubNoticeText = (account: string): string =>
  `Phần mềm sẽ gửi tên tài khoản ${account} và tên các kho công khai của tài khoản đó tới GitHub để lấy dữ liệu công khai. Nội dung CV không được gửi đi.`;
export const renamedAccountText = (
  requested: string,
  actual: string,
): string | null =>
  requested.toLowerCase() === actual.toLowerCase()
    ? null
    : `GitHub cho biết tài khoản này nay tên là ${actual}.`;
export const publicReposText = (count: number): string =>
  `${String(count)} kho công khai`;
export const moreProjectsLabel = (count: number, open: boolean): string =>
  open ? `Thu gọn ${String(count)} dự án` : `Xem thêm ${String(count)} dự án`;
export const queueAheadText = (ahead: number): string | null =>
  ahead > 0 ? `Còn ${String(ahead)} việc trước.` : null;

/** Polling delay in ms: starts at 2 s and stretches linearly to 10 s. */
export const nextSummaryPollMs = (attempt: number): number =>
  Math.min(
    POLL_MS.max,
    POLL_MS.start + Math.max(0, Math.floor(attempt)) * POLL_MS.step,
  );

function splitStamp(value: string) {
  const [, date, time] = STAMP.exec(formatTimestamp(value)) ?? [];
  return date && time ? { date, time, month: date.slice(3) } : null;
}
export const createdDateText = (createdAt: string): string =>
  `Tạo ngày ${splitStamp(createdAt)?.date ?? formatDate(createdAt)}`;
export const updatedMonthText = (pushedAt: string | null): string | null => {
  const month = pushedAt ? splitStamp(pushedAt)?.month : null;
  return month ? `Cập nhật ${month}` : null;
};
export const projectMeta = (p: GithubProject): string[] =>
  [
    p.language,
    updatedMonthText(p.pushed_at),
    p.fork ? TEXT.fork : null,
    p.archived ? TEXT.archived : null,
  ].filter((part): part is string => Boolean(part));

/** Fixed disclaimer stamped with local HH:mm dd/MM/yyyy via format.ts. */
export function fetchedNoticeText(fetchedAt: string): string {
  const p = splitStamp(fetchedAt);
  const at = p ? `${p.time} ${p.date}` : formatTimestamp(fetchedAt);
  return `Dữ liệu công khai lấy lúc ${at}. Chưa kiểm chứng là do ứng viên làm. Không tính vào điểm.`;
}
