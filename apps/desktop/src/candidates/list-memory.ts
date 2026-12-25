import type { MemorySessionState } from "@cv/api-client/session";
import { FIRST_PAGE } from "../cursor-pages";
import { rememberScreen } from "../screen-memory";
import type { CandidateListQuery } from "./list-view";

export const CANDIDATES_SEARCH_MEMORY_KEY = "candidates.search";
export const CANDIDATES_QUERY_MEMORY_KEY = "candidates.query";

export const INITIAL_CANDIDATES_QUERY: CandidateListQuery = {
  ...FIRST_PAGE,
  text: "",
  archived: false,
};

/** Clears remembered candidate search and paging before opening the list. */
export function openUnfilteredCandidates(
  session: MemorySessionState | undefined,
  openCandidates: () => void,
): void {
  const query = { ...INITIAL_CANDIDATES_QUERY };
  rememberScreen(session, CANDIDATES_SEARCH_MEMORY_KEY, "");
  rememberScreen(session, CANDIDATES_QUERY_MEMORY_KEY, query);
  openCandidates();
}
