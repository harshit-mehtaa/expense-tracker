/**
 * Colour handling for member avatars.
 *
 * Lives outside the page component so the hex guard is unit-testable: it defends against
 * a real failure mode where an invalid `colorTag` renders a transparent circle with white
 * text, i.e. a blank cell wherever the avatar is shown without an accompanying name.
 */

/**
 * Every value clears WCAG AA (4.5:1) against white text — required because in compact
 * mode the letter on the circle is the only content identifying the member.
 */
export const MEMBER_AVATAR_COLORS = [
  '#4f46e5', '#047857', '#e11d48', '#b45309',
  '#0e7490', '#7c3aed', '#db2777', '#0369a1',
] as const;

/** For members absent from the active list (e.g. deactivated). Also AA-compliant (4.76:1). */
export const MEMBER_FALLBACK_COLOR = '#64748b';

const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

/**
 * `colorTag` is a free-form string on User (schema.prisma:241) and is not validated by
 * the admin routes, so a value like `6366f1` (missing '#') can reach the UI. The CSSOM
 * silently drops an invalid `background-color`, so trust it only if it parses as hex.
 */
export function resolveAvatarColor(color?: string | null, fallback?: string): string {
  if (color && HEX_COLOR.test(color)) return color;
  return fallback ?? MEMBER_FALLBACK_COLOR;
}

/**
 * Assigns each member a colour by position in the family list, keyed by user id.
 * Positional assignment guarantees no two members share a colour (up to the palette
 * length) — a name hash cannot, and collisions matter once the name is hidden.
 */
export function buildMemberColorMap(members: { id: string }[]): Map<string, string> {
  const byId = new Map<string, string>();
  members.forEach((m, i) => byId.set(m.id, MEMBER_AVATAR_COLORS[i % MEMBER_AVATAR_COLORS.length]));
  return byId;
}

/** First user-perceived character, uppercased. Spread avoids splitting surrogate pairs. */
export function avatarInitial(name: string): string {
  return [...name][0]?.toUpperCase() ?? '';
}

/**
 * Up to two initials, as the reskin's avatars show them: "Harshit Mehta" → "HM",
 * "R. Mehta" → "RM", "Asha" → "A". First and last word, so a middle name never wins.
 */
export function memberInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '';
  const first = avatarInitial(words[0]);
  return words.length === 1 ? first : first + avatarInitial(words[words.length - 1]);
}

/** The first word of a name ("Harshit Mehta" → "Harshit"); the whole name if one word. */
export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? '';
}

type RGB = [number, number, number];

// The card surface in each theme (index.css --card: light 0 0% 100%, dark 223 37% 11%).
// The tint is blended onto these so the disc is opaque: it reads the same on a card, on
// a selected (dark) chip, or on any other surface, and its contrast can be computed.
const CARD_LIGHT: RGB = [255, 255, 255];
const CARD_DARK: RGB = [18, 24, 38];
const TINT = 0.14;

function luminance([r, g, b]: RGB): number {
  const lin = (c: number) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrast(a: RGB, b: RGB): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function mix(a: RGB, b: RGB, t: number): RGB {
  return [0, 1, 2].map((i) => Math.round(a[i] * (1 - t) + b[i] * t)) as RGB;
}

const css = ([r, g, b]: RGB) => `rgb(${r}, ${g}, ${b})`;

/** The member colour, moved toward `toward` until it reaches 4.5:1 against `bg` (WCAG AA). */
function inkOn(color: RGB, bg: RGB, toward: RGB): RGB {
  for (let t = 0; t <= 1.0001; t += 0.05) {
    const ink = mix(color, toward, t);
    if (contrast(ink, bg) >= 4.5) return ink;
  }
  return toward;
}

/** CSS custom properties MemberAvatar reads, one tint and ink per theme. */
export type SoftAvatarVars = Record<'--avatar-bg' | '--avatar-ink' | '--avatar-bg-dark' | '--avatar-ink-dark', string>;

/**
 * Soft avatar: the member's colour as a pale tint behind initials in that colour, as in
 * the reskin (a tinted circle, not a solid one). The tint is opaque (blended onto the
 * theme's card) and the initials are darkened (light theme) or lightened (dark theme)
 * just enough for 4.5:1, so a pale member colour stays readable. Null for a colour that
 * is not valid hex, so the caller falls back to the accent's soft classes.
 */
export function softAvatarStyle(color?: string | null): SoftAvatarVars | null {
  if (!color || !HEX_COLOR.test(color)) return null;
  let hex = color.slice(1);
  if (hex.length === 3) hex = hex.split('').map((c) => c + c).join('');
  const rgb = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)) as RGB;
  const bgLight = mix(CARD_LIGHT, rgb, TINT);
  const bgDark = mix(CARD_DARK, rgb, TINT + 0.08);
  return {
    '--avatar-bg': css(bgLight),
    '--avatar-ink': css(inkOn(rgb, bgLight, [0, 0, 0])),
    '--avatar-bg-dark': css(bgDark),
    '--avatar-ink-dark': css(inkOn(rgb, bgDark, [255, 255, 255])),
  };
}
