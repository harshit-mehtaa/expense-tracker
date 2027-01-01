import type { ElementType } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import {
  Home,
  ArrowDownUp,
  Landmark,
  TrendingUp,
  Gem,
  Percent,
  Shield,
  ReceiptText,
  PieChart,
  BarChart3,
  Upload,
  IndianRupee,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { BUILD_INFO, builtAtLabel, versionLabel } from '@/lib/appVersion';
import { UserBlock } from './UserBlock';
import { MemberSwitch } from './MemberSwitch';
import { HideAmountsToggle } from '@/components/shared/HideAmountsToggle';
import { IconButton } from '@/components/ui/button';

interface NavEntry { to: string; icon: ElementType; label: string; exact?: boolean }
interface NavGroup { label?: string; items: NavEntry[] }

// The reskin's grouped nav, in its order. Home stands alone; the rest sit under a small
// heading. Family settings and My settings live at the foot, not here. Reminders is the
// page header's bell on a desktop and a tab on a phone, so it has no entry here.
export const NAV_GROUPS: NavGroup[] = [
  { items: [{ to: '/', icon: Home, label: 'Home', exact: true }] },
  {
    label: 'Money',
    items: [
      { to: '/transactions', icon: ArrowDownUp, label: 'Transactions' },
      { to: '/budgets', icon: PieChart, label: 'Budgets' },
    ],
  },
  {
    label: 'Wealth',
    items: [
      { to: '/accounts', icon: Landmark, label: 'Accounts & deposits' },
      { to: '/investments', icon: TrendingUp, label: 'Investments' },
      { to: '/assets', icon: Gem, label: 'Assets' },
    ],
  },
  {
    label: 'Protection & debt',
    items: [
      { to: '/loans', icon: Percent, label: 'Loans & EMIs' },
      { to: '/insurance', icon: Shield, label: 'Insurance' },
    ],
  },
  {
    label: 'Planning',
    items: [
      { to: '/tax', icon: ReceiptText, label: 'Tax Centre' },
      { to: '/reports', icon: BarChart3, label: 'Reports' },
    ],
  },
];

/** The sidebar link look (the Kosh mock's NavLink), shared by the main nav and the foot. */
const navRowClass = (active: boolean) =>
  cn(
    'flex h-11 items-center gap-3 rounded-xl px-3 text-[14.5px] font-medium transition-colors lg:h-9',
    active
      ? 'bg-primary/10 text-primary-text'
      : 'text-muted-foreground hover:bg-muted hover:text-foreground',
  );
const navLinkClass = ({ isActive }: { isActive: boolean }) => navRowClass(isActive);

// Renders an <li>; must be used inside a <ul>/<ol> or the browser default list
// marker (disc) shows up, since Tailwind preflight only resets list-style on ul/ol.
function NavItem({ to, icon: Icon, label, exact, onNavigate }: NavEntry & { onNavigate?: () => void }) {
  return (
    <li>
      <NavLink to={to} end={exact} onClick={onNavigate} className={navLinkClass}>
        <Icon className="h-[18px] w-[18px] shrink-0" strokeWidth={1.8} aria-hidden="true" />
        <span className="truncate">{label}</span>
      </NavLink>
    </li>
  );
}

/** The app's mark: rupee glyph on the accent tile. */
export function BrandMark({ className }: { className?: string }) {
  return (
    <span className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-[11px] bg-primary shadow-sm', className)} aria-hidden="true">
      <IndianRupee className="h-[18px] w-[18px] text-primary-foreground" strokeWidth={2.4} />
    </span>
  );
}

/**
 * The sidebar, as the Kosh mock draws it: the app's name with the hide-amounts eye, the
 * "Showing" switch, the grouped nav, and at the foot Import, Family settings and the user.
 *
 * In the phone drawer `onClose` adds a close button and `onNavigate` closes the drawer on
 * a link. The whole column scrolls rather than the nav alone, so on a short screen nothing
 * hides behind an inner scrollbar; on a tall one the foot sits at the bottom.
 */
export function Sidebar({ onNavigate, onClose }: { onNavigate?: () => void; onClose?: () => void } = {}) {
  const { pathname, search } = useLocation();
  const onImport = pathname === '/transactions' && new URLSearchParams(search).get('tab') === 'import';
  // Family settings is for everyone: the page itself hides the admin-only Members tab,
  // and a member's Activity, Categories and Data live there.
  return (
    <aside
      aria-label="Sidebar"
      // The drawer is a little wider, so the name still fits beside the eye and the close button.
      className={cn(
        'flex h-full flex-col overflow-y-auto border-r border-border bg-card',
        onClose ? 'w-[min(320px,88vw)]' : 'w-[280px]',
      )}
      style={{ paddingTop: 'env(safe-area-inset-top, 0px)', paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
    >
      <div className={cn('flex items-center gap-2 pb-3 pt-4', onClose ? 'px-4' : 'px-5')}>
        <Link to="/" onClick={onNavigate} aria-label="Family Finance, go to Home" className="mr-auto flex min-w-0 items-center gap-2.5 rounded-lg">
          <BrandMark />
          <span className={cn('truncate font-display font-semibold tracking-[-0.015em] text-foreground', onClose ? 'text-[18px]' : 'text-[20px]')}>
            Family Finance
          </span>
        </Link>
        <HideAmountsToggle className={cn(onClose && 'h-10 w-10')} />
        {onClose && (
          <IconButton label="Close menu" onClick={onClose} className="h-10 w-10 lg:hidden">
            <X className="h-[18px] w-[18px]" strokeWidth={1.8} aria-hidden="true" />
          </IconButton>
        )}
      </div>

      <div className="px-3 pb-2"><MemberSwitch /></div>

      <nav aria-label="Main" className="flex-1 px-3 pb-4">
        {NAV_GROUPS.map((group) => {
          const headingId = group.label && `nav-${group.label.toLowerCase().replace(/[^a-z]+/g, '-')}`;
          return (
            <div key={group.label ?? 'top'} className={group.label ? 'pt-5' : 'pt-1'}>
              {group.label && (
                <p id={headingId} className="px-3 pb-1.5 text-[12.5px] font-medium text-muted-foreground">
                  {group.label}
                </p>
              )}
              <ul aria-labelledby={headingId} className="space-y-0.5">
                {group.items.map((item) => <NavItem key={item.to} {...item} onNavigate={onNavigate} />)}
              </ul>
            </div>
          );
        })}
      </nav>

      <div className="space-y-0.5 border-t border-border px-3 py-3">
        <Link
          to="/transactions?tab=import"
          onClick={onNavigate}
          aria-current={onImport ? 'page' : undefined}
          className={cn(navRowClass(onImport), 'text-[14px]')}
        >
          <Upload className="h-[18px] w-[18px] shrink-0" strokeWidth={1.8} aria-hidden="true" />
          Import statement
        </Link>
        <NavLink to="/settings" onClick={onNavigate} className={(a) => cn(navLinkClass(a), 'text-[14px]')}>
          <SlidersHorizontal className="h-[18px] w-[18px] shrink-0" strokeWidth={1.8} aria-hidden="true" />
          Family settings
        </NavLink>
        <UserBlock onNavigate={onNavigate} />
        <p className="px-3 pt-1 text-[11px] text-muted-foreground tabular-nums" title={builtAtLabel(BUILD_INFO)}>
          <span className="sr-only">App version</span>{' '}
          {versionLabel(BUILD_INFO)}
        </p>
      </div>
    </aside>
  );
}
