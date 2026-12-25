// Blind scoring: while it is on, the screens where staff score show an alias instead of the
// candidate's name, and the review screen shows the CV as the AI reads it instead of the PDF.
// A preference of this computer, kept across restarts. Type imports only, so Node can run
// this file in tests.
import type { components } from "../../../../packages/api-client/src/generated/staff";
import type { MemorySessionState } from "@cv/api-client/session";

export type BlindPagesReport = components["schemas"]["BlindPagesReport"];

const KEY = "cv-manager.blind-scoring";

/** The two labels of the button that turns blind scoring on and off. */
export const HIDE_NAMES_LABEL = "Ẩn tên khi chấm";
export const SHOW_NAMES_LABEL = "Hiện lại tên ứng viên";

/** Short notice shown while blind scoring is on. */
export const BLIND_NOTE =
  "Đang ẩn tên để chấm công bằng. Không có dữ liệu nào bị xóa. Trường học, nơi làm việc vẫn có thể cho biết ứng viên là ai.";

/** Full explanation of what blind scoring hides and what it cannot. */
export const BLIND_NOTE_DETAIL =
  "Đang ẩn tên khi chấm: tên ứng viên được thay bằng bí danh, CV hiện đúng bản chữ AI đọc (tên, liên hệ và các dòng thông tin cá nhân có nhãn như tuổi, giới tính đã được ẩn). Những chi tiết không có nhãn như trường học, nơi làm việc vẫn có thể cho biết ứng viên là ai.";

export const BLIND_FAILED =
  "Chưa đọc được bản chữ của CV. Kiểm tra kết nối rồi bấm Thử lại.";

function stored(): boolean {
  try {
    return globalThis.localStorage.getItem(KEY) === "on";
  } catch {
    return false;
  }
}

let blind: boolean | null = null;
const listeners = new Set<() => void>();

export function blindScoring(): boolean {
  blind ??= stored();
  return blind;
}

export function setBlindScoring(on: boolean): void {
  blind = on;
  try {
    if (on) globalThis.localStorage.setItem(KEY, "on");
    else globalThis.localStorage.removeItem(KEY);
  } catch {
    // Storage blocked or full: the choice lasts until the app closes.
  }
  for (const listener of listeners) listener();
}

export function subscribeBlindScoring(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** A stable alias for one application, such as "Ứng viên #3F2A" (FNV-1a of its id). */
export function blindAlias(applicationId: string): string {
  let hash = 0x811c9dc5;
  for (const char of applicationId.toLowerCase()) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 0x01000193);
  }
  const code = (hash >>> 0).toString(16).toUpperCase().padStart(8, "0");
  return `Ứng viên #${code.slice(0, 4)}`;
}

/** The name a scoring screen shows for an application's candidate. */
export function candidateName(
  row: { application_id: string; candidate_name?: string | null | undefined },
  blindOn: boolean,
  fallback: string,
): string {
  if (blindOn) return blindAlias(row.application_id);
  return row.candidate_name ?? fallback;
}

/** The marker the blind text and redacted quotes use for a hidden part. */
export const HIDDEN = "[đã ẩn]";

/** Composed text in lower case without its marks ("Đỗ" -> "do"), each letter in its place. */
export function unmarked(text: string): string {
  return text.replace(/\p{L}/gu, (letter) => {
    const base = letter
      .toLowerCase()
      .replace("đ", "d")
      .normalize("NFD")
      .charAt(0);
    return base.length === letter.length ? base : letter;
  });
}

/** Whether a text is written without marks at all. */
function isPlain(text: string): boolean {
  return unmarked(text) === text.toLowerCase();
}

/**
 * Whether a word of the text carries the marks of the name's, wherever the tone stands
 * ("Thuý", "Thúy"), or none at all: "Trưởng phòng" is not the name "Trương Phong".
 */
function sameMarks(found: string, word: string): boolean {
  const letters = (text: string) =>
    Array.from(text.toLowerCase().normalize("NFD")).sort().join("");
  return isPlain(found) || letters(found) === letters(word);
}

/**
 * The text with every occurrence of the candidate's name (any case, any spacing between its
 * words, whole words only) replaced by the marker, as the server does
 * (person_names.name_spans). A name of several words is also hidden where it is written
 * without its marks, and one recorded without marks where it is written with them. Quotes and
 * facts are the CV's own words: while blind scoring is on, they must not bring back the name
 * the alias stands for.
 */
export function withoutName(
  text: string,
  name: string | null | undefined,
): string {
  let out = text.normalize("NFC");
  for (const form of nameForms(name)) {
    const words = form.split(" ");
    const fold = words.length > 1 ? unmarked : (part: string) => part;
    const written = words.map((word) =>
      fold(word).replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"),
    );
    const pattern = new RegExp(
      `(?<![\\p{L}\\p{N}\\p{M}])${written.join("\\s+")}(?![\\p{L}\\p{N}\\p{M}])`,
      "giu",
    );
    let shown = "";
    let last = 0;
    for (const match of fold(out).matchAll(pattern)) {
      const end = match.index + match[0].length;
      const found = out.slice(match.index, end).split(/\s+/u);
      if (
        isPlain(form) ||
        found.every((part, at) => sameMarks(part, words[at] ?? ""))
      ) {
        shown += out.slice(last, match.index) + HIDDEN;
        last = end;
      }
    }
    out = shown + out.slice(last);
  }
  return out;
}

/** The name as recorded and, if it ends with a note in brackets ("(giả định)"), without it:
 * a CV names the person without the note. The longer form first. */
function nameForms(name: string | null | undefined): string[] {
  const full = (name ?? "")
    .normalize("NFC")
    .trim()
    .split(/\s+/u)
    .filter(Boolean)
    .join(" ");
  const bare = full.replace(/\s*\([^()]*\)$/u, "").trim();
  return [full, bare].filter(
    (form, index, all) => form !== "" && all.indexOf(form) === index,
  );
}

export type BlindPiece = {
  text: string;
  kind: "text" | "hidden" | "quote";
};

/**
 * A page cut into plain text, hidden parts (the marker) and the cited quote, if the page
 * holds it as whole words. A quote is matched with its spaces folded, as a citation may
 * wrap lines.
 */
export function blindPieces(
  text: string,
  marker: string,
  quote: string | null,
): BlindPiece[] {
  const quoted = quote ? findQuote(text, quote) : null;
  const pieces: BlindPiece[] = [];
  const plain = (from: number, to: number) => {
    let cursor = from;
    while (cursor < to) {
      const at = marker ? text.indexOf(marker, cursor) : -1;
      if (at === -1 || at + marker.length > to) {
        pieces.push({ text: text.slice(cursor, to), kind: "text" });
        return;
      }
      if (at > cursor)
        pieces.push({ text: text.slice(cursor, at), kind: "text" });
      pieces.push({ text: marker, kind: "hidden" });
      cursor = at + marker.length;
    }
  };
  if (!quoted) plain(0, text.length);
  else {
    plain(0, quoted.start);
    pieces.push({ text: text.slice(quoted.start, quoted.end), kind: "quote" });
    plain(quoted.end, text.length);
  }
  return pieces.filter((piece) => piece.text !== "");
}

function findQuote(
  text: string,
  quote: string,
): { start: number; end: number } | null {
  const words = quote.normalize("NFC").trim().split(/\s+/u).filter(Boolean);
  if (words.length === 0) return null;
  const escaped = words.map((word) =>
    word.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"),
  );
  // Whole words only, as the server places a quote: "Java" is not inside "JavaScript".
  const pattern = new RegExp(
    `(?<![\\p{L}\\p{N}\\p{M}])${escaped.join("\\s+")}(?![\\p{L}\\p{N}\\p{M}])`,
    "u",
  );
  let folded = "";
  const starts: number[] = [];
  const ends: number[] = [];
  for (const cluster of text.matchAll(/(?:\P{M}\p{M}*|\p{M}+)/gu)) {
    const piece = cluster[0].normalize("NFC");
    const from = cluster.index;
    const to = from + cluster[0].length;
    for (let i = 0; i < piece.length; i += 1) {
      starts.push(from);
      ends.push(to);
    }
    folded += piece;
  }
  const match = pattern.exec(folded);
  if (!match) return null;
  const start = starts[match.index];
  const end = ends[match.index + match[0].length - 1];
  return start !== undefined && end !== undefined ? { start, end } : null;
}

export class BlindRequestError extends Error {
  // A plain field, not a parameter property: Node strips types but does not compile them.
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.name = "BlindRequestError";
  }
}

/** One of the application's CVs as the AI reads it (the current one when `documentId` is null). */
export async function getBlindPages(
  session: MemorySessionState,
  applicationId: string,
  documentId: string | null,
  signal?: AbortSignal,
): Promise<BlindPagesReport> {
  const result = await session
    .client()
    .GET("/staff/v1/applications/{application_id}/blind-pages", {
      params: {
        path: { application_id: applicationId },
        ...(documentId === null ? {} : { query: { document_id: documentId } }),
      },
      signal: signal ?? null,
    });
  if (result.data !== undefined && result.response.ok) return result.data;
  const error: unknown = result.error;
  if (
    typeof error === "object" &&
    error &&
    "code" in error &&
    typeof error.code === "string" &&
    "message" in error &&
    typeof error.message === "string"
  )
    throw new BlindRequestError(error.code, error.message);
  throw new BlindRequestError("BLIND_REQUEST_FAILED", BLIND_FAILED);
}
