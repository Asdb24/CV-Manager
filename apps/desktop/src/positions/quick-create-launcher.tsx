import { useEffect, useRef, useState, type ReactNode } from "react";
import { staffAuthorityKey } from "@cv/api-client/company";
import type { PositionPage } from "@cv/api-client/position";
import type { MemorySessionState } from "@cv/api-client/session";
import { Button } from "@cv/ui/components/ui/button";
import { QuickPositionDialog } from "./quick-create";
import {
  canOpenQuickPosition,
  saveQuickPositionHandoff,
  type PermissionCollection,
} from "./quick-create-handoff";
import type {
  QuickPositionCompanyOption,
  QuickPositionCreated,
} from "./quick-create-types";
import { useQuickCreateProgress } from "./use-quick-create-progress";
import {
  PositionDeferredQuickNotice,
  PositionQuickProgressNotice,
} from "./workspace-notices";
import {
  createdQuickPositionMessage,
  keepPendingSourceRetry,
  OVERVIEW_QUICK_CREATE_SCOPE,
} from "./workspace-store";

export interface QuickCreateLauncherProps {
  session: MemorySessionState;
  permissions: PermissionCollection;
  onCreated: (result: QuickPositionCreated) => void;
  defaultCompany?: QuickPositionCompanyOption | null | undefined;
  constraints?: PositionPage["constraints"] | null | undefined;
  onOpenCreatedCompany?: ((companyId: string) => void) | undefined;
  onSaved?: (() => void) | undefined;
  buttonVariant?: "default" | "outline" | undefined;
  buttonSize?: "default" | "sm" | undefined;
  buttonIcon?: ReactNode | undefined;
  disabled?: boolean | undefined;
  /** Opens the dialog each time it changes, for another button on the same page. */
  openRequest?: number | undefined;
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
  defaultCompany = null,
  constraints = null,
  onOpenCreatedCompany,
  onSaved,
  buttonVariant = "default",
  buttonSize = "default",
  buttonIcon,
  disabled = false,
  openRequest = 0,
}: QuickCreateLauncherProps) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const authority = staffAuthorityKey(session);
  const resolvedScope = defaultCompany?.id ?? OVERVIEW_QUICK_CREATE_SCOPE;
  const [settled, setSettled] = useState<{
    session: MemorySessionState;
    authority: string | null;
    scope: string;
    created: QuickPositionCreated;
  } | null>(null);
  const settledCreated =
    settled !== null &&
    settled.session === session &&
    settled.authority === authority &&
    settled.scope === resolvedScope
      ? settled.created
      : null;

  const progress = useQuickCreateProgress(session, authority, resolvedScope, {
    onBeforeOpen: () => {
      setSettled(null);
    },
    onPartialSaved: () => {
      onSaved?.();
    },
    onBackgroundSettled: (created) => {
      onSaved?.();
      if (created !== null && staffAuthorityKey(session) === authority) {
        setSettled({ session, authority, scope: resolvedScope, created });
      }
    },
  });

  const answeredRequest = useRef(openRequest);
  const { openQuickCreate } = progress;
  useEffect(() => {
    if (answeredRequest.current === openRequest) return;
    answeredRequest.current = openRequest;
    openQuickCreate();
  }, [openRequest, openQuickCreate]);

  if (!canOpenQuickPosition(permissions)) {
    return null;
  }

  function handleCreated(created: QuickPositionCreated) {
    setSettled(null);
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
      });
    }
    onCreated(created);
  }

  function handleOpenCreatedCompany(targetCompanyId: string) {
    setSettled(null);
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
        disabled={disabled}
        aria-disabled={progress.quickRunPending || undefined}
        onClick={() => {
          progress.openQuickCreate();
        }}
      >
        {buttonIcon}
        Tạo vị trí
      </Button>
      <PositionQuickProgressNotice
        canQuickCreate
        quickRunPending={progress.quickRunPending}
        quickRunFailure={progress.quickRunFailure}
        checkpoint={progress.quickCreateCheckpoint}
        droppedQuickProgress={null}
        busy={false}
        uncertain={false}
        onOpenQuickCreate={() => {
          progress.openQuickCreate();
        }}
      />
      <PositionDeferredQuickNotice
        notice={
          settledCreated
            ? {
                message: createdQuickPositionMessage(settledCreated),
                positionId: settledCreated.positionId,
              }
            : null
        }
        uncertain={false}
        selectionLocked={false}
        onOpen={() => {
          if (settledCreated) {
            handleCreated(settledCreated);
          }
        }}
      />
      <QuickPositionDialog
        open={progress.quickCreateOpen && !progress.quickRunPending}
        session={session}
        permissions={permissions}
        defaultCompanyId={defaultCompany?.id ?? null}
        defaultCompany={defaultCompany}
        constraints={constraints}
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
