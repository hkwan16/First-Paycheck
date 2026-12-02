'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { Button } from '@/components/ui/Button';
import {
  discardAndLeave,
  saveAndLeave,
  stayEditing,
  useUnsavedGuardState,
} from '@/lib/unsaved-guard';

/**
 * The question a decision step asks when a link would leave an unsaved edit
 * behind (issue 259, `lib/unsaved-guard.ts`), as a native modal `<dialog>` like
 * `DeleteAccountConfirm`: `showModal()` gives it the dialog role, makes the
 * rest of the page inert and closes it on Escape, which keeps editing. Keep
 * editing comes first, so it takes focus and Enter changes nothing; Save (the
 * card's own save, then the link) is the primary; Discard follows the link at
 * once. Save waits, disabled, while the card's result is not current, the
 * same rule as the card's button (spec 018 rule 5a). A save that fails closes
 * the dialog and the card's notice says why.
 */
export function UnsavedEditsDialog() {
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const { edits, leaving } = useUnsavedGuardState();
  const [busy, setBusy] = useState(false);
  const open = leaving !== null;
  const canSave = edits !== null && edits.save !== null;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  const save = async () => {
    setBusy(true);
    try {
      await saveAndLeave();
    } finally {
      setBusy(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onCancel={(event) => {
        if (busy) event.preventDefault();
      }}
      onClose={stayEditing}
      className="m-auto w-96 max-w-[calc(100vw-2rem)] rounded-tile border-0 bg-surface p-3 text-ink shadow-pop backdrop:bg-ink/30"
    >
      {open && (
        <div className="flex flex-col gap-3 p-1">
          <h2 id={titleId} className="m-0 text-body font-semibold">
            Save your changes?
          </h2>
          <p className="m-0 text-small text-ink-2">
            You changed this decision but have not saved it. Leaving now drops the change.
            {!canSave && ' Your numbers are not ready to save yet.'}
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" onClick={stayEditing} disabled={busy}>
              Keep editing
            </Button>
            <Button type="button" variant="destructive" onClick={discardAndLeave} disabled={busy}>
              Discard
            </Button>
            <Button
              type="button"
              variant="primary"
              onClick={() => void save()}
              disabled={!canSave}
              loading={busy}
            >
              Save
            </Button>
          </div>
        </div>
      )}
    </dialog>
  );
}
