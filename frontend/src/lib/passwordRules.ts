/**
 * What a new password must meet, and how strong it is. Shared by Change password (the
 * forced first-run page) and My settings › Sign-in & security, so the two never disagree.
 *
 * The first three rules are the server's (backend routes/auth.ts changePasswordSchema:
 * 8+ characters, an uppercase letter, a number). "Not your email" is checked here only;
 * the server does not enforce it. The strength meter goes beyond what anything enforces:
 * it rewards a symbol and length, and says so as advice, never as a requirement.
 */

export const MIN_PASSWORD_LENGTH = 8;
/** Long enough to count towards a stronger rating. */
const LONG_PASSWORD_LENGTH = 12;

export type PasswordRuleId = 'length' | 'upper' | 'number' | 'notEmail';

export interface PasswordCheck {
  id: PasswordRuleId;
  label: string;
  met: boolean;
}

export type PasswordStrengthLabel = 'Weak' | 'Fair' | 'Good' | 'Strong';

export interface PasswordStrength {
  /** Filled segments of the four-part meter: 0 when nothing is typed. */
  score: 0 | 1 | 2 | 3 | 4;
  label: PasswordStrengthLabel | null;
}

/** True when the password is the email, or just the part before the @, in any case. */
function isEmailLike(password: string, email: string | undefined): boolean {
  if (!email) return false;
  const p = password.trim().toLowerCase();
  const e = email.trim().toLowerCase();
  const local = e.split('@')[0];
  return p.includes(e) || (local.length > 0 && p === local);
}

/** Every rule a new password must meet, in display order. */
export function passwordChecks(password: string, email?: string): PasswordCheck[] {
  return [
    { id: 'length', label: `${MIN_PASSWORD_LENGTH}+ characters`, met: password.length >= MIN_PASSWORD_LENGTH },
    { id: 'upper', label: 'An uppercase letter', met: /[A-Z]/.test(password) },
    { id: 'number', label: 'A number', met: /[0-9]/.test(password) },
    { id: 'notEmail', label: 'Not your email', met: password.length > 0 && !isEmailLike(password, email) },
  ];
}

export function meetsPasswordRules(password: string, email?: string): boolean {
  return passwordChecks(password, email).every((c) => c.met);
}

/**
 * Weak until every rule is met; then Fair, plus one step each for a symbol and for
 * 12+ characters.
 */
export function passwordStrength(password: string, email?: string): PasswordStrength {
  if (password.length === 0) return { score: 0, label: null };
  if (!meetsPasswordRules(password, email)) return { score: 1, label: 'Weak' };
  const extras = Number(/[^A-Za-z0-9]/.test(password)) + Number(password.length >= LONG_PASSWORD_LENGTH);
  if (extras === 2) return { score: 4, label: 'Strong' };
  if (extras === 1) return { score: 3, label: 'Good' };
  return { score: 2, label: 'Fair' };
}

/** The advice under the meter: what would raise the rating, never a requirement. */
export const PASSWORD_STRENGTH_HINT = `A symbol or ${LONG_PASSWORD_LENGTH}+ characters makes it stronger.`;
