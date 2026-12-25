import { useEffect, useId, useRef, useState } from "react";
import type { MemorySessionState } from "@cv/api-client/session";
import type { PositionPage } from "@cv/api-client/position";
import {
  staffAccessMatches,
  staffAuthorityKey,
  type StaffAccess,
} from "@cv/api-client/company";
import { UiStateNotice } from "@cv/ui";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import { Card, CardContent } from "@cv/ui/components/ui/card";
import {
  positionReadinessReason,
  positionStatusBadge,
} from "../positions/readiness";
import { QuickCreateLauncher } from "../positions/quick-create-launcher";
import type { PositionTab } from "../positions/use-position-tab";
import { fetchPositionPage } from "../positions/workspace-commands";

export function CompanyPositions({
  session,
  access,
  companyId,
  companyName,
  archived,
  onOpenPosition,
  onOpenCompany,
}: {
  session: MemorySessionState;
  access: StaffAccess;
  companyId: string;
  companyName?: string | undefined;
  archived: boolean;
  onOpenPosition: (
    companyId: string,
    positionId: string,
    tab?: PositionTab,
  ) => void;
  onOpenCompany?: ((companyId: string) => void) | undefined;
}) {
  const headingId = useId();
  const authority = staffAuthorityKey(session);
  const authorityMatches = staffAccessMatches(session, access);
  const canRead =
    authorityMatches && access.permissions.includes("position.read");

  const [cursor, setCursor] = useState<{
    companyId: string;
    after: string | null;
  }>({ companyId, after: null });
  const after = cursor.companyId === companyId ? cursor.after : null;

  const [loaded, setLoaded] = useState<{
    companyId: string;
    page: PositionPage;
  } | null>(null);
  const [loading, setLoading] = useState(canRead);
  const [failed, setFailed] = useState(false);
  const [serial, setSerial] = useState(0);
  const requestId = useRef(0);

  useEffect(() => {
    if (!canRead) {
      requestId.current += 1;
      setLoaded(null);
      setFailed(false);
      setLoading(false);
      return;
    }
    let active = true;
    const currentRequest = ++requestId.current;
    const ticket = session.ticket();
    const stillCurrent = () =>
      active &&
      requestId.current === currentRequest &&
      session.isCurrent(ticket) &&
      authority === staffAuthorityKey(session);

    setLoading(true);
    setFailed(false);
    void fetchPositionPage(session, companyId, {
      after,
      query: "",
      includeArchived: archived,
    }).then(
      (page) => {
        if (!stillCurrent()) return;
        setLoaded({ companyId, page });
        setLoading(false);
      },
      () => {
        if (!stillCurrent()) return;
        setFailed(true);
        setLoading(false);
      },
    );
    return () => {
      active = false;
      requestId.current += 1;
    };
  }, [session, canRead, authority, companyId, archived, after, serial]);

  const activePage = loaded?.companyId === companyId ? loaded.page : null;

  return (
    <Card data-cv-screen="">
      <section aria-labelledby={headingId}>
        <CardContent className="grid min-w-0 gap-4 pt-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2
              id={headingId}
              className="m-0 text-lg font-semibold text-foreground"
            >
              Vị trí tuyển dụng
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              {!archived && authorityMatches && (
                <QuickCreateLauncher
                  session={session}
                  permissions={access.permissions}
                  scope={companyId}
                  defaultCompany={{ id: companyId, name: companyName ?? "" }}
                  buttonVariant="default"
                  buttonSize="sm"
                  onCreated={(created) => {
                    onOpenPosition(
                      created.companyId,
                      created.positionId,
                      "criteria",
                    );
                  }}
                  onOpenCreatedCompany={onOpenCompany}
                />
              )}
              {canRead && (
                <Button variant="outline" size="sm" asChild>
                  <a href={`#positions/${encodeURIComponent(companyId)}`}>
                    Mở màn Vị trí
                  </a>
                </Button>
              )}
            </div>
          </div>

          {!canRead ? (
            <UiStateNotice
              kind="denied"
              className="my-0"
              title="Chưa có quyền xem vị trí tuyển dụng"
            />
          ) : loading ? (
            <UiStateNotice
              kind="loading"
              className="my-0"
              title="Đang tải danh sách vị trí…"
            />
          ) : failed ? (
            <UiStateNotice
              kind="error"
              className="my-0"
              title="Chưa tải được danh sách vị trí."
              action={
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setSerial((count) => count + 1);
                  }}
                >
                  Thử lại
                </Button>
              }
            />
          ) : !activePage || activePage.items.length === 0 ? (
            <UiStateNotice
              kind="empty"
              className="my-0"
              title="Chưa có vị trí nào."
            />
          ) : (
            <ul className="m-0 grid list-none gap-2.5 p-0">
              {activePage.items.map((item) => {
                const statusBadge = positionStatusBadge(item);
                const reason =
                  item.archived_at === null
                    ? positionReadinessReason(item.readiness)
                    : null;
                return (
                  <li
                    key={item.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius)] border border-border bg-muted/20 px-4 py-3"
                  >
                    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        variant="link"
                        className="h-auto min-h-11 justify-start px-0 py-1 text-left text-sm font-semibold"
                        onClick={() => {
                          onOpenPosition(companyId, item.id);
                        }}
                      >
                        {item.title}
                      </Button>
                      <Badge variant={statusBadge.variant} size="sm">
                        {statusBadge.label}
                      </Badge>
                    </div>
                    {reason !== null && (
                      <div className="min-w-0 text-sm">
                        <p className="m-0 text-sm text-muted-foreground">
                          {reason}
                        </p>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}

          {canRead && (after !== null || Boolean(activePage?.next_after)) && (
            <div
              className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-3"
              aria-label="Phân trang vị trí"
            >
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={loading || after === null}
                onClick={() => {
                  setCursor({ companyId, after: null });
                }}
              >
                Trang đầu
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={loading || !activePage?.next_after}
                onClick={() => {
                  const nextAfter = activePage?.next_after;
                  if (nextAfter) {
                    setCursor({ companyId, after: nextAfter });
                  }
                }}
              >
                Trang tiếp
              </Button>
            </div>
          )}
        </CardContent>
      </section>
    </Card>
  );
}
