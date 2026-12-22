import { Dialog, DialogContent } from "@cv/ui/components/ui/dialog";
import { canOpenQuickPosition } from "./quick-create-flow";
import { QuickPositionFormContent } from "./quick-create-form";
import type { QuickPositionDialogProps } from "./quick-create-types";
import { useQuickPositionDialog } from "./use-quick-position";

export { QuickPositionFormContent } from "./quick-create-form";
export type {
  QuickPositionCreated,
  QuickPositionDialogProps,
  QuickPositionDraft,
  QuickPositionError,
  QuickPositionFormContentProps,
  QuickPositionProgress,
  QuickPositionProgressStore,
} from "./quick-create-types";

function QuickPositionDialogPanel(
  props: Omit<QuickPositionDialogProps, "open">,
) {
  const {
    titleId,
    descriptionId,
    contentRef,
    pending,
    hasPartialCreation,
    handleRequestClose,
    restoreFocusOnClose,
    formProps,
  } = useQuickPositionDialog(props);

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) handleRequestClose();
      }}
    >
      <DialogContent
        ref={contentRef}
        data-cv-screen=""
        showCloseButton={false}
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        className="w-[min(48rem,calc(100vw-2rem))] max-w-none max-h-[calc(100dvh-2rem)]"
        onEscapeKeyDown={(event) => {
          event.preventDefault();
          handleRequestClose();
        }}
        onInteractOutside={(event) => {
          event.preventDefault();
          if (!pending && !hasPartialCreation) {
            handleRequestClose();
          }
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          restoreFocusOnClose();
        }}
      >
        <QuickPositionFormContent {...formProps} />
      </DialogContent>
    </Dialog>
  );
}

export function QuickPositionDialog({
  open,
  session,
  permissions,
  defaultCompanyId = null,
  constraints = null,
  checkpoint,
  onCheckpointChange,
  draft = null,
  onDraftChange,
  onOpenChange,
  onPartialClose,
  onOpenCreatedCompany,
  onCreated,
  progressStore,
  returnFocusFallback,
}: QuickPositionDialogProps) {
  if (!open || !canOpenQuickPosition(permissions)) {
    return null;
  }
  return (
    <QuickPositionDialogPanel
      session={session}
      permissions={permissions}
      defaultCompanyId={defaultCompanyId}
      constraints={constraints}
      checkpoint={checkpoint}
      onCheckpointChange={onCheckpointChange}
      draft={draft}
      onDraftChange={onDraftChange}
      onOpenChange={onOpenChange}
      onPartialClose={onPartialClose}
      onOpenCreatedCompany={onOpenCreatedCompany}
      onCreated={onCreated}
      progressStore={progressStore}
      returnFocusFallback={returnFocusFallback}
    />
  );
}
