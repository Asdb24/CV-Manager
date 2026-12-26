import { useMemo, useSyncExternalStore } from "react";
import type { ClientConfiguration } from "@cv/api-client/configuration";
import { staffLabels, type StaffRoute } from "@cv/ui/reference/StaffFrame";
import { AnnouncementsWorkspace } from "./announcements/workspace";
import { ReviewScreen } from "./applications/review";
import { candidateAdapter } from "./candidate-adapter";
import { CandidateArea } from "./candidates";
import { CompanyArea } from "./companies";
import type { AccessSnapshot, DesktopAccess } from "./companies/access";
import { ComparePage } from "./compare/page";
import type { CompareTarget } from "./compare/model";
import { AllPositionsPage } from "./positions/all-positions";
import type { PositionTab } from "./positions/use-position-tab";
import type { PositionOpenRequest } from "./positions/workspace";
import { ReportsPage } from "./reports/page";
import { ScreeningBoardPage } from "./screening/board";
import { SupportWorkspace } from "./support/workspace";
import { ReviewStart } from "./unavailable-views";
import type { ShellAccessState } from "./use-shell-access";

export function RouteHeading({
  route,
  description,
}: {
  route: StaffRoute;
  description: string;
}) {
  return (
    <header data-cv-screen="" className="mb-5 min-w-0 space-y-1 pt-2">
      <h1 tabIndex={-1} className="m-0 text-2xl font-bold text-foreground">
        {staffLabels[route]}
      </h1>
      <p className="m-0 text-sm text-muted-foreground">{description}</p>
    </header>
  );
}

export function CandidateSection({
  access,
  selectedId,
  onSelect,
  onOpenPositions,
}: {
  access: DesktopAccess;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onOpenPositions: () => void;
}) {
  const snapshot = useSyncExternalStore(access.subscribe, access.snapshot);
  const session = access.session;
  const client = useMemo(
    () => candidateAdapter(session),
    [session, snapshot.identity?.session_id],
  );
  return (
    <CandidateArea
      access={access}
      client={client}
      selectedId={selectedId}
      onSelect={onSelect}
      onOpenPositions={onOpenPositions}
      showIdentity={false}
    />
  );
}

export function PositionsSection({
  access,
  activeShellAccess,
  blocked,
  companyId,
  positionRequest,
  onPositionRequestTaken,
  onSelectCompany,
  onOpenCompanyRoute,
  onOpenPosition,
  onAccessRecheck,
}: {
  access: DesktopAccess;
  activeShellAccess: ShellAccessState;
  blocked: boolean;
  companyId: string | null;
  positionRequest: PositionOpenRequest | null;
  onPositionRequestTaken: () => void;
  onSelectCompany: (id: string | null) => void;
  onOpenCompanyRoute: (id: string | null) => void;
  onOpenPosition: (
    companyId: string,
    positionId: string,
    tab?: PositionTab,
  ) => void;
  onAccessRecheck: () => Promise<boolean>;
}) {
  if (companyId === null) {
    if (!access.session) return null;
    return (
      <AllPositionsPage
        session={access.session}
        accessSnapshot={activeShellAccess.value}
        accessState={activeShellAccess.state}
        accessErrorMessage={activeShellAccess.errorMessage}
        blocked={blocked}
        onAccessRecheck={onAccessRecheck}
        onOpenPosition={onOpenPosition}
        onOpenCompany={(targetCompanyId) => {
          onSelectCompany(targetCompanyId);
        }}
      />
    );
  }
  return (
    <>
      <RouteHeading
        route="positions"
        description="Đọc và quản lý vị trí, mô tả công việc và bộ tiêu chí."
      />
      <CompanyArea
        access={access}
        showIdentity={false}
        presentation="positions"
        positionRequest={positionRequest}
        onPositionRequestTaken={onPositionRequestTaken}
        selectedId={companyId}
        onSelect={onSelectCompany}
        onOpenCompanyRoute={onOpenCompanyRoute}
        onOpenPosition={onOpenPosition}
      />
    </>
  );
}

export function SecondaryRouteContent({
  page,
  access,
  configuration,
  snapshot,
  activeShellAccess,
  applicationId,
  reviewRunId,
  runId,
  compare,
  supportThreadId,
  unreadAnnouncementsCount,
  livePollTick,
  navigate,
  openReview,
  onOpenPosition,
  onSelectSupportThread,
  onAccessRecheck,
  onUnreadChanged,
}: {
  page: StaffRoute;
  access: DesktopAccess;
  configuration: ClientConfiguration;
  snapshot: AccessSnapshot;
  activeShellAccess: ShellAccessState;
  applicationId: string | null;
  reviewRunId: string | null;
  runId: string | null;
  compare: CompareTarget;
  supportThreadId: string | null;
  unreadAnnouncementsCount: number;
  livePollTick: number;
  navigate: (next: StaffRoute) => void;
  openReview: (applicationId: string, runId: string | null) => void;
  onOpenPosition: (companyId: string, positionId: string) => void;
  onSelectSupportThread: (
    id: string | null,
    options?: { replace?: boolean },
  ) => void;
  onAccessRecheck: () => Promise<boolean>;
  onUnreadChanged: () => void;
}) {
  if (page === "review") {
    return applicationId && access.session ? (
      // Its own compact heading: the split view starts high on the screen.
      <ReviewScreen
        key={applicationId}
        session={access.session}
        applicationId={applicationId}
        runId={reviewRunId}
        openReview={openReview}
        blocked={!!snapshot.message}
      />
    ) : (
      <>
        <RouteHeading
          route={page}
          description="Đọc CV bên cạnh bảng chấm theo tiêu chí và đề xuất AI của hồ sơ ứng tuyển."
        />
        <ReviewStart
          session={access.session}
          openCandidates={() => {
            navigate("candidates");
          }}
          openPositions={() => {
            navigate("positions");
          }}
        />
      </>
    );
  }

  if (page === "screening") {
    return runId && access.session ? (
      <ScreeningBoardPage
        key={runId}
        session={access.session}
        runId={runId}
        blocked={!!snapshot.message}
        pollMs={configuration.screening.board_poll_ms}
        aiQueueOrder={configuration.screening.ai_queue_order}
        onOpenPosition={onOpenPosition}
      />
    ) : (
      <RouteHeading
        route={page}
        description="Mở một vị trí tuyển dụng, chọn tab Hồ sơ rồi bấm Nạp CV."
      />
    );
  }

  if (page === "compare") {
    return (
      <>
        <RouteHeading
          route={page}
          description="Đặt 2–4 hồ sơ cùng vị trí cạnh nhau theo từng tiêu chí của cùng bộ tiêu chí."
        />
        {access.session && (
          <ComparePage
            key={`${compare.positionId ?? ""}/${compare.applicationIds.join(",")}`}
            session={access.session}
            positionId={compare.positionId}
            applicationIds={compare.applicationIds}
            onGoReview={() => {
              navigate("review");
            }}
          />
        )}
      </>
    );
  }

  if (page === "reports") {
    return (
      <>
        <RouteHeading
          route={page}
          description="Xem có bao nhiêu hồ sơ, đã chấm tới đâu và tải bảng về máy."
        />
        {access.session && (
          <ReportsPage session={access.session} blocked={!!snapshot.message} />
        )}
      </>
    );
  }

  if (page === "support") {
    return (
      <>
        <RouteHeading
          route={page}
          description="Nhắn riêng giữa nhân viên và quản trị viên. Tin được lưu trên máy này."
        />
        {access.session && (
          <SupportWorkspace
            session={access.session}
            accessSnapshot={activeShellAccess.value}
            accessState={activeShellAccess.state}
            accessErrorMessage={activeShellAccess.errorMessage}
            selectedThreadId={supportThreadId}
            onSelectThread={onSelectSupportThread}
            blocked={!!snapshot.message}
            onAccessRecheck={onAccessRecheck}
            onUnreadChanged={onUnreadChanged}
            livePollTick={livePollTick}
          />
        )}
      </>
    );
  }

  if (page === "announcements") {
    return (
      <>
        <RouteHeading
          route={page}
          description="Thông báo của quản trị viên cho mọi nhân viên."
        />
        {access.session && (
          <AnnouncementsWorkspace
            session={access.session}
            accessSnapshot={activeShellAccess.value}
            accessState={activeShellAccess.state}
            accessErrorMessage={activeShellAccess.errorMessage}
            blocked={!!snapshot.message}
            onAccessRecheck={onAccessRecheck}
            onUnreadChanged={onUnreadChanged}
            unreadAnnouncementsCount={unreadAnnouncementsCount}
          />
        )}
      </>
    );
  }

  return null;
}
