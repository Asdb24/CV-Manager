// Public GitHub profile lookup and local AI summary helpers.
// Type-only schema imports so Node can run this module directly in tests.
import type { components } from "../../../../packages/api-client/src/generated/staff";
import { formatDate, formatTimestamp } from "../format";

type Schemas = components["schemas"];
export type GithubProject = Schemas["GithubProject"];
export type GithubContribution = Schemas["GithubContribution"];
export type GithubProfile = Schemas["GithubProfile"];
export type GithubReport = Schemas["GithubReport"];
export type GithubSummaryItem = Schemas["GithubSummaryItem"];
export type GithubCriterionMatch = Schemas["GithubCriterionMatch"];
export type GithubSummaryState = Schemas["GithubSummaryState"];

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
  contributionsTitle: "Đã đóng góp cho",
  contributionsEmpty:
    "Không thấy pull request nào đã gộp vào kho của người khác.",
  contributionsUnavailable:
    "GitHub chưa trả phần đóng góp. Bấm Lấy lại để thử lại.",
  summaryTitle: "AI tóm tắt, chưa kiểm chứng",
  summaryWaiting: "AI đang đọc các dự án…",
  summaryEmpty: "Các dự án không ghi đủ thông tin để tóm tắt.",
  summaryFailed: "Chưa tóm tắt được nội dung GitHub. Bấm Lấy lại để làm lại.",
  reviewDisclaimer:
    "Chỉ để tham khảo, không đổi điểm và không đổi mức AI đề xuất.",
  matchesTitle: "Trên GitHub",
  matchesBadge: "AI tìm giúp, chưa kiểm chứng",
  matchesEmpty: "Trên GitHub: không thấy dự án liên quan đến tiêu chí này.",
  matchesUnavailable:
    "AI chưa tìm được phần liên quan. Bấm Lấy lại để làm lại.",
  ownProject: "Dự án của ứng viên",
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
export const publicReposText = (n: number) => `${String(n)} kho công khai`;
export const contributionCountText = (n: number, partial: boolean) =>
  `${partial ? "ít nhất " : ""}${String(n)} pull request đã được gộp`;
export const githubAccountLabel = (account: string) => `GitHub: ${account}`;
export const moreProjectsLabel = (n: number, open: boolean) =>
  open ? `Thu gọn ${String(n)} dự án` : `Xem thêm ${String(n)} dự án`;
export const queueAheadText = (n: number) =>
  n > 0 ? `Còn ${String(n)} việc trước.` : null;
export const summaryWaitingText = (ahead: number) => {
  const queue = queueAheadText(ahead);
  return queue ? `${TEXT.summaryWaiting} ${queue}` : TEXT.summaryWaiting;
};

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

export const fetchedTimeText = (fetchedAt: string) =>
  `Lấy lúc ${splitStamp(fetchedAt)?.time ?? formatTimestamp(fetchedAt)}.`;

export type ResolvedGithubMatch = Readonly<{
  account: string;
  criterionKey: string;
  source: string;
  subtitle: string;
  quote: string;
  url: string;
}>;

/**
 * Resolves AI criterion matches against one report's own projects and contributions,
 * dropping unknown criterion keys, sources absent from the report and duplicates.
 */
export function resolveGithubMatches(
  profile: GithubProfile,
  matches: readonly GithubCriterionMatch[],
  criterionKeys: readonly string[],
): Map<string, ResolvedGithubMatch[]> {
  const byKey = new Map<string, ResolvedGithubMatch[]>(
    criterionKeys.map((k) => [k, []]),
  );
  const sources = new Map<string, { subtitle: string; url: string }>();
  for (const p of profile.projects)
    sources.set(p.name, {
      subtitle: [TEXT.ownProject, ...projectMeta(p)].join(" · "),
      url: p.url,
    });
  const contrib = profile.contributions;
  if (contrib)
    for (const c of contrib.repositories)
      if (!sources.has(c.repository))
        sources.set(c.repository, {
          subtitle: `${TEXT.contributionsTitle}, ${contributionCountText(c.merged_pull_requests, contrib.partial)}`,
          url: c.url,
        });
  for (const m of matches) {
    const bucket = byKey.get(m.criterion_key);
    const target = sources.get(m.source);
    if (!bucket || !target || bucket.some((x) => x.source === m.source))
      continue;
    bucket.push({
      account: profile.account,
      criterionKey: m.criterion_key,
      source: m.source,
      ...target,
      quote: m.quote,
    });
  }
  return byKey;
}
