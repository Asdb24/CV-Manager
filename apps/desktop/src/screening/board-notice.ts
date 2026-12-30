import { candidateName } from "../applications/blind";
import type { BoardRow } from "./client";
import { UNREADABLE_CV_ADVICE } from "./orchestrator";

export type NoticeSubject = Pick<BoardRow, "application_id" | "candidate_name">;

/** What the board last did, told without the name while scoring is blind. */
export type BoardNotice =
  | {
      kind:
        | "ai_started"
        | "ai_queued"
        | "read_started"
        | "read_done"
        | "read_done_keep_ai"
        | "read_unreadable";
      subject: NoticeSubject;
    }
  | { kind: "text"; text: string };

export function formatBoardNotice(
  notice: BoardNotice | null,
  blindOn: boolean,
): string {
  if (!notice) return "";
  if (notice.kind === "text") return notice.text;
  const name = candidateName(notice.subject, blindOn, "ứng viên");
  switch (notice.kind) {
    case "ai_started":
      return `Đang gửi yêu cầu AI cho hồ sơ của ${name}…`;
    case "ai_queued":
      return `Đã xếp hàng AI cho hồ sơ của ${name}.`;
    case "read_started":
      return `Đang đọc CV của ${name}…`;
    case "read_done":
      return `Đã đọc CV của ${name}. Có thể chạy AI cho hồ sơ này.`;
    case "read_done_keep_ai":
      return `Đã đọc lại CV của ${name}. Đề xuất của AI vẫn giữ nguyên.`;
    case "read_unreadable":
      return `Không đọc được chữ trong CV của ${name}. ${UNREADABLE_CV_ADVICE}`;
  }
}
