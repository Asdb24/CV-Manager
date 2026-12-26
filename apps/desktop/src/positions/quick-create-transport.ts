import { CompanyRepository } from "@cv/api-client/company";
import type { MemorySessionState } from "@cv/api-client/session";
import {
  QUICK_CREATE_JD_ERROR,
  QUICK_CREATE_POSITION_ERROR,
  QUICK_CREATE_SOURCE_ERROR,
  type QuickCreateTransport,
} from "./quick-create-validation";
import {
  isQuickCreateStaleFailure,
  QuickCreateApiError,
  QuickCreateStaleError,
  readQuickCreateErrorMessage,
} from "./quick-create-handoff";

/** Builds the live API transport for the 4-step quick-create flow and step-4 retry. */
export function createQuickCreateTransport(
  session: MemorySessionState,
): QuickCreateTransport {
  const repo = new CompanyRepository(session);
  return {
    createCompany: async (body, key) => {
      const result = await repo.create(
        {
          name: body.name,
          office_location: body.office_location,
        },
        key,
        new AbortController().signal,
      );
      return { id: result.company.id, name: result.company.name };
    },
    createPosition: async (companyId, body, key) => {
      const result = await session
        .client()
        .POST("/staff/v1/companies/{company_id}/positions", {
          params: {
            path: { company_id: companyId },
            header: { "Idempotency-Key": key },
          },
          body: { title: body.title },
        });
      if (!result.response.ok || !result.data) {
        throw new QuickCreateApiError(
          readQuickCreateErrorMessage(
            { record: result.error },
            QUICK_CREATE_POSITION_ERROR,
          ),
          result.response.status,
        );
      }
      return {
        id: result.data.position.id,
        revision: result.data.position.revision,
      };
    },
    createJd: async (companyId, positionId, body, key) => {
      const result = await session
        .client()
        .POST(
          "/staff/v1/companies/{company_id}/positions/{position_id}/jd-versions",
          {
            params: {
              path: { company_id: companyId, position_id: positionId },
              header: { "Idempotency-Key": key },
            },
            body,
          },
        );
      if (!result.response.ok || !result.data) {
        const message = readQuickCreateErrorMessage(
          { record: result.error },
          QUICK_CREATE_JD_ERROR,
        );
        throw isQuickCreateStaleFailure(result.response.status, result.error)
          ? new QuickCreateStaleError(message, result.response.status)
          : new QuickCreateApiError(message, result.response.status);
      }
      return result.data;
    },
    createSource: async (companyId, positionId, body, key) => {
      const result = await session
        .client()
        .POST(
          "/staff/v1/companies/{company_id}/positions/{position_id}/job-source-versions",
          {
            params: {
              path: { company_id: companyId, position_id: positionId },
              header: { "Idempotency-Key": key },
            },
            body,
          },
        );
      if (!result.response.ok || !result.data) {
        const message = readQuickCreateErrorMessage(
          { record: result.error },
          QUICK_CREATE_SOURCE_ERROR,
        );
        throw isQuickCreateStaleFailure(result.response.status, result.error)
          ? new QuickCreateStaleError(message, result.response.status)
          : new QuickCreateApiError(message, result.response.status);
      }
      return result.data;
    },
  };
}
