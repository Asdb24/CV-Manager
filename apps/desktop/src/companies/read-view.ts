import type {
  Company,
  CompanyPage,
  CompanyRepository,
} from "@cv/api-client/company";

type CompanyOwnerPage = Awaited<ReturnType<CompanyRepository["owners"]>>;

type CompanyViewQuery = {
  presentation: "companies" | "positions";
  selectedId: string | null;
  q: string;
  archived: boolean;
  after: string | null;
  needConstraints: boolean;
};

type CompanyViewResult = {
  list: CompanyPage | null;
  constraints: CompanyPage["constraints"] | null;
  roster: CompanyOwnerPage | null;
  detail: Company | null;
};

/**
 * Reads the data required for the current company view: positions mode reads
 * only the company record, company detail reads detail + owners + constraints
 * when missing, and list mode reads the current page + owners.
 */
export async function readCompanyView(
  repository: CompanyRepository,
  query: CompanyViewQuery,
  signal: AbortSignal,
): Promise<CompanyViewResult> {
  if (query.selectedId !== null) {
    if (query.presentation === "positions") {
      const detail = await repository.get(query.selectedId, signal);
      return {
        list: null,
        constraints: null,
        roster: null,
        detail,
      };
    }
    const [detail, roster, constraintsPage] = await Promise.all([
      repository.get(query.selectedId, signal),
      repository.owners(null, signal),
      query.needConstraints
        ? repository.list("", false, null, signal, 1)
        : null,
    ]);
    return {
      list: null,
      constraints: constraintsPage?.constraints ?? null,
      roster,
      detail,
    };
  }
  const [list, roster] = await Promise.all([
    repository.list(query.q, query.archived, query.after, signal),
    repository.owners(null, signal),
  ]);
  return {
    list,
    constraints: list.constraints,
    roster,
    detail: null,
  };
}
