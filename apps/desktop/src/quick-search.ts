import { CompanyRepository } from "@cv/api-client/company";
import { ReportRepository } from "@cv/api-client/report";
import type { MemorySessionState } from "@cv/api-client/session";
import type { AppSearchHit } from "@cv/ui";
import { candidateName } from "./applications/blind";

export type QuickSearchNavigation = {
  openCandidate: (candidateId: string) => void;
  openPosition: (companyId: string) => void;
  openCompany: (companyId: string) => void;
  openReview: (applicationId: string) => void;
};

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
): Promise<AppSearchHit[] | null> {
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
      // Never expose real candidate names or contact info while blind scoring is active.
      const title = candidateName(
        { application_id: cand.id, candidate_name: cand.display_name },
        blindOn,
        "Ứng viên đã ẩn tên",
      );
      const subtitle = blindOn
        ? "Hồ sơ ứng viên trong phạm vi"
        : (cand.email ?? cand.phone ?? "Hồ sơ ứng viên trong phạm vi");
      hits.push({
        id: `hit-cand-${cand.id}`,
        group: "Ứng viên",
        title,
        subtitle,
        onSelect: () => {
          navigation.openCandidate(cand.id);
        },
      });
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
          navigation.openPosition(row.company_id);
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
      if (item.status !== "fulfilled") continue;
      const { comp, res } = item.value;
      if (!res.response.ok || !res.data) continue;
      for (const pos of res.data.items) {
        if (seenPositions.has(pos.id)) continue;
        seenPositions.add(pos.id);
        hits.push({
          id: `hit-pos-${pos.id}`,
          group: "Vị trí tuyển dụng",
          title: pos.title,
          subtitle: companyNames.get(pos.company_id) ?? comp.name,
          onSelect: () => {
            navigation.openPosition(pos.company_id);
          },
        });
      }
    }
  }

  for (const comp of companies) {
    hits.push({
      id: `hit-comp-${comp.id}`,
      group: "Công ty",
      title: comp.name,
      subtitle:
        comp.office_location ?? comp.contact_email ?? "Công ty khách hàng",
      onSelect: () => {
        navigation.openCompany(comp.id);
      },
    });
  }

  return hits;
}
