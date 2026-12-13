import type { ReactNode } from 'react';
import { MemberAvatar } from '@/components/shared/MemberAvatar';
import { cn } from '@/lib/utils';

export interface ChoiceOption<T extends string> {
  value: T;
  label: ReactNode;
}

/**
 * Round chips for picking one of a handful of choices (a category, a period, "Mark as").
 * A radio group: the chosen chip is aria-checked, and each chip is a button so Tab,
 * Enter and Space work as everywhere.
 */
export function ChipGroup<T extends string>({ value, onChange, options, label, className }: {
  value: T | null;
  onChange: (value: T) => void;
  options: readonly ChoiceOption<T>[];
  label: string;
  className?: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className={cn('flex flex-wrap gap-2', className)}>
      {options.map((o) => {
        const on = value === o.value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(o.value)}
            className={cn(
              'h-10 rounded-full border px-3.5 text-[13.5px] font-medium transition-colors sm:h-9',
              on ? 'border-primary bg-primary/10 text-primary-text' : 'border-border bg-card text-muted-foreground hover:text-foreground',
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/** Chips with a member's avatar, for "whose is this". */
export function PersonPicker({ value, onChange, people, label, className }: {
  value: string | null;
  onChange: (id: string) => void;
  people: readonly { id: string; name: string; color?: string | null }[];
  label: string;
  className?: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className={cn('flex flex-wrap gap-2', className)}>
      {people.map((p) => {
        const on = value === p.id;
        return (
          <button
            key={p.id}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(p.id)}
            className={cn(
              'inline-flex h-10 items-center gap-2 rounded-full border pl-1.5 pr-3.5 text-[13.5px] font-medium transition-colors',
              on ? 'border-primary bg-primary/10 text-foreground' : 'border-border bg-card text-muted-foreground hover:text-foreground',
            )}
          >
            <MemberAvatar name={p.name} color={p.color} className="h-[26px] w-[26px] text-[11px]" />
            {p.name}
          </button>
        );
      })}
    </div>
  );
}

/** An on/off switch. Name it with `label`, or point `labelledBy` at visible text. */
export function Toggle({ checked, onChange, label, labelledBy, id, disabled }: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: string;
  labelledBy?: string;
  id?: string;
  disabled?: boolean;
}) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      aria-labelledby={labelledBy}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-45',
        checked ? 'bg-primary' : 'bg-track',
      )}
    >
      <span aria-hidden="true" className={cn('inline-block h-5 w-5 rounded-full bg-white shadow-sm transition-transform', checked ? 'translate-x-6' : 'translate-x-1')} />
    </button>
  );
}

/** A range slider with the filled part of the track drawn in the brand colour. */
export function Slider({ id, value, min, max, step = 1, onChange, label, valueText }: {
  id?: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
  label: string;
  /** What a screen reader says for the value ("₹5,00,000", "12 years"). */
  valueText?: string;
}) {
  const span = max - min;
  const filled = span > 0 ? Math.min(Math.max((value - min) / span, 0), 1) * 100 : 0;
  return (
    <div className="relative flex h-7 items-center">
      <div aria-hidden="true" className="absolute inset-x-0 h-2 rounded-full bg-track" />
      <div aria-hidden="true" className="absolute left-0 h-2 rounded-full bg-primary" style={{ width: `${filled}%` }} />
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={label}
        aria-valuetext={valueText}
        onChange={(e) => onChange(Number(e.target.value))}
        className="range relative h-7 w-full cursor-pointer"
      />
    </div>
  );
}

/** A checkbox with its label to the right, wrapping long text under itself. */
export function Checkbox({ id, checked, onChange, children, disabled }: {
  id: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  children: ReactNode;
  disabled?: boolean;
}) {
  return (
    <label htmlFor={id} className={cn('flex items-start gap-3 text-[14px]', disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer')}>
      <input
        id={id}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 h-5 w-5 shrink-0 rounded-md border-border accent-[hsl(var(--primary))]"
      />
      <span>{children}</span>
    </label>
  );
}
