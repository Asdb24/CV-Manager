import { useEffect, useSyncExternalStore } from "react";
import { Button } from "@cv/ui/components/ui/button";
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
  onOpenPositions,
  showIdentity = true,
}: {
  access: DesktopAccess;
  client: CandidateClient;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onOpenPositions?: (() => void) | undefined;
  showIdentity?: boolean;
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
    return (
      <CompanyLogin access={access} snapshot={snapshot} heading="Ứng viên" />
    );
  return (
    <>
      {showIdentity && (
        <div
          data-cv-screen=""
          className="candidate-identity mb-4 flex flex-wrap items-center justify-end gap-3 text-sm text-muted-foreground"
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
      <CandidateWorkspace
        session={access.session}
        access={access}
        client={client}
        selectedId={selectedId}
        onSelect={onSelect}
        onOpenPositions={onOpenPositions}
        blocked={!!snapshot.message}
      />
    </>
  );
}
