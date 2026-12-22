import { CompanyRepository } from "@cv/api-client/company";
import { ReportRepository } from "@cv/api-client/report";
import type { MemorySessionState } from "@cv/api-client/session";
import type { AppSearchHit } from "@cv/ui";
import { candidateName } from "./applications/blind";

export type QuickSearchNavigation = {
  openCandidate: (candidateId: string) => void;
  openPosition: (companyId: string, positionId: string) => void;
  openCompany: (companyId: string) => void;
  openReview: (applicationId: string) => void;
};

/** `failed`: at least one list could not be read, so a missing record proves nothing. */
export type QuickSearchResult = { hits: AppSearchHit[]; failed: boolean };

type CandidateItem = {
  id: string;
  display_name: string | null;
  email?: string | null;
  phone?: string | null;
};
type CompanyItem = {
  id: string;
  name: string;
  office_location?: string | null;
  contact_email?: string | null;
};

function candidateHit(
  cand: CandidateItem,
  blindOn: boolean,
  navigation: QuickSearchNavigation,
): AppSearchHit {
  return {
    id: `hit-cand-${cand.id}`,
    group: "Ứng viên",
    // Never expose real candidate names or contact info while blind scoring is active.
    title: candidateName(
      { application_id: cand.id, candidate_name: cand.display_name },
      blindOn,
      "Ứng viên đã ẩn tên",
    ),
    subtitle: blindOn
      ? "Hồ sơ ứng viên trong phạm vi"
      : (cand.email ?? cand.phone ?? "Hồ sơ ứng viên trong phạm vi"),
    onSelect: () => {
      navigation.openCandidate(cand.id);
    },
  };
}

function companyHit(
  comp: CompanyItem,
  navigation: QuickSearchNavigation,
): AppSearchHit {
  return {
    id: `hit-comp-${comp.id}`,
    group: "Công ty",
    title: comp.name,
    subtitle:
      comp.office_location ?? comp.contact_email ?? "Công ty khách hàng",
    onSelect: () => {
      navigation.openCompany(comp.id);
    },
  };
}

/** Asks the server for the typed text, so a record outside the recent slice is found too. */
export async function searchQuickHits(
  session: MemorySessionState,
  signal: AbortSignal,
  isStale: () => boolean,
  blindOn: boolean,
  navigation: QuickSearchNavigation,
  term: string,
): Promise<QuickSearchResult | null> {
  const [companies, candidates] = await Promise.allSettled([
    new CompanyRepository(session).list(term, false, null, signal),
    // Blind scoring: matching a typed real name to its alias would reveal the person.
    blindOn
      ? Promise.resolve(null)
      : session.client().GET("/staff/v1/candidates", {
          signal,
          params: { query: { include_archived: false, q: term } },
        }),
  ]);
  if (isStale()) return null;
  const hits: AppSearchHit[] = [];
  let failed = false;
  if (candidates.status === "fulfilled") {
    const answer = candidates.value;
    if (answer?.response.ok && answer.data)
      for (const cand of answer.data.items.slice(0, 15))
        hits.push(candidateHit(cand, blindOn, navigation));
    else if (answer && answer.response.status !== 403) failed = true;
  } else failed = true;
  if (companies.status === "fulfilled")
    for (const comp of companies.value.items.slice(0, 15))
      hits.push(companyHit(comp, navigation));
  else failed ||= !forbidden(companies.reason);
  return { hits: hits.map((hit) => ({ ...hit, matchedTerm: term })), failed };
}

/** A list outside the account's permissions is absent, not broken. */
function forbidden(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "status" in error &&
    error.status === 403
  );
}

/**
 * Lazily fetches companies, candidates, positions, and applications when the user opens
 * Quick Search (Ctrl+K). Returns null when aborted or when the session became stale.
 */
export async function fetchQuickSearchHits(
  session: MemorySessionState,
  signal: AbortSignal,
  isStale: () => boolean,
  blindOn: boolean,
  navigation: QuickSearchNavigation,
): Promise<QuickSearchResult | null> {
  if (isStale()) return null;

  const [companiesResult, candidatesResult, reportsResult] =
    await Promise.allSettled([
      new CompanyRepository(session).list("", false, null, signal),
      session.client().GET("/staff/v1/candidates", {
        signal,
        params: { query: { include_archived: false } },
      }),
      new ReportRepository(session).page(
        { companyId: null, positionId: null },
        { limit: 30, signal },
      ),
    ]);

  if (isStale()) return null;

  const hits: AppSearchHit[] = [];
  let failed =
    [companiesResult, reportsResult].some(
      (result) => result.status === "rejected" && !forbidden(result.reason),
    ) ||
    candidatesResult.status === "rejected" ||
    (!candidatesResult.value.response.ok &&
      candidatesResult.value.response.status !== 403);
  const companyNames = new Map<string, string>();
  const seenPositions = new Set<string>();

  const companies =
    companiesResult.status === "fulfilled"
      ? companiesResult.value.items.slice(0, 20)
      : [];
  for (const comp of companies) {
    companyNames.set(comp.id, comp.name);
  }

  if (
    candidatesResult.status === "fulfilled" &&
    candidatesResult.value.response.ok &&
    candidatesResult.value.data
  ) {
    for (const cand of candidatesResult.value.data.items.slice(0, 15)) {
      hits.push(candidateHit(cand, blindOn, navigation));
    }
  }

  if (reportsResult.status === "fulfilled") {
    for (const row of reportsResult.value.items) {
      const displayName = candidateName(row, blindOn, "Chưa xác định");
      hits.push({
        id: `hit-app-${row.application_id}`,
        group: "Hồ sơ ứng tuyển",
        title: displayName,
        subtitle: `${row.position_title} · ${row.company_name}`,
        onSelect: () => {
          navigation.openReview(row.application_id);
        },
      });

      if (seenPositions.has(row.position_id)) continue;
      seenPositions.add(row.position_id);
      hits.push({
        id: `hit-pos-${row.position_id}`,
        group: "Vị trí tuyển dụng",
        title: row.position_title,
        subtitle: row.company_name,
        onSelect: () => {
          navigation.openPosition(row.company_id, row.position_id);
        },
      });
    }
  }

  const BATCH_SIZE = 5;
  for (let offset = 0; offset < companies.length; offset += BATCH_SIZE) {
    if (isStale()) return null;
    const batch = companies.slice(offset, offset + BATCH_SIZE);
    const positionResults = await Promise.allSettled(
      batch.map((comp) =>
        session
          .client()
          .GET("/staff/v1/companies/{company_id}/positions", {
            signal,
            params: {
              path: { company_id: comp.id },
              query: { include_archived: false },
            },
          })
          .then((res) => ({ comp, res })),
      ),
    );

    if (isStale()) return null;

    for (const item of positionResults) {
      if (item.status !== "fulfilled") {
        failed = true;
        continue;
      }
      const { comp, res } = item.value;
      if (!res.response.ok || !res.data) {
        failed ||= res.response.status !== 403;
        continue;
      }
      for (const pos of res.data.items) {
        if (seenPositions.has(pos.id)) continue;
        seenPositions.add(pos.id);
        hits.push({
          id: `hit-pos-${pos.id}`,
          group: "Vị trí tuyển dụng",
          title: pos.title,
          subtitle: companyNames.get(pos.company_id) ?? comp.name,
          onSelect: () => {
            navigation.openPosition(pos.company_id, pos.id);
          },
        });
      }
    }
  }

  for (const comp of companies) hits.push(companyHit(comp, navigation));

  return { hits, failed };
}
