import { useEffect, useSyncExternalStore } from "react";
import { Button } from "@cv/ui/components/ui/button";
import { DesktopAccess } from "./access";
import { CompanyLogin } from "./login";
import { CompanyWorkspace, type CompanyPresentationProps } from "./workspace";
import { staffRoleLabel } from "../format";
import { staffLabel } from "../accounts/view";
import type { PositionOpenRequest } from "../positions/workspace";
import "./style.css";

type CompanyAreaProps = CompanyPresentationProps & {
  access: DesktopAccess;
  onSelect: (id: string | null) => void;
  showIdentity?: boolean;
  positionRequest?: PositionOpenRequest | null | undefined;
  onPositionRequestTaken?: (() => void) | undefined;
  onOpenPosition: (companyId: string, positionId: string) => void;
};

export function CompanyArea(props: CompanyAreaProps) {
  const {
    access,
    onSelect,
    showIdentity = true,
    positionRequest,
    onPositionRequestTaken,
    onOpenPosition,
  } = props;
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
  const viewProps =
    props.presentation === "positions"
      ? {
          presentation: "positions" as const,
          selectedId: props.selectedId,
          onOpenCompanyRoute: props.onOpenCompanyRoute,
        }
      : { presentation: "companies" as const, selectedId: props.selectedId };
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
        {...viewProps}
        onSelect={onSelect}
        blocked={!!snapshot.message}
        positionRequest={positionRequest}
        onPositionRequestTaken={onPositionRequestTaken}
        onOpenPosition={onOpenPosition}
      />
    </>
  );
}
