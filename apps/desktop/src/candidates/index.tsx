import { useEffect, useSyncExternalStore } from "react";
import { Button } from "@cv/ui";
import type { DesktopAccess } from "../companies/access";
import { CompanyLogin } from "../companies/login";
import type { CandidateClient } from "./client";
import { CandidateWorkspace } from "./workspace";
import { staffRoleLabel } from "../format";
import { staffLabel } from "../accounts/view";

export function CandidateArea({
  access,
  client,
  selectedId,
  onSelect,
  showIdentity = true,
}: {
  access: DesktopAccess;
  client: CandidateClient;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  showIdentity?: boolean;
}) {
  const snapshot = useSyncExternalStore(access.subscribe, access.snapshot);
  useEffect(() => {
    void access.initialize();
  }, [access]);
  if (!snapshot.identity || !access.session)
    return (
      <CompanyLogin access={access} snapshot={snapshot} heading="Ứng viên" />
    );
  return (
    <>
      {showIdentity && (
        <div className="candidate-identity">
          <span>{staffLabel(snapshot.identity)}</span>
          <span>{staffRoleLabel(snapshot.identity.role)}</span>
          <Button
            appearance="subtle"
            onClick={() => {
              void access.logout();
            }}
          >
            Đăng xuất
          </Button>
        </div>
      )}
      <CandidateWorkspace
        session={access.session}
        access={access}
        client={client}
        selectedId={selectedId}
        onSelect={onSelect}
        blocked={!!snapshot.message}
      />
    </>
  );
}
