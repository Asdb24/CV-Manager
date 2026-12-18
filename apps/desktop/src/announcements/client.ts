import type { MemorySessionState } from "@cv/api-client/session";
import { callStaffApi } from "../support/client";
import {
  ANNOUNCEMENT_DEFAULT_PAGE,
  type AnnouncementCursor,
  type AnnouncementDeletion,
  type AnnouncementList,
  type AnnouncementReceipts,
  type AnnouncementRecord,
  type AnnouncementResult,
} from "./model";

export function listAnnouncements(
  session: MemorySessionState,
  options: {
    includeArchived: boolean;
    limit?: number;
    before?: AnnouncementCursor | null;
  },
  signal: AbortSignal,
): Promise<AnnouncementList> {
  const query: {
    include_archived: boolean;
    limit: number;
    before_at?: string;
    before_id?: string;
  } = {
    include_archived: options.includeArchived,
    limit: options.limit ?? ANNOUNCEMENT_DEFAULT_PAGE,
  };
  if (options.before) {
    query.before_at = options.before.at;
    query.before_id = options.before.id;
  }
  return callStaffApi(session, signal, (c) =>
    c.GET("/staff/v1/announcements", { params: { query }, signal }),
  );
}

export function createAnnouncement(
  session: MemorySessionState,
  payload: { title: string; body: string },
  idempotencyKey: string,
  signal: AbortSignal,
): Promise<AnnouncementResult> {
  return callStaffApi(session, signal, (c) =>
    c.POST("/staff/v1/announcements", {
      params: { header: { "Idempotency-Key": idempotencyKey } },
      body: payload,
      signal,
    }),
  );
}

export function markAnnouncementRead(
  session: MemorySessionState,
  announcementId: string,
  signal: AbortSignal,
): Promise<AnnouncementRecord> {
  return callStaffApi(session, signal, (c) =>
    c.POST("/staff/v1/announcements/{announcement_id}/read", {
      params: { path: { announcement_id: announcementId } },
      signal,
    }),
  );
}

export function listAnnouncementReceipts(
  session: MemorySessionState,
  announcementId: string,
  signal: AbortSignal,
): Promise<AnnouncementReceipts> {
  return callStaffApi(session, signal, (c) =>
    c.GET("/staff/v1/announcements/{announcement_id}/receipts", {
      params: { path: { announcement_id: announcementId } },
      signal,
    }),
  );
}

export function archiveAnnouncement(
  session: MemorySessionState,
  announcementId: string,
  idempotencyKey: string,
  signal: AbortSignal,
): Promise<AnnouncementResult> {
  return callStaffApi(session, signal, (c) =>
    c.POST("/staff/v1/announcements/{announcement_id}/archive", {
      params: {
        path: { announcement_id: announcementId },
        header: { "Idempotency-Key": idempotencyKey },
      },
      signal,
    }),
  );
}

export function deleteAnnouncement(
  session: MemorySessionState,
  announcementId: string,
  idempotencyKey: string,
  signal: AbortSignal,
): Promise<AnnouncementDeletion> {
  return callStaffApi(session, signal, (c) =>
    c.POST("/staff/v1/announcements/{announcement_id}/delete", {
      params: {
        path: { announcement_id: announcementId },
        header: { "Idempotency-Key": idempotencyKey },
      },
      signal,
    }),
  );
}
