import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

// The parent supplies a heading ID for screen readers and a busy flag to block dismissal.
interface ModalDialogProps {
    titleId: string;
    busy: boolean;
    onClose: () => void;
    className?: string;
    children: ReactNode;
}

// Opening a native modal blocks interaction with the page behind it.
export default function ModalDialog({ titleId, busy, onClose, className = '', children }: ModalDialogProps) {
    const dialogRef = useRef<HTMLDialogElement>(null);
    useLayoutEffect(() => {
        const dialog = dialogRef.current!;
        const trigger = document.activeElement;
        dialog.showModal();
        dialog.querySelector<HTMLElement>('[data-dialog-autofocus]')?.focus();
        // Return focus to the original control if it still exists when the dialog closes.
        return () => {
            dialog.close();
            if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
        };
    }, []);

    useLayoutEffect(() => {
        // Focus the dialog itself when an import disables its controls.
        if (busy) dialogRef.current?.focus({ preventScroll: true });
    }, [busy]);

    return createPortal(
        <dialog
            ref={dialogRef}
            tabIndex={-1}
            onKeyDown={(event) => {
                if (event.key !== 'Tab') return;
                // Cycle Tab and Shift+Tab through only the visible, enabled controls.
                const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(
                    'button:not(:disabled), a[href], input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'
                )).filter(element => element.getClientRects().length > 0);
                const first = controls[0];
                const last = controls[controls.length - 1];
                if (!first) {
                    event.preventDefault();
                    event.currentTarget.focus();
                } else if (event.shiftKey && (document.activeElement === first || document.activeElement === event.currentTarget)) {
                    event.preventDefault();
                    last.focus();
                } else if (!event.shiftKey && (document.activeElement === last || document.activeElement === event.currentTarget)) {
                    event.preventDefault();
                    first.focus();
                }
            }}
            className={`import-modal ${className}`}
            aria-labelledby={titleId}
            aria-modal="true"
            aria-busy={busy}
            onCancel={(event) => {
                // Ignore cancel events from a file picker so dismissing it leaves the dialog open.
                if (event.target !== event.currentTarget) return;
                event.preventDefault();
                if (!busy) onClose();
            }}
            onClick={(event) => {
                if (event.target !== event.currentTarget || busy) return;
                // A click on the backdrop also targets the dialog, so check whether it fell outside the box.
                const rect = event.currentTarget.getBoundingClientRect();
                if (event.clientX < rect.left || event.clientX > rect.right
                    || event.clientY < rect.top || event.clientY > rect.bottom) onClose();
            }}
        >
            {children}
        </dialog>,
        document.body,
    );
}
