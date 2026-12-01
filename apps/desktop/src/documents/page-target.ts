import { createContext } from "react";
import type { AiProposalSource } from "@cv/api-client/assessment";

/**
 * A page of one stored CV upload (`PdfRecord.id`), counted from 1. `quote` is the cited
 * text, shown above the page and marked on it when the PDF has a text layer.
 */
export type CvPageRequest = {
  documentId: string;
  page: number;
  quote?: string | undefined;
};

/**
 * Provided by a screen that shows the CV beside its work. Citations inside it (AI quotes,
 * fact pages) turn that view instead of opening the PDF in a dialog.
 */
export const CvPageTarget = createContext<
  ((request: CvPageRequest) => void) | null
>(null);

/**
 * Provided by the same screen: the AI proposal block reports which upload its newest
 * proposal read, so the CV view can say so after a new run.
 */
export const CvAiSource = createContext<
  ((source: AiProposalSource) => void) | null
>(null);
