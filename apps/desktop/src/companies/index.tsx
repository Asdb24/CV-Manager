import { useEffect, useSyncExternalStore } from "react";
import { Button } from "@cv/ui/components/ui/button";
import { DesktopAccess } from "./access";
import { CompanyLogin } from "./login";
import { CompanyWorkspace } from "./workspace";
import { staffRoleLabel } from "../format";
import { staffLabel } from "../accounts/view";
import type { PositionTab } from "../positions/use-position-tab";
import type { PositionOpenRequest } from "../positions/workspace";
import "./style.css";

export function CompanyArea({
  access,
  selectedId,
  onSelect,
  showIdentity = true,
  presentation = "companies",
  positionRequest,
  onPositionRequestTaken,
  onOpenPosition,
}: {
  access: DesktopAccess;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  showIdentity?: boolean;
  presentation?: "companies" | "positions";
  positionRequest?: PositionOpenRequest | null | undefined;
  onPositionRequestTaken?: (() => void) | undefined;
  onOpenPosition: (
    companyId: string,
    positionId: string,
    tab?: PositionTab,
  ) => void;
}) {
  const snapshot = useSyncExternalStore(
    access.subscribe,
    access.snapshot,
    access.snapshot,
  );
  useEffect(() => {
    void access.initialize();
  }, [access]);
  if (!snapshot.identity || !access.session)
    return <CompanyLogin access={access} snapshot={snapshot} />;
  return (
    <>
      {showIdentity && (
        <div
          data-cv-screen=""
          className="company-identity mb-4 flex flex-wrap items-center justify-end gap-3 text-sm text-muted-foreground"
        >
          <span className="font-medium text-foreground">
            {staffLabel(snapshot.identity)}
          </span>
          <span>{staffRoleLabel(snapshot.identity.role)}</span>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              void access.logout();
            }}
          >
            Đăng xuất
          </Button>
        </div>
      )}
      <CompanyWorkspace
        session={access.session}
        access={access}
        selectedId={selectedId}
        onSelect={onSelect}
        blocked={!!snapshot.message}
        presentation={presentation}
        positionRequest={positionRequest}
        onPositionRequestTaken={onPositionRequestTaken}
        onOpenPosition={onOpenPosition}
      />
    </>
  );
}
