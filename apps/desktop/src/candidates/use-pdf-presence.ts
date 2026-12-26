import { useCallback, useState } from "react";
import type { Candidate } from "./client";

export type PdfPresence = "loading" | "failed" | "empty" | "present";
export type EditPdfCheck = "ready" | "loading" | "failed";

/** Whether an open edit dialog must wait for or retry the CV presence check before saving. */
export function editPdfCheckState(
  editing: boolean,
  pdfPresence: PdfPresence,
  detailLoaded: boolean,
  loading: boolean,
  hasFailure: boolean,
): EditPdfCheck {
  if (!editing || pdfPresence === "empty") return "ready";
  if (pdfPresence === "failed" || (!detailLoaded && !loading && hasFailure))
    return "failed";
  return "loading";
}

/** Whether the shown record holds a PDF; what an earlier record or revision told does not count. */
export function usePdfPresence(detail: Candidate | null) {
  const [state, setState] = useState<{
    key: string;
    presence: PdfPresence;
  } | null>(null);
  const key = detail
    ? `${detail.id}:${String(detail.revision)}:${detail.privacy_epoch}`
    : null;
  const active =
    detail !== null &&
    detail.consent_status === "active" &&
    !detail.archived_at;
  const onPdfPresence = useCallback(
    (presence: PdfPresence) => {
      if (key === null) return;
      setState((previous) =>
        previous?.key === key && previous.presence === presence
          ? previous
          : { key, presence },
      );
    },
    [key],
  );
  const pdfPresence: PdfPresence =
    key === null || !active
      ? "loading"
      : state?.key === key
        ? state.presence
        : "loading";
  return { pdfPresence, onPdfPresence };
}
