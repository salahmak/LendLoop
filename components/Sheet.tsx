"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { ErrorAlert } from "./bits";
import { Icon } from "./Icon";
import { useRun } from "./useRun";

/**
 * A bottom sheet on phones and a centered dialog on laptops. Built on the
 * native <dialog>, which traps focus, closes on Escape, and restores focus.
 */
export function Sheet({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog ref={ref} className="sheet" aria-labelledby={titleId} onClose={onClose}>
      <span className="grab" aria-hidden="true" />
      <div className="sh">
        <h3 id={titleId}>{title}</h3>
        <button className="iconbtn" aria-label="Close" onClick={onClose}>
          <Icon name="x" />
        </button>
      </div>
      {open && children}
    </dialog>
  );
}

/** States the impact of an action and runs it on confirm (KTD15). */
export function ConfirmSheet({
  open,
  onClose,
  title,
  body,
  confirmLabel,
  danger = false,
  onConfirm,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  body: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => Promise<unknown>;
}) {
  const { run, busy, error, clearError } = useRun();

  const close = () => {
    clearError();
    onClose();
  };

  return (
    <Sheet open={open} onClose={close} title={title}>
      <p className="muted">{body}</p>
      {error && <ErrorAlert title="That didn't work" message={error} />}
      <div className="btn-row">
        <button className="btn btn-secondary" onClick={close}>
          Keep it
        </button>
        <button
          className={`btn ${danger ? "btn-danger" : "btn-primary"}`}
          onClick={() => run(onConfirm, close)}
          disabled={busy}
        >
          {confirmLabel}
        </button>
      </div>
    </Sheet>
  );
}
