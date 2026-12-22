import { CompanyRepository } from "@cv/api-client/company";
import { ReportRepository } from "@cv/api-client/report";
import type { MemorySessionState } from "@cv/api-client/session";
import type { AppSearchHit } from "@cv/ui";

export type QuickSearchNavigation = {
  openCandidate: (candidateId: string) => void;
  openPosition: (companyId: string, positionId: string) => void;
  openCompany: (companyId: string) => void;
  openScreeningRun: (runId: string) => void;
  openRecruiterChat?: (recruiterUserId: string) => void;
  openOperationsStaff?: () => void;
};

/**
 * Fetches companies, screening runs, staff, candidates, and positions lazily when the user opens Quick Search (Ctrl+K).
 * Returns null if the session/request became stale before completion.
 */
export async function fetchQuickSearchHits(
  session: MemorySessionState,
  signal: AbortSignal,
  isStale: () => boolean,
  navigation: QuickSearchNavigation,
): Promise<AppSearchHit[] | null> {
  const isAdmin = session.identity()?.role === "admin";
  const [
    companiesResult,
    candidatesResult,
    reportsResult,
    screeningRunsResult,
    sessionsResult,
  ] = await Promise.allSettled([
    new CompanyRepository(session).list("", false, null, signal),
    isAdmin
      ? session.client().GET("/staff/v1/candidates", {
          signal,
          params: { query: { include_archived: false } },
        })
      : Promise.resolve(null),
    isAdmin
      ? new ReportRepository(session).page(
          { companyId: null, positionId: null },
          { limit: 30, signal },
        )
      : Promise.resolve(null),
    session.client().GET("/staff/v1/screening-runs", {
      signal,
    }),
    isAdmin
      ? session.client().GET("/staff/v1/sessions", {
          signal,
          params: { query: { limit: 1 } },
        })
      : Promise.resolve(null),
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
    candidatesResult.value &&
    candidatesResult.value.response.ok &&
    candidatesResult.value.data
  ) {
    for (const cand of candidatesResult.value.data.items.slice(0, 15)) {
      hits.push({
        id: `hit-cand-${cand.id}`,
        group: "Ứng viên",
        title: cand.display_name ?? "Ứng viên đã ẩn tên",
        subtitle: cand.email ?? cand.phone ?? "Hồ sơ ứng viên trong phạm vi",
        onSelect: () => {
          navigation.openCandidate(cand.id);
        },
      });
    }
  }

  if (
    screeningRunsResult.status === "fulfilled" &&
    screeningRunsResult.value.response.ok &&
    screeningRunsResult.value.data &&
    Array.isArray(screeningRunsResult.value.data.items)
  ) {
    for (const run of screeningRunsResult.value.data.items.slice(0, 15)) {
      const progress = `${String(run.scored_count)}/${String(run.total_count)} đã chấm`;
      const subtitleParts = [run.position_title, progress].filter(Boolean);
      if (isAdmin) {
        const assignee =
          run.assigned_to_display_name ||
          (run.assigned_to_login_name ? `@${run.assigned_to_login_name}` : "");
        if (assignee) subtitleParts.push(assignee);
      }
      hits.push({
        id: `hit-run-${run.id}`,
        group: "Lô sàng lọc",
        title: run.title,
        subtitle: subtitleParts.join(" · "),
        onSelect: () => {
          navigation.openScreeningRun(run.id);
        },
      });
    }
  }

  if (
    sessionsResult.status === "fulfilled" &&
    sessionsResult.value &&
    sessionsResult.value.response.ok &&
    sessionsResult.value.data &&
    Array.isArray(sessionsResult.value.data.staff)
  ) {
    for (const member of sessionsResult.value.data.staff) {
      if (!member.active) continue;
      const statusLabel = member.online ? "Online" : "Offline";
      const station =
        member.workstation_label &&
        member.machine_name &&
        member.workstation_label !== member.machine_name
          ? `${member.workstation_label} (${member.machine_name})`
          : (member.workstation_label ?? member.machine_name ?? null);
      const subtitleParts = [`@${member.login_name}`, statusLabel];
      if (station) subtitleParts.push(station);
      const isRecruiterMember = member.role === "recruiter";
      hits.push({
        id: `hit-staff-${member.user_id}`,
        group: "Nhân sự",
        title: member.display_name || member.login_name,
        subtitle: subtitleParts.join(" · "),
        onSelect: () => {
          if (isRecruiterMember && navigation.openRecruiterChat) {
            navigation.openRecruiterChat(member.user_id);
          } else {
            navigation.openOperationsStaff?.();
          }
        },
      });
    }
  }

  if (reportsResult.status === "fulfilled" && reportsResult.value) {
    for (const row of reportsResult.value.items) {
      if (seenPositions.has(row.position_id)) continue;
      seenPositions.add(row.position_id);
      hits.push({
        id: `hit-pos-${row.position_id}`,
        group: "Vị trí",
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
      if (item.status !== "fulfilled") continue;
      const { comp, res } = item.value;
      if (!res.response.ok || !res.data) continue;
      for (const pos of res.data.items) {
        if (seenPositions.has(pos.id)) continue;
        seenPositions.add(pos.id);
        hits.push({
          id: `hit-pos-${pos.id}`,
          group: "Vị trí",
          title: pos.title,
          subtitle: companyNames.get(pos.company_id) ?? comp.name,
          onSelect: () => {
            navigation.openPosition(pos.company_id, pos.id);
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
