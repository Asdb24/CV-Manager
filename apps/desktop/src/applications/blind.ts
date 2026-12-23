// Blind scoring: while it is on, the screens where staff score show an alias instead of the
// candidate's name, and the review screen shows the CV as the AI reads it instead of the PDF.
// A preference of this computer, kept across restarts. Type imports only, so Node can run
// this file in tests.
import type { components } from "../../../../packages/api-client/src/generated/staff";
import type { MemorySessionState } from "@cv/api-client/session";

export type BlindPagesReport = components["schemas"]["BlindPagesReport"];

const KEY = "cv-manager.blind-scoring";

/** What blind scoring hides and what it cannot, shown while it is on. */
export const BLIND_NOTE =
  "Đang chấm ẩn danh: tên ứng viên được thay bằng bí danh, CV hiện đúng bản chữ AI đọc (tên, liên hệ và các dòng thông tin cá nhân có nhãn như tuổi, giới tính đã được ẩn). Những chi tiết không có nhãn như trường học, nơi làm việc vẫn có thể cho biết ứng viên là ai.";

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
function unmarked(text: string): string {
  return text.replace(/\p{L}/gu, (letter) => {
    const base = letter
      .toLowerCase()
      .replace("đ", "d")
      .normalize("NFD")
      .charAt(0);
    return base.length === letter.length ? base : letter;
  });
}

/**
 * The text with every occurrence of the candidate's name (any case, any spacing between its
 * words, whole words only; a name of several words also without its marks) replaced by the
 * marker, as the server does (person_names.name_spans). Quotes and facts are the CV's own words:
 * while blind scoring is on, they must not bring back the name the alias stands for.
 */
export function withoutName(
  text: string,
  name: string | null | undefined,
): string {
  const forms = nameForms(name);
  if (forms.length === 0) return text;
  let out = text.normalize("NFC");
  for (const form of forms) {
    const words = form.split(/\s+/u);
    const fold = words.length > 1 ? unmarked : (part: string) => part;
    const escaped = words.map((word) =>
      fold(word).replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"),
    );
    const found = fold(out).matchAll(
      new RegExp(
        `(?<![\\p{L}\\p{N}\\p{M}])${escaped.join("\\s+")}(?![\\p{L}\\p{N}\\p{M}])`,
        "giu",
      ),
    );
    let shown = "";
    let position = 0;
    for (const match of found) {
      shown += out.slice(position, match.index) + HIDDEN;
      position = match.index + match[0].length;
    }
    out = shown + out.slice(position);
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

/** The application's current CV as the AI reads it. */
export async function getBlindPages(
  session: MemorySessionState,
  applicationId: string,
  signal?: AbortSignal,
): Promise<BlindPagesReport> {
  const result = await session
    .client()
    .GET("/staff/v1/applications/{application_id}/blind-pages", {
      params: { path: { application_id: applicationId } },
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
