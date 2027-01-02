import {
  siAirtel,
  siApple,
  siAxisbank,
  siBigbasket,
  siBookmyshow,
  siGoogle,
  siGooglepay,
  siIcicibank,
  siIndigo,
  siInfosys,
  siJio,
  siNetflix,
  siPaytm,
  siPhonepe,
  siRazorpay,
  siRelianceindustrieslimited,
  siSpotify,
  siSwiggy,
  siTata,
  siUber,
  siYoutube,
  siZerodha,
  siZomato,
} from 'simple-icons';
import {
  ArrowLeftRight,
  Car,
  Coffee,
  GraduationCap,
  HeartPulse,
  Home,
  ReceiptText,
  Repeat,
  ShieldCheck,
  ShoppingBag,
  ShoppingBasket,
  TrendingUp,
  Wallet,
  Zap,
  type LucideIcon,
} from 'lucide-react';

/**
 * High-resolution local brand logos for institutions and merchants.
 * Complements `brandIcons.ts` (which serves exact-match category badges in `CategoryIcon`).
 * Every logo is either an infinite-resolution vector SVG (bundled from `simple-icons` or
 * local multi-color SVG in `public/brands/`) or a >=200px HiDPI local PNG — zero external
 * CDN requests and zero blurry 16px/32px favicons.
 */
export type BrandLogo =
  | { kind: 'svg'; path: string; hex: string; title: string }
  | { kind: 'img'; src: string; title: string };

const svgLogo = (icon: { path: string; hex: string; title: string }, hexOverride?: string): BrandLogo => ({
  kind: 'svg',
  path: icon.path,
  hex: hexOverride ?? icon.hex,
  title: icon.title,
});

const baseUrl = (): string => {
  const base = import.meta.env.BASE_URL || '/';
  return base.endsWith('/') ? base : `${base}/`;
};

const imgLogo = (file: string, title: string): BrandLogo => ({
  kind: 'img',
  src: `${baseUrl()}brands/${file}`,
  title,
});

const HDFC_LOGO = imgLogo('hdfc.svg', 'HDFC');
const SBI_LOGO = imgLogo('sbi.svg', 'SBI');
const ICICI_LOGO = svgLogo(siIcicibank, 'F37E20');
const AXIS_LOGO = svgLogo(siAxisbank);
const PPFAS_LOGO = imgLogo('ppfas.png', 'Parag Parikh');
const LIC_LOGO = imgLogo('lic.png', 'LIC');

const BANK_RULES: ReadonlyArray<[RegExp, BrandLogo]> = [
  [/\bhdfc\b/i, HDFC_LOGO],
  [/\bicici\b/i, ICICI_LOGO],
  [/\baxis\b/i, AXIS_LOGO],
  [/\b(?:sbi|state bank of india)\b/i, SBI_LOGO],
];

const MERCHANT_RULES: ReadonlyArray<[RegExp, BrandLogo]> = [
  // Specific AMCs, insurers, employers & merchants first (so bank-annotated narrations
  // like "UPI/HDFC/SWIGGY" resolve to the merchant rather than the payment rail).
  [/\b(?:parag\s*parikh|ppfas)\b/i, PPFAS_LOGO],
  [/\blic\b/i, LIC_LOGO],
  [/\bzerodha\b/i, svgLogo(siZerodha)],
  [/\brazorpay\b/i, svgLogo(siRazorpay)],
  [/\binfosys\b/i, svgLogo(siInfosys)],
  [/\bairtel\b/i, svgLogo(siAirtel)],
  [/\bjio\b/i, svgLogo(siJio)],
  [/\bnetflix\b/i, svgLogo(siNetflix)],
  [/\bspotify\b/i, svgLogo(siSpotify)],
  [/\byoutube\b/i, svgLogo(siYoutube)],
  [/\bbig\s*basket\b/i, svgLogo(siBigbasket)],
  [/\bswiggy\b/i, svgLogo(siSwiggy)],
  [/\bzomato\b/i, svgLogo(siZomato)],
  [/\buber\b/i, svgLogo(siUber)],
  [/\bpaytm\b/i, svgLogo(siPaytm)],
  [/\bphone\s*pe\b/i, svgLogo(siPhonepe)],
  [/\b(?:google\s*pay|gpay)\b/i, svgLogo(siGooglepay)],
  [/\bbook\s*my\s*show\b/i, svgLogo(siBookmyshow)],
  [/\bindigo\b/i, svgLogo(siIndigo)],
  [/^(?:apple)$|\bapple\s+(?:music|tv|pay|one|store|india|com|services|icloud)\b/i, svgLogo(siApple)],
  [/\bgoogle\b/i, svgLogo(siGoogle)],
  [/\breliance\b/i, svgLogo(siRelianceindustrieslimited)],
  [/\btata\b/i, svgLogo(siTata)],
  // Banks as fallback for loan EMIs, bank fees, interest, FDs, etc.
  ...BANK_RULES,
];

/**
 * Resolves a high-resolution local brand logo for a payee, account, loan, or holding name.
 * Pass `context = 'bank'` for account columns so co-branded cards like "ICICI Amazon Pay"
 * deterministically show the issuing bank logo and "Cash" returns null.
 */
export function resolveBrandLogo(
  name?: string | null,
  context: 'merchant' | 'bank' = 'merchant',
): BrandLogo | null {
  const normalized = name?.replace(/_/g, ' ').trim();
  if (!normalized || /^cash$/i.test(normalized)) return null;
  const rules = context === 'bank' ? BANK_RULES : MERCHANT_RULES;
  for (const [re, logo] of rules) {
    if (re.test(normalized)) return logo;
  }
  return null;
}

export interface CategoryTone {
  icon: LucideIcon;
  /** Light-mode ink hex matching Signature blend's semantic category hues. */
  hue: string;
}

const CATEGORY_TONE_RULES: ReadonlyArray<[RegExp, CategoryTone]> = [
  [/\b(?:grocer|supermarket|mart|dairy|vegetable|fruit|provision)/i, { icon: ShoppingBasket, hue: '#08775a' }],
  [/\b(?:salary|pension|income|dividend|bonus|interest)/i, { icon: Wallet, hue: '#08775a' }],
  [/\b(?:dining|food|restaurant|cafe|coffee|snack|lunch|dinner)/i, { icon: Coffee, hue: '#a35013' }],
  [/\b(?:transport|fuel|petrol|diesel|cab|commute|travel|auto|metro|parking)/i, { icon: Car, hue: '#235ab3' }],
  [/\b(?:shopping|cloth|apparel|fashion|retail|electronic|gift)/i, { icon: ShoppingBag, hue: '#984274' }],
  [/\b(?:utilit|bill|electric|water|gas|internet|broadband|mobile|recharge|phone)/i, { icon: Zap, hue: '#6945a5' }],
  [/\b(?:invest|sip|mutual|stock|equity|deposit|ppf|epf|nps|gold|\bfd\b|\brd\b)/i, { icon: TrendingUp, hue: '#6945a5' }],
  [/\b(?:hous|rent|maintenance|property|home|emi|loan|mortgage)/i, { icon: Home, hue: '#986119' }],
  [/\b(?:health|medic|pharma|hospital|doctor|clinic|dental)/i, { icon: HeartPulse, hue: '#984274' }],
  [/\b(?:educat|school|college|tuition|kid|course|book)/i, { icon: GraduationCap, hue: '#235ab3' }],
  [/\b(?:insur|policy|cover|premium)/i, { icon: ShieldCheck, hue: '#426492' }],
  [/\b(?:subscrip|recurring|stream|membership)/i, { icon: Repeat, hue: '#6945a5' }],
];

/** Resolves a Signature category icon and semantic hue for unmatched transactions. */
export function resolveCategoryTone(
  categoryName?: string | null,
  type?: 'INCOME' | 'EXPENSE' | 'TRANSFER',
): CategoryTone {
  if (type === 'TRANSFER') return { icon: ArrowLeftRight, hue: '#426492' };
  const label = categoryName?.trim();
  if (label) {
    for (const [re, tone] of CATEGORY_TONE_RULES) {
      if (re.test(label)) return tone;
    }
  }
  if (type === 'INCOME') return { icon: Wallet, hue: '#08775a' };
  return { icon: ReceiptText, hue: '#426492' };
}
