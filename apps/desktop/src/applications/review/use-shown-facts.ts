import { useEffect, useState } from "react";
import type { MemorySessionState } from "@cv/api-client/session";
import {
  pdfFacts,
  PdfRequestError,
  type PdfTarget,
} from "../../documents/client";

/**
 * How many facts the "Dữ kiện" tab lists for the CV the screen shows: the version the
 * AI proposal read, the newest one, or one a citation opened. 0 while that CV has not
 * been read; null while unknown (not read yet, or the request failed), which shows no
 * number rather than a wrong one. Read again whenever `version` changes.
 */
export function useShownFacts(
  session: MemorySessionState,
  target: PdfTarget | null,
  documentId: string | null,
  version: number,
): number | null {
  const [count, setCount] = useState<{ key: string; value: number } | null>(
    null,
  );
  const candidateId = target?.candidate_id ?? null;
  const revision = target?.revision ?? null;
  const key = `${candidateId ?? ""}:${String(revision)}:${documentId ?? ""}`;
  useEffect(() => {
    if (candidateId === null || revision === null || documentId === null)
      return;
    const controller = new AbortController();
    pdfFacts(
      session,
      { candidate_id: candidateId, revision },
      documentId,
      controller.signal,
    ).then(
      (list) => {
        if (controller.signal.aborted) return;
        setCount({ key, value: list.facts.length });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        setCount(
          error instanceof PdfRequestError &&
            error.code === "FACT_EXTRACTION_REQUIRED"
            ? { key, value: 0 }
            : null,
        );
      },
    );
    return () => {
      controller.abort();
    };
  }, [session, candidateId, revision, documentId, key, version]);
  // A count read for another CV is never shown for this one.
  return count?.key === key ? count.value : null;
}
