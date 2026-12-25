import {
  companyFailure,
  type CompanyDeleteItem,
  type CompanyDeletePreview,
  type CompanyRepository,
} from "@cv/api-client/company";
import type { RetryKey } from "@cv/api-client/retry";
import {
  outcomeOf,
  type DeleteOutcome,
  type DeleteTarget,
} from "../deletion/run";

export function companyTarget(item: {
  id: string;
  name: string;
}): DeleteTarget {
  return { id: item.id, label: item.name };
}

export const INTAKE_RUNNING_NOTICE =
  "Đang nạp CV vào một lượt sàng lọc. Đợi nạp xong rồi xóa công ty.";

export const UNSUPPORTED_COMPANY_REASON =
  "Công ty có dữ liệu từ bản thử nghiệm cũ nên phiên bản này chưa xóa được. Hãy lưu trữ công ty và báo người phụ trách ứng dụng.";

export function previewLines(preview: CompanyDeletePreview): string[] {
  const { totals } = preview;
  const lines: string[] = [];
  if (totals.positions > 0)
    lines.push(
      `${String(totals.positions)} vị trí tuyển dụng, cùng mô tả công việc và bộ tiêu chí`,
    );
  if (totals.applications > 0)
    lines.push(
      `${String(totals.applications)} hồ sơ ứng tuyển vào các vị trí đó`,
    );
  if (totals.assessments > 0)
    lines.push(`${String(totals.assessments)} hồ sơ đã được chấm điểm`);
  if (totals.ai_proposals > 0)
    lines.push(`${String(totals.ai_proposals)} đề xuất của AI`);
  if (totals.screening_runs > 0)
    lines.push(`${String(totals.screening_runs)} lượt sàng lọc`);
  if (totals.messages > 0)
    lines.push(`${String(totals.messages)} tin nhắn có gắn các hồ sơ này`);
  return lines;
}

export function keptPeopleLine(
  preview: CompanyDeletePreview,
  deleteLeaving: boolean,
): string | null {
  const kept = deleteLeaving
    ? preview.totals.people - preview.leaving.length
    : preview.totals.people;
  if (kept <= 0) return null;
  return `${String(kept)} ứng viên, tệp CV và hồ sơ của họ ở công ty khác vẫn được giữ.`;
}

export function samePreview(
  a: CompanyDeletePreview,
  b: CompanyDeletePreview,
): boolean {
  if (
    a.totals.positions !== b.totals.positions ||
    a.totals.applications !== b.totals.applications ||
    a.totals.screening_runs !== b.totals.screening_runs ||
    a.totals.assessments !== b.totals.assessments ||
    a.totals.ai_proposals !== b.totals.ai_proposals ||
    a.totals.messages !== b.totals.messages ||
    a.totals.people !== b.totals.people
  )
    return false;
  if (a.companies.length !== b.companies.length) return false;
  const companiesB = new Map(b.companies.map((item) => [item.id, item]));
  for (const item of a.companies) {
    const other = companiesB.get(item.id);
    if (
      !other ||
      item.revision !== other.revision ||
      item.positions !== other.positions ||
      item.applications !== other.applications ||
      item.unsupported !== other.unsupported
    )
      return false;
  }
  if (a.leaving.length !== b.leaving.length) return false;
  const leavingB = new Map(b.leaving.map((item) => [item.id, item.revision]));
  for (const item of a.leaving) {
    if (leavingB.get(item.id) !== item.revision) return false;
  }
  return true;
}

export async function deleteOneCompany(
  repository: CompanyRepository,
  item: CompanyDeleteItem,
  retry: RetryKey,
): Promise<DeleteOutcome> {
  const body = {
    expected_revision: item.revision,
    positions: item.positions,
    applications: item.applications,
  };
  const key = retry.for({ id: item.id, ...body });
  try {
    await repository.delete(item.id, body, key, new AbortController().signal);
    retry.settle();
    return { kind: "deleted", filesPending: false };
  } catch (error) {
    const err = companyFailure(error);
    const outcome = outcomeOf(
      {
        status: err.status,
        code: err.record.code,
        message: err.record.message,
      },
      "company",
    );
    if (outcome.kind !== "interrupted") retry.settle();
    return outcome;
  }
}
