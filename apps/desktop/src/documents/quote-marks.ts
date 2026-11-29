/** Where a cited quote sits on a page, as fractions of the page width and height. */
export type QuoteMark = {
  left: number;
  top: number;
  width: number;
  height: number;
};

type TextPiece = {
  str: string;
  transform: readonly number[];
  width: number;
};
type Viewport = { transform: readonly number[]; width: number; height: number };

function multiply(a: readonly number[], b: readonly number[]): number[] {
  const [a0 = 0, a1 = 0, a2 = 0, a3 = 0, a4 = 0, a5 = 0] = a;
  const [b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0] = b;
  return [
    a0 * b0 + a2 * b1,
    a1 * b0 + a3 * b1,
    a0 * b2 + a2 * b3,
    a1 * b2 + a3 * b3,
    a0 * b4 + a2 * b5 + a4,
    a1 * b4 + a3 * b5 + a5,
  ];
}

/**
 * Finds `quote` in the page text and returns one box per text run it covers. Whitespace and
 * case are ignored, because the text layer splits words and lines differently from the
 * extractor. Null when the page has no text layer or the quote is not on it.
 */
export function quoteMarks(
  pieces: readonly TextPiece[],
  viewport: Viewport,
  quote: string,
): QuoteMark[] | null {
  const fold = (text: string) =>
    text.normalize("NFC").replace(/\s+/gu, "").toLocaleLowerCase("vi");
  const needle = fold(quote);
  if (needle.length < 2) return null;
  let flat = "";
  const owners: { piece: number; at: number }[] = [];
  pieces.forEach((piece, index) => {
    const text = piece.str.normalize("NFC");
    for (let at = 0; at < text.length; at += 1) {
      const folded = fold(text.charAt(at));
      for (const unit of folded) {
        flat += unit;
        owners.push({ piece: index, at });
      }
    }
  });
  const start = flat.indexOf(needle);
  if (start < 0) return null;
  const spans = new Map<number, { from: number; to: number }>();
  for (const owner of owners.slice(start, start + needle.length)) {
    const span = spans.get(owner.piece);
    if (span) span.to = Math.max(span.to, owner.at + 1);
    else spans.set(owner.piece, { from: owner.at, to: owner.at + 1 });
  }
  const marks: QuoteMark[] = [];
  for (const [index, span] of spans) {
    const piece = pieces[index];
    if (!piece) continue;
    const length = piece.str.normalize("NFC").length || 1;
    const matrix = multiply(viewport.transform, piece.transform);
    const size = Math.hypot(matrix[2] ?? 0, matrix[3] ?? 0);
    const scale = Math.hypot(
      viewport.transform[0] ?? 1,
      viewport.transform[1] ?? 0,
    );
    const runWidth = piece.width * scale;
    const left = (matrix[4] ?? 0) + (runWidth * span.from) / length;
    const width = (runWidth * (span.to - span.from)) / length;
    const top = (matrix[5] ?? 0) - size * 1.05;
    if (!(width > 0) || !(size > 0)) continue;
    marks.push({
      left: left / viewport.width,
      top: top / viewport.height,
      width: width / viewport.width,
      height: (size * 1.3) / viewport.height,
    });
  }
  return marks.length > 0 ? marks : null;
}
