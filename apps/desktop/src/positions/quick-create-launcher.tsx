import { useRef, type ReactNode } from "react";
import { staffAuthorityKey } from "@cv/api-client/company";
import type { MemorySessionState } from "@cv/api-client/session";
import { Button } from "@cv/ui/components/ui/button";
import {
  canOpenQuickPosition,
  saveQuickPositionHandoff,
  type PermissionCollection,
} from "./quick-create-flow";
import {
  QuickPositionDialog,
  type QuickPositionCompanyOption,
  type QuickPositionCreated,
} from "./quick-create";
import { useQuickCreateProgress } from "./use-quick-create-progress";
import {
  createdQuickPositionMessage,
  keepPendingSourceRetry,
  OVERVIEW_QUICK_CREATE_SCOPE,
} from "./workspace-store";

export interface QuickCreateLauncherProps {
  session: MemorySessionState;
  permissions: PermissionCollection;
  onCreated: (result: QuickPositionCreated) => void;
  scope?: string | undefined;
  defaultCompany?: QuickPositionCompanyOption | null | undefined;
  onOpenCreatedCompany?: ((companyId: string) => void) | undefined;
  buttonVariant?: "default" | "outline" | undefined;
  buttonSize?: "default" | "sm" | undefined;
  buttonIcon?: ReactNode | undefined;
  disabled?: boolean | undefined;
}

/**
 * Opens QuickPositionDialog from outside the positions screen (Overview or a
 * company page) while reusing the same kept progress, in-flight run tracking
 * and handoff contract.
 */
export function QuickCreateLauncher({
  session,
  permissions,
  onCreated,
  scope,
  defaultCompany = null,
  onOpenCreatedCompany,
  buttonVariant = "default",
  buttonSize = "default",
  buttonIcon,
  disabled = false,
}: QuickCreateLauncherProps) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const authority = staffAuthorityKey(session);
  const resolvedScope =
    scope ?? defaultCompany?.id ?? OVERVIEW_QUICK_CREATE_SCOPE;
  const progress = useQuickCreateProgress(session, authority, resolvedScope);

  if (!canOpenQuickPosition(permissions)) {
    return null;
  }

  function handleCreated(created: QuickPositionCreated) {
    progress.clearQuickProgress();
    if (authority !== null) {
      if (created.sourceFailure) {
        keepPendingSourceRetry(
          session,
          authority,
          created.companyId,
          created.positionId,
          created.sourceFailure,
        );
      }
      saveQuickPositionHandoff({
        authority,
        companyId: created.companyId,
        positionId: created.positionId,
        message: createdQuickPositionMessage(created),
        tab: "criteria",
      });
    }
    onCreated(created);
  }

  function handleOpenCreatedCompany(targetCompanyId: string) {
    progress.clearQuickProgress();
    onOpenCreatedCompany?.(targetCompanyId);
  }

  return (
    <>
      <Button
        ref={triggerRef}
        type="button"
        variant={buttonVariant}
        size={buttonSize}
        aria-disabled={disabled || progress.quickRunPending || undefined}
        onClick={() => {
          progress.openQuickCreate(disabled);
        }}
      >
        {buttonIcon}
        Tạo vị trí
      </Button>
      <QuickPositionDialog
        open={progress.quickCreateOpen && !progress.quickRunPending}
        session={session}
        permissions={permissions}
        defaultCompanyId={defaultCompany?.id ?? null}
        defaultCompany={defaultCompany}
        checkpoint={progress.quickCreateCheckpoint}
        onCheckpointChange={progress.setQuickCreateCheckpoint}
        draft={progress.quickCreateDraft}
        onDraftChange={progress.setQuickCreateDraft}
        onOpenChange={progress.setQuickCreateOpen}
        onPartialClose={progress.handleQuickPartialClose}
        onOpenCreatedCompany={
          onOpenCreatedCompany ? handleOpenCreatedCompany : undefined
        }
        onCreated={handleCreated}
        progressStore={progress.quickProgressStore}
        returnFocusFallback={() => triggerRef.current}
      />
    </>
  );
}
