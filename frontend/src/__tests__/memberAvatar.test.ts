import { describe, it, expect } from 'vitest';
import {
  MEMBER_AVATAR_COLORS,
  MEMBER_FALLBACK_COLOR,
  avatarInitial,
  buildMemberColorMap,
  resolveAvatarColor,
} from '@/lib/memberAvatar';

/** WCAG relative luminance / contrast ratio. */
function contrastWithWhite(hex: string): number {
  const channel = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const [r, g, b] = [1, 3, 5].map((i) => channel(parseInt(hex.slice(i, i + 2), 16) / 255));
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return 1.05 / (lum + 0.05);
}

describe('resolveAvatarColor', () => {
  it('uses a valid colorTag', () => {
    expect(resolveAvatarColor('#6366f1', '#000000')).toBe('#6366f1');
  });

  it('accepts 3-digit hex', () => {
    expect(resolveAvatarColor('#abc')).toBe('#abc');
  });

  // The blank-cell bug: a truthy but invalid value would reach style={{ backgroundColor }},
  // be dropped by the CSSOM, and leave a transparent circle with white text.
  it.each(['6366f1', 'indigo', '#12345', 'red; background-image:url(//x)', '#gggggg', ''])(
    'rejects invalid colorTag %j and uses the fallback',
    (bad) => {
      expect(resolveAvatarColor(bad, '#4f46e5')).toBe('#4f46e5');
    },
  );

  it('falls back when colorTag is null or undefined', () => {
    expect(resolveAvatarColor(null, '#4f46e5')).toBe('#4f46e5');
    expect(resolveAvatarColor(undefined, '#4f46e5')).toBe('#4f46e5');
  });

  it('uses the shared default when no fallback is supplied', () => {
    expect(resolveAvatarColor(null)).toBe(MEMBER_FALLBACK_COLOR);
  });
});

describe('buildMemberColorMap', () => {
  it('gives every member a distinct colour up to the palette length', () => {
    const members = Array.from({ length: MEMBER_AVATAR_COLORS.length }, (_, i) => ({ id: `u${i}` }));
    const map = buildMemberColorMap(members);
    expect(new Set(map.values()).size).toBe(MEMBER_AVATAR_COLORS.length);
  });

  // The property a name hash could not provide: same-initial members never collide.
  it('separates members whose names share an initial', () => {
    const map = buildMemberColorMap([{ id: 'amma' }, { id: 'appa' }]);
    expect(map.get('amma')).not.toBe(map.get('appa'));
  });

  it('wraps around past the palette length', () => {
    const members = Array.from({ length: MEMBER_AVATAR_COLORS.length + 1 }, (_, i) => ({ id: `u${i}` }));
    const map = buildMemberColorMap(members);
    expect(map.get(`u${MEMBER_AVATAR_COLORS.length}`)).toBe(map.get('u0'));
  });

  it('returns undefined for an unknown id, so callers get the shared default', () => {
    const map = buildMemberColorMap([{ id: 'a' }]);
    expect(resolveAvatarColor(null, map.get('deactivated'))).toBe(MEMBER_FALLBACK_COLOR);
  });
});

describe('avatarInitial', () => {
  it('uppercases the first letter', () => {
    expect(avatarInitial('harshit')).toBe('H');
  });

  it('handles non-Latin scripts', () => {
    expect(avatarInitial('अनिता')).toBe('अ');
  });

  // charAt(0) would return a lone surrogate here and render as U+FFFD.
  it('does not split surrogate pairs', () => {
    expect(avatarInitial('🙂Papa')).toBe('🙂');
  });

  // A member with a blank name must render an empty badge, not "undefined".
  it('returns an empty string for an empty name', () => {
    expect(avatarInitial('')).toBe('');
  });
});

describe('palette accessibility', () => {
  it.each([...MEMBER_AVATAR_COLORS, MEMBER_FALLBACK_COLOR])(
    '%s meets WCAG AA against white text',
    (color) => {
      expect(contrastWithWhite(color)).toBeGreaterThanOrEqual(4.5);
    },
  );
});

describe('memberInitials / firstName / softAvatarStyle', () => {
  it('takes the first and last word, up to two letters', async () => {
    const { memberInitials } = await import('@/lib/memberAvatar');
    expect(memberInitials('Harshit Mehta')).toBe('HM');
    expect(memberInitials('R. Mehta')).toBe('RM');
    expect(memberInitials('ananya kumari mehta')).toBe('AM');
    expect(memberInitials('Asha')).toBe('A');
    expect(memberInitials('  ')).toBe('');
  });

  it('first name is the first word', async () => {
    const { firstName } = await import('@/lib/memberAvatar');
    expect(firstName('Harshit Mehta')).toBe('Harshit');
    expect(firstName('Asha')).toBe('Asha');
  });

  // WCAG relative luminance / contrast, written out here so the test doesn't trust the
  // implementation's own maths.
  const rgbOf = (css: string) => css.match(/\d+/g)!.map(Number);
  const lum = (css: string) => {
    const [r, g, b] = rgbOf(css).map((c) => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (a: string, b: string) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };

  it('soft style is an opaque tint with initials readable at 4.5:1 in both themes', async () => {
    const { softAvatarStyle } = await import('@/lib/memberAvatar');
    // Saturated, pale (yellow, white) and dark member colours: all must stay readable.
    for (const colour of ['#4f46e5', '#ec4899', '#eab308', '#fff', '#fde68a', '#111827', '#0d9488']) {
      const v = softAvatarStyle(colour)!;
      for (const key of Object.keys(v)) expect(v[key as keyof typeof v]).toMatch(/^rgb\(\d+, \d+, \d+\)$/);
      expect(ratio(v['--avatar-ink'], v['--avatar-bg'])).toBeGreaterThanOrEqual(4.5);
      expect(ratio(v['--avatar-ink-dark'], v['--avatar-bg-dark'])).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('keeps the member colour itself when it is already readable, and tints toward it', async () => {
    const { softAvatarStyle } = await import('@/lib/memberAvatar');
    const v = softAvatarStyle('#4f46e5')!;
    expect(v['--avatar-ink']).toBe('rgb(79, 70, 229)');
    // 14% of the colour over white.
    expect(v['--avatar-bg']).toBe('rgb(230, 229, 251)');
    expect(softAvatarStyle('#abc')).not.toBeNull();
  });

  it('is null for colours that are not hex', async () => {
    const { softAvatarStyle } = await import('@/lib/memberAvatar');
    expect(softAvatarStyle('6366f1')).toBeNull();
    expect(softAvatarStyle('red')).toBeNull();
    expect(softAvatarStyle(null)).toBeNull();
    expect(softAvatarStyle(undefined)).toBeNull();
  });
});
