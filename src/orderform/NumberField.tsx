// SPDX-License-Identifier: Apache-2.0
/** One number with its unit. Plain text with a decimal keypad: the browser's
 *  number type would drop what it cannot read and step with the wheel. */

export function NumberField({ id, label, unit, value, invalid, describedBy, small, onChange, onLeave, onEnter }: {
  id: string;
  label: string;
  unit: string;
  value: string;
  invalid: boolean;
  describedBy: string;
  small: boolean;
  onChange: (text: string) => void;
  onLeave: () => void;
  onEnter: () => void;
}) {
  return (
    <div className="min-w-0 flex-1">
      <label htmlFor={id} className="block h-5 truncate text-[14px] leading-5 text-secondary">{label}</label>
      <div className="relative h-12">
        <input
          id={id}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          value={value}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          data-ph-mask
          onChange={e => onChange(e.target.value)}
          onBlur={onLeave}
          onWheel={e => e.currentTarget.blur()}
          onKeyDown={e => {
            if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
            e.preventDefault();
            // A key held down repeats; only its first press counts.
            if (!e.repeat) onEnter();
          }}
          className={`box-border h-12 w-full rounded-md border bg-surface pl-3 text-ink tabular-nums ${small ? 'pr-[46px] text-[16px]' : 'pr-14 text-[18px]'} transition-colors ${invalid ? 'border-bad' : 'border-edge hover:border-secondary'}`}
        />
        <span aria-hidden="true" className="pointer-events-none absolute right-3 top-0 text-[14px] leading-[48px] text-secondary">{unit}</span>
      </div>
    </div>
  );
}
