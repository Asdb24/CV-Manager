import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type ReactPortal,
} from "react";
import { createPortal } from "react-dom";
import {
  AssessmentRepository,
  type AssessmentContext,
} from "@cv/api-client/assessment";
import type { MemorySessionState } from "@cv/api-client/session";
import "./print.css";

export type PrintSheetInput = {
  title: string;
  blind: boolean;
  content: ReactNode;
};

type PrintJob = PrintSheetInput & { id: number };

export type PrintSheetController = {
  print: (sheet: PrintSheetInput) => void;
  clear: () => void;
  portal: ReactPortal | null;
};

export type SavedAssessmentPrintStatus = "idle" | "loading" | "failed";

export type SavedAssessmentPrint = {
  status: SavedAssessmentPrintStatus;
  source: string | null;
  start: (
    build: (context: AssessmentContext) => PrintSheetInput,
    source?: string,
  ) => void;
  portal: ReactPortal | null;
};

/**
 * Owns one printable sheet mounted into document.body, sets document.title for the browser's
 * Save-as-PDF filename, calls window.print(), restores the title on afterprint/unmount/error,
 * and unmounts an unredacted sheet immediately if anonymity turns on.
 */
export function usePrintSheet(blindOn: boolean): PrintSheetController {
  const [job, setJob] = useState<PrintJob | null>(null);
  const nextId = useRef(0);

  const print = useCallback((sheet: PrintSheetInput) => {
    nextId.current += 1;
    setJob({ ...sheet, id: nextId.current });
  }, []);

  const clear = useCallback(() => {
    setJob(null);
  }, []);

  // If anonymity turns on while an unredacted sheet is still mounted, unmount it at once.
  useEffect(() => {
    if (blindOn && job && !job.blind) {
      setJob(null);
    }
  }, [blindOn, job]);

  // Print once the sheet is in the page; restore document.title on afterprint, unmount, or error.
  useEffect(() => {
    if (!job) return;
    const activeJobId = job.id;
    const previousTitle = document.title;
    document.title = job.title;
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      window.removeEventListener("afterprint", done);
      document.title = previousTitle;
    };
    const done = () => {
      cleanup();
      setJob((current) => (current?.id === activeJobId ? null : current));
    };
    window.addEventListener("afterprint", done, { once: true });
    try {
      window.print();
    } catch {
      cleanup();
      setJob((current) => (current?.id === activeJobId ? null : current));
    }
    return cleanup;
  }, [job]);

  const portal = job ? createPortal(job.content, document.body) : null;
  return { print, clear, portal };
}

/**
 * Shared loader + single print sheet for review-header print actions so two print dialogs
 * can never race or mount two .print-report articles into document.body at once.
 */
export function useSavedAssessmentPrint({
  session,
  applicationId,
  blindOn,
}: {
  session: MemorySessionState;
  applicationId: string;
  blindOn: boolean;
}): SavedAssessmentPrint {
  const [status, setStatus] = useState<SavedAssessmentPrintStatus>("idle");
  const [source, setSource] = useState<string | null>(null);
  const requestRef = useRef<AbortController | null>(null);
  const sheet = usePrintSheet(blindOn);
  const { print, clear } = sheet;

  useEffect(() => {
    requestRef.current?.abort();
    requestRef.current = null;
    setStatus("idle");
    setSource(null);
    clear();
    return () => {
      requestRef.current?.abort();
      requestRef.current = null;
    };
  }, [applicationId, session, clear]);

  const start = useCallback(
    (
      build: (context: AssessmentContext) => PrintSheetInput,
      nextSource?: string,
    ) => {
      if (requestRef.current && !requestRef.current.signal.aborted) return;
      clear();
      const controller = new AbortController();
      requestRef.current = controller;
      setStatus("loading");
      setSource(nextSource ?? null);
      new AssessmentRepository(session)
        .context(applicationId, controller.signal)
        .then(
          (context) => {
            if (requestRef.current === controller) requestRef.current = null;
            if (controller.signal.aborted) return;
            setStatus("idle");
            print(build(context));
          },
          () => {
            if (requestRef.current === controller) requestRef.current = null;
            if (!controller.signal.aborted) setStatus("failed");
          },
        );
    },
    [session, applicationId, print, clear],
  );

  return { status, source, start, portal: sheet.portal };
}
