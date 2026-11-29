import { useEffect, useRef, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "~/components/ui/dialog";
import { Button } from "~/components/ui/button";
import type { ImportMode } from "~/lib/data-operations";

interface ImportDataDialogProps {
  file: File | null;
  syncConfigured: boolean;
  onCancel: () => void;
  onConfirm: (mode: ImportMode) => void;
}

/**
 * Asks how a selected file should be imported. Replacing takes an extra
 * confirmation step, and focus never lands on a destructive button by default.
 */
export function ImportDataDialog({
  file,
  syncConfigured,
  onCancel,
  onConfirm,
}: ImportDataDialogProps) {
  const [step, setStep] = useState<"choose" | "confirm-replace">("choose");
  const mergeButtonRef = useRef<HTMLButtonElement>(null);
  const backButtonRef = useRef<HTMLButtonElement>(null);

  const open = file !== null;

  useEffect(() => {
    if (open) setStep("choose");
  }, [open, file]);

  useEffect(() => {
    if (!open) return;
    const target = step === "choose" ? mergeButtonRef : backButtonRef;
    target.current?.focus();
  }, [open, step]);

  return (
    <Dialog
      open={open}
      onOpenChange={(isOpen) => {
        if (!isOpen) onCancel();
      }}
    >
      <DialogContent
        onOpenAutoFocus={(event) => {
          // Radix focuses the first button by default; make it the safe one
          event.preventDefault();
          mergeButtonRef.current?.focus();
        }}
      >
        {step === "choose" ? (
          <>
            <DialogHeader>
              <DialogTitle>Import data</DialogTitle>
              <DialogDescription>
                How should "{file?.name}" be imported?
              </DialogDescription>
            </DialogHeader>
            <div className="flex flex-col gap-3 text-sm text-muted-foreground">
              <p>
                <span className="font-medium text-foreground">Merge</span> adds
                new trackers and entries from the file and keeps your existing
                data. Existing trackers keep their type and parent, and
                existing entries keep their values.
              </p>
              <p>
                <span className="font-medium text-foreground">Replace</span>{" "}
                deletes all your current trackers and entries and loads the
                file as is.
              </p>
            </div>
            <DialogFooter>
              <Button
                variant="outline"
                onClick={() => setStep("confirm-replace")}
              >
                Replace all data…
              </Button>
              <Button ref={mergeButtonRef} onClick={() => onConfirm("merge")}>
                Merge
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>Replace all data?</DialogTitle>
              <DialogDescription>
                All current trackers and entries will be deleted and replaced
                with "{file?.name}". This cannot be undone, so download a
                backup first if you might need your current data.
              </DialogDescription>
            </DialogHeader>
            {syncConfigured && (
              <p className="text-sm text-muted-foreground">
                GitHub Gist will be overwritten with this file too. Your other
                devices switch to it on their next sync; their changes made
                before now that haven't been synced yet will be discarded.
              </p>
            )}
            <DialogFooter>
              <Button
                variant="destructive"
                onClick={() => onConfirm("replace")}
              >
                Yes, replace all data
              </Button>
              <Button
                ref={backButtonRef}
                variant="outline"
                onClick={() => setStep("choose")}
              >
                Back
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
