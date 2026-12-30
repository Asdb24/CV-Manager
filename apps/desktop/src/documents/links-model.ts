// Labels, copy and link opening for the CV links section. Pure module so Node tests run it.
import type { components } from "../../../../packages/api-client/src/generated/staff";
import { shellAvailable, shellCaller } from "../settings/shell-bridge";

export type CvLinksReport = components["schemas"]["CvLinksReport"];
export type CvLinkItem = components["schemas"]["CvLinkItem"];
export type CvLinkKind = CvLinkItem["kind"];

export const LINKS_TITLE = "Đường dẫn trong CV";
export const LINKS_SUBTITLE =
  "Lấy từ nội dung CV, chưa kiểm chứng. Xem kỹ địa chỉ trước khi mở.";
export const LINKS_LOADING = "Đang tìm đường dẫn…";
export const LINKS_FAILED =
  "Chưa tìm được đường dẫn. Kiểm tra kết nối rồi bấm Thử lại.";
export const LINKS_EMPTY = "Không tìm thấy đường dẫn trong nội dung CV.";
export const LINKS_OPEN_FAILED =
  "Chưa mở được trình duyệt. Bạn có thể chép địa chỉ và mở bằng tay.";
export const LINKS_BLIND_NOTE =
  "Đường dẫn trong CV được ẩn khi chấm ẩn danh vì có thể lộ tên.";

export const LINK_KIND_LABELS: Record<CvLinkKind, string> = {
  github: "GitHub",
  linkedin: "LinkedIn",
  web: "Trang khác",
};

export function linksOmittedText(count: number): string | null {
  return count > 0 ? `Còn ${String(count)} đường dẫn khác không hiện.` : null;
}

export function linksUnreadPagesText(count: number): string | null {
  return count > 0
    ? `Có ${String(count)} trang phần mềm không đọc được chữ, đường dẫn ở đó có thể bị thiếu.`
    : null;
}

export function openLinkLabel(url: string): string {
  return `Mở ${url} bằng trình duyệt`;
}

/** First appearance of each GitHub account (case-insensitive), null on other rows. */
export function firstGithubAccounts(
  links: readonly CvLinkItem[],
): (string | null)[] {
  const seen = new Set<string>();
  return links.map((item) => {
    const key = item.kind === "github" ? item.account?.toLowerCase() : null;
    if (!key || seen.has(key)) return null;
    seen.add(key);
    return item.account;
  });
}

/** Distinct GitHub accounts linked from a CV, preserving first-seen order and casing. */
export const githubAccountsOf = (report: CvLinksReport): string[] =>
  firstGithubAccounts(report.links).filter((a): a is string => a !== null);

const callLink = shellCaller({
  unavailable: "LINK_UNAVAILABLE",
  failed: "LINK_FAILED",
});

function isWebUrl(url: string): boolean {
  return url.startsWith("https://") || url.startsWith("http://");
}

/** Opens a link via the desktop shell when present, or in a new browser tab otherwise. */
export async function openLink(url: string): Promise<void> {
  if (!isWebUrl(url)) throw new Error("LINK_REFUSED");
  if (shellAvailable()) {
    await callLink<null>("open_link", { url });
    return;
  }
  if (typeof window === "undefined") throw new Error("LINK_UNAVAILABLE");
  window.open(url, "_blank", "noopener,noreferrer");
}
