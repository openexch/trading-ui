// SPDX-License-Identifier: Apache-2.0
/** The "More order types" list, laid over the form from the When row down.
 *  Arrow keys move, Esc and a press outside close, focus goes back. */
import { useEffect, useRef } from 'react';
import type { KeyboardEvent, RefObject } from 'react';
import { MORE_KINDS } from '../trading/orderKinds';
import type { MoreKind } from '../trading/orderKinds';
import { useDismissOnOutsidePointer, useReturnFocus } from '../ui/overlay';

export function TypeMenu({ id, triggerRef, onPick, onClose, className }: {
  id: string;
  triggerRef: RefObject<HTMLButtonElement | null>;
  onPick: (kind: MoreKind) => void;
  onClose: () => void;
  className: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useReturnFocus(true, ref, triggerRef);
  useDismissOnOutsidePointer(true, ref, onClose, [triggerRef]);
  useEffect(() => {
    ref.current?.querySelector('button')?.focus();
  }, []);

  const onKeyDown = (e: KeyboardEvent) => {
    const items = Array.from(ref.current?.querySelectorAll('button') ?? []);
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    const to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: -1 }[e.key];
    if (to !== undefined) {
      e.preventDefault();
      items[(to + items.length) % items.length].focus();
    } else if (e.key === 'Escape' || e.key === 'Tab') {
      e.preventDefault();
      onClose();
    }
  };

  return (
    <div
      ref={ref}
      id={id}
      role="menu"
      aria-label="More order types"
      onKeyDown={onKeyDown}
      className={`absolute z-10 overflow-hidden rounded-lg border border-edge bg-surface shadow-[0_8px_24px_rgba(22,32,42,.12)] ${className}`}
    >
      {MORE_KINDS.map(({ kind, name, help }) => (
        <button
          key={kind}
          type="button"
          role="menuitem"
          tabIndex={-1}
          onClick={() => onPick(kind)}
          className="block w-full border-t border-rule px-3 py-2 text-left text-ink first:border-t-0 hover:bg-tint focus-visible:bg-tint focus-visible:-outline-offset-2"
        >
          <span className="block text-[14px] font-semibold leading-5">{name}</span>
          <span className="block text-[13px] leading-[18px] text-secondary">{help}</span>
        </button>
      ))}
    </div>
  );
}
