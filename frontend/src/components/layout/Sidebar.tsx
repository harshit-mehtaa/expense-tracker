import type { ElementType } from 'react';
import { Link, NavLink } from 'react-router-dom';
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
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { BUILD_INFO, builtAtLabel, versionLabel } from '@/lib/appVersion';
import { useAuth } from '@/contexts/AuthContext';
import { UserBlock } from './UserBlock';
import { MemberSwitch } from './MemberSwitch';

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

/** The sidebar link look, shared by the main nav and the Family settings link. */
const navLinkClass = ({ isActive }: { isActive: boolean }) =>
  cn(
    // Tighter on short screens (a 1440×900 laptop leaves ~800px), so Planning still shows.
    'flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition-colors [@media(max-height:1020px)]:py-[7px]',
    isActive
      ? 'bg-primary/[0.08] font-bold text-primary-text'
      : 'font-medium text-muted-foreground hover:bg-muted hover:text-foreground',
  );

// Renders an <li>; must be used inside a <ul>/<ol> or the browser default list
// marker (disc) shows up, since Tailwind preflight only resets list-style on ul/ol.
function NavItem({ to, icon: Icon, label, exact, onNavigate }: NavEntry & { onNavigate?: () => void }) {
  return (
    <li>
      <NavLink to={to} end={exact} onClick={onNavigate} className={navLinkClass}>
        <Icon className="h-[18px] w-[18px] shrink-0" strokeWidth={1.8} aria-hidden="true" />
        {label}
      </NavLink>
    </li>
  );
}

/** The app's mark: rupee glyph on the accent tile. */
export function BrandMark({ className }: { className?: string }) {
  return (
    <span className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-[11px] bg-primary', className)} aria-hidden="true">
      <IndianRupee className="h-[18px] w-[18px] text-primary-foreground" strokeWidth={2.4} />
    </span>
  );
}

export function Sidebar({ onNavigate }: { onNavigate?: () => void } = {}) {
  const { user } = useAuth();
  // Family settings is an admin's page; a member's foot goes straight from Import
  // statement to their own user block, as in the reskin's member board.
  const isAdmin = user?.role === 'ADMIN';
  return (
    // The whole column scrolls, not the nav alone: a nav that scrolls inside itself hid
    // Planning below its fold with no sign it was there.
    <aside className="flex h-full w-[220px] flex-col gap-5 overflow-y-auto border-r border-border bg-card px-4 py-6 [@media(max-height:1020px)]:gap-3.5 [@media(max-height:1020px)]:py-4">
      <div className="flex items-center gap-3 px-2 py-1">
        <BrandMark />
        <span className="whitespace-nowrap font-display text-[17px] font-bold leading-tight tracking-[-0.02em] text-foreground">
          Family Finance
        </span>
      </div>

      <MemberSwitch />

      <nav aria-label="Main" className="-mx-1 flex-1 space-y-4 px-1 [@media(max-height:1020px)]:space-y-2.5">
        {NAV_GROUPS.map((group) => {
          const headingId = group.label && `nav-${group.label.toLowerCase().replace(/[^a-z]+/g, '-')}`;
          return (
            <div key={group.label ?? 'top'}>
              {group.label && (
                <p id={headingId} className="mb-1 px-3 text-[11px] font-bold uppercase tracking-[0.08em] text-muted-foreground">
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

      <div className="flex flex-col gap-3.5">
        <Link
          to="/transactions?tab=import"
          onClick={onNavigate}
          className="flex h-11 items-center justify-center gap-2.5 rounded-xl border border-dashed border-border-strong text-sm font-semibold text-foreground transition-colors hover:border-primary hover:text-primary-text"
        >
          <Upload className="h-[18px] w-[18px]" strokeWidth={1.8} aria-hidden="true" />
          Import statement
        </Link>
        {isAdmin && (
          <NavLink to="/settings" onClick={onNavigate} className={navLinkClass}>
            <SlidersHorizontal className="h-[18px] w-[18px] shrink-0" strokeWidth={1.8} aria-hidden="true" />
            Family settings
          </NavLink>
        )}
        <UserBlock onNavigate={onNavigate} />
        <p
          className="-mt-2 px-2 text-[11px] text-muted-foreground tabular-nums"
          title={builtAtLabel(BUILD_INFO)}
        >
          <span className="sr-only">App version </span>
          {versionLabel(BUILD_INFO)}
        </p>
      </div>
    </aside>
  );
}
