import { useCallback, useState } from "react";
import type { Candidate } from "./client";

/** Whether the shown record holds a PDF; what an earlier record or revision told does not count. */
export function usePdfPresence(detail: Candidate | null) {
  const [owner, setOwner] = useState<string | null>(null);
  const key = detail ? `${detail.id}:${String(detail.revision)}` : null;
  const onHasPdf = useCallback(
    (has: boolean) => {
      setOwner((previous) => (has ? key : previous === key ? null : previous));
    },
    [key],
  );
  return { hasPdf: key !== null && owner === key, onHasPdf };
}
