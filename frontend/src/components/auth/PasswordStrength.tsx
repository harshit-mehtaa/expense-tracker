import { Check, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { PASSWORD_STRENGTH_HINT, passwordChecks, passwordStrength } from '@/lib/passwordRules';

const SEGMENT_TONE = ['', 'bg-danger', 'bg-caution', 'bg-success', 'bg-success'] as const;
const LABEL_TONE = ['', 'text-danger-ink', 'text-caution-ink', 'text-success-ink', 'text-success-ink'] as const;

/**
 * The four-part strength meter, its label and the rules checklist under a new-password
 * field. `id` goes on the checklist so the field can point at it with aria-describedby.
 */
export function PasswordStrength({ id, password, email, showMeter = true, className }: {
  id: string;
  password: string;
  email?: string;
  showMeter?: boolean;
  className?: string;
}) {
  const strength = passwordStrength(password, email);
  const checks = passwordChecks(password, email);
  return (
    <div className={cn('space-y-2', className)}>
      {showMeter && (
        <>
          <div className="grid grid-cols-4 gap-1.5" aria-hidden="true">
            {[1, 2, 3, 4].map((n) => (
              <span key={n} className={cn('h-1.5 rounded-full', n <= strength.score ? SEGMENT_TONE[strength.score] : 'bg-track')} />
            ))}
          </div>
          {/* Announced as it changes, so a screen reader hears the rating while typing. */}
          <p aria-live="polite" className={cn('min-h-[1.25rem] text-[13px] font-semibold', LABEL_TONE[strength.score])}>
            {strength.label && <><span className="sr-only">Password strength:</span>{' '}{strength.label}</>}
          </p>
        </>
      )}
      <ul id={id} aria-label="Password rules" className="flex flex-wrap gap-x-5 gap-y-1.5 text-[13px] text-muted-foreground">
        {checks.map((c) => (
          <li key={c.id} className={cn('flex items-center gap-1.5', c.met && 'text-foreground')}>
            {c.met
              ? <Check className="h-3.5 w-3.5 text-success-ink" strokeWidth={2.4} aria-hidden="true" />
              : <X className="h-3.5 w-3.5 text-faint" strokeWidth={2.4} aria-hidden="true" />}
            {c.label}{' '}<span className="sr-only">{c.met ? '(met)' : '(not met)'}</span>
          </li>
        ))}
      </ul>
      {showMeter && <p className="text-xs text-faint">{PASSWORD_STRENGTH_HINT}</p>}
    </div>
  );
}
