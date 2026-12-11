import { describe, it, expect } from 'vitest';
import { meetsPasswordRules, passwordChecks, passwordStrength } from '@/lib/passwordRules';

const met = (pw: string, email?: string) =>
  Object.fromEntries(passwordChecks(pw, email).map((c) => [c.id, c.met]));

describe('passwordChecks', () => {
  it('lists the server’s three rules, then not-your-email, in order', () => {
    expect(passwordChecks('').map((c) => c.label)).toEqual([
      '8+ characters', 'An uppercase letter', 'A number', 'Not your email',
    ]);
  });

  it('meets nothing when empty — an empty box is not "not your email"', () => {
    expect(met('')).toEqual({ length: false, upper: false, number: false, notEmail: false });
  });

  it('ticks each rule independently', () => {
    expect(met('abcdefgh')).toEqual({ length: true, upper: false, number: false, notEmail: true });
    expect(met('Abc1')).toEqual({ length: false, upper: true, number: true, notEmail: true });
  });

  it('rejects the email, or the part before the @, in any case', () => {
    expect(met('Asha@Example.com1', 'asha@example.com').notEmail).toBe(false);
    expect(met('ASHA', 'asha@example.com').notEmail).toBe(false);
    // Merely containing the name is fine: only the address itself is refused.
    expect(met('Asha2026Plan', 'asha@example.com').notEmail).toBe(true);
  });
});

describe('meetsPasswordRules', () => {
  it('needs every rule', () => {
    expect(meetsPasswordRules('NewPass1x', 'asha@example.com')).toBe(true);
    expect(meetsPasswordRules('newpass1x')).toBe(false);
    expect(meetsPasswordRules('NewPassxx')).toBe(false);
    expect(meetsPasswordRules('Np1')).toBe(false);
  });
});

describe('passwordStrength', () => {
  it('is blank when nothing is typed', () => {
    expect(passwordStrength('')).toEqual({ score: 0, label: null });
  });

  it('is Weak until the rules are met, however long', () => {
    expect(passwordStrength('averyveryverylongpassword!')).toEqual({ score: 1, label: 'Weak' });
  });

  it('is Fair at the bare rules, Good with a symbol or 12+ characters, Strong with both', () => {
    expect(passwordStrength('NewPass1x')).toEqual({ score: 2, label: 'Fair' });
    expect(passwordStrength('NewPass1x!')).toEqual({ score: 3, label: 'Good' });
    expect(passwordStrength('NewPassword12')).toEqual({ score: 3, label: 'Good' });
    expect(passwordStrength('NewPassword12!')).toEqual({ score: 4, label: 'Strong' });
  });
});
