import { useEffect, useRef } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@cv/ui/components/ui/alert-dialog";
import { focusedControl } from "../focus";

/** Confirmation before discarding dropped CVs or in-progress preview reading. */
export function DiscardBatch({
  count,
  open,
  onStay,
  onDiscard,
}: {
  count: number;
  open: boolean;
  onStay: () => void;
  onDiscard: () => void;
}) {
  const stayRef = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const discarding = useRef(false);
  const wasOpen = useRef(false);

  if (open && !wasOpen.current) {
    discarding.current = false;
    opener.current = typeof document === "undefined" ? null : focusedControl();
  }
  wasOpen.current = open;

  const prevEffectOpen = useRef(open);
  useEffect(() => {
    if (prevEffectOpen.current && !open) {
      const target = opener.current;
      if (!discarding.current && target?.isConnected) {
        target.focus();
      }
      discarding.current = false;
    }
    prevEffectOpen.current = open;
  }, [open]);

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !discarding.current) onStay();
      }}
    >
      <AlertDialogContent
        data-cv-screen=""
        onEscapeKeyDown={(event) => {
          event.preventDefault();
          onStay();
        }}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          stayRef.current?.focus();
        }}
        onCloseAutoFocus={(event) => {
          if (!discarding.current && opener.current?.isConnected) {
            event.preventDefault();
            opener.current.focus();
          }
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>Bỏ lô gồm {String(count)} CV?</AlertDialogTitle>
          <AlertDialogDescription>Chưa có gì được lưu.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel
            ref={stayRef}
            onClick={() => {
              onStay();
            }}
          >
            Ở lại
          </AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            onClick={() => {
              discarding.current = true;
              onDiscard();
            }}
          >
            Bỏ lô
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
