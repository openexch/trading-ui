// SPDX-License-Identifier: Apache-2.0
/**
 * Dialog: a modal window (role=dialog, aria-modal).
 *
 * - Focus moves in on open, Tab and Shift+Tab cycle inside, and focus returns
 *   to where it was on close.
 * - The rest of the page is made `inert` while it is open, so neither the
 *   pointer nor assistive technology reaches what is behind it. Nested dialogs
 *   stack: each restores exactly what it changed.
 * - Esc closes it; so does a click on the backdrop unless `dismissOnBackdrop`
 *   is false (use that for a confirm step that must be answered).
 * - Keyboard events stay inside the dialog.
 * - `sheet` docks it to the bottom edge at full width (the phone), clear of
 *   the home indicator through the safe-area inset.
 */
import { useEffect, useId, useRef } from 'react';
import type { KeyboardEvent, ReactNode, RefObject } from 'react';
import { createPortal } from 'react-dom';
import { captureReturnFocus, focusInitial, trapTab } from './overlay';

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  /** Visible heading; also the dialog's accessible name. */
  title: ReactNode;
  /** Optional line under the title, linked as the accessible description. */
  description?: ReactNode;
  children: ReactNode;
  /** Extra controls in the header row, before the close button. */
  headerExtra?: ReactNode;
  initialFocusRef?: RefObject<HTMLElement | null>;
  returnFocusRef?: RefObject<HTMLElement | null>;
  dismissOnBackdrop?: boolean;
  showClose?: boolean;
  /** Tailwind width class for the panel, for example "max-w-[880px]". */
  widthClass?: string;
  className?: string;
  /** Bottom sheet instead of a centred window. */
  sheet?: boolean;
}

export function Dialog(props: DialogProps) {
  if (!props.open) return null;
  return <OpenDialog {...props} />;
}

/** Make every other child of <body> inert; returns the undo. */
function inertSiblings(keep: HTMLElement): () => void {
  const changed: HTMLElement[] = [];
  for (const el of Array.from(document.body.children)) {
    if (el === keep || !(el instanceof HTMLElement) || el.hasAttribute('inert')) continue;
    el.setAttribute('inert', '');
    changed.push(el);
  }
  return () => changed.forEach((el) => el.removeAttribute('inert'));
}

function OpenDialog({
  onClose,
  title,
  description,
  children,
  headerExtra,
  initialFocusRef,
  returnFocusRef,
  dismissOnBackdrop = true,
  showClose = true,
  widthClass = 'max-w-[560px]',
  className = '',
  sheet = false,
}: DialogProps) {
  const backdropRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    // Order matters: record focus before the page goes inert, and lift inert
    // before giving focus back (an inert element cannot take focus).
    const restoreFocus = captureReturnFocus(panelRef.current, returnFocusRef);
    const backdrop = backdropRef.current;
    const undoInert = backdrop ? inertSiblings(backdrop) : () => {};
    focusInitial(panelRef.current, initialFocusRef);
    return () => {
      undoInert();
      restoreFocus();
    };
    // Mount-only: re-renders must not move focus.
  }, []);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
      return;
    }
    trapTab(e, panelRef.current);
  };

  return createPortal(
    <div
      ref={backdropRef}
      className={`fixed inset-0 z-50 grid bg-black/65 ${
        sheet ? 'items-end' : 'place-items-center p-4'
      }`}
      onPointerDown={(e) => {
        if (dismissOnBackdrop && e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descId : undefined}
        tabIndex={-1}
        onKeyDown={onKeyDown}
        className={`flex w-full flex-col overflow-hidden border ${
          sheet
            ? 'max-h-[85dvh] rounded-t-lg border-b-0 pb-[env(safe-area-inset-bottom)]'
            : 'max-h-[calc(100dvh-32px)] rounded-lg'
        } border-edge bg-surface text-ink shadow-pop outline-none ${widthClass} ${className}`}
      >
        <div className="flex flex-none items-center gap-3 px-5 pt-4 pb-2">
          <div className="flex min-w-0 flex-1 flex-col">
            <h2 id={titleId} className="m-0 text-[16px] font-semibold leading-7">
              {title}
            </h2>
            {description && (
              <p id={descId} className="m-0 text-[14px] leading-5 text-secondary">
                {description}
              </p>
            )}
          </div>
          {headerExtra}
          {showClose && (
            <button
              type="button"
              aria-label="Close"
              onClick={onClose}
              className={`grid ${sheet ? 'h-11 w-11' : 'h-9 w-9'} flex-none cursor-pointer place-items-center rounded-md border-0 bg-transparent text-[20px] text-secondary hover:text-ink`}
            >
              <span aria-hidden>&times;</span>
            </button>
          )}
        </div>
        <div className="min-h-0 flex-1 overflow-auto">{children}</div>
      </div>
    </div>,
    document.body,
  );
}
