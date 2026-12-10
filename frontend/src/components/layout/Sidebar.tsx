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
  FileText,
  Upload,
  IndianRupee,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { UserMenu } from './UserMenu';
import { BUILD_INFO, builtAtLabel, versionLabel } from '@/lib/appVersion';

interface NavEntry { to: string; icon: ElementType; label: string; exact?: boolean }

// One flat list, in the reskin mock's order, plus the two pages the mock omits (Assets,
// Reports) so nothing becomes unreachable. Moved out of the sidebar earlier (old URLs
// redirect in App.tsx): Reminders → the header bell's "View all"; Subscriptions → a
// Transactions tab; Categories and Family Members (admin-only) → Settings tabs.
// Settings itself lives in the account menu at the foot of this rail (UserMenu).
export const NAV_ITEMS: NavEntry[] = [
  { to: '/', icon: Home, label: 'Home', exact: true },
  { to: '/transactions', icon: ArrowDownUp, label: 'Transactions' },
  { to: '/accounts', icon: Landmark, label: 'Accounts' },
  { to: '/investments', icon: TrendingUp, label: 'Investments' },
  { to: '/assets', icon: Gem, label: 'Assets' },
  { to: '/loans', icon: Percent, label: 'Loans' },
  { to: '/insurance', icon: Shield, label: 'Insurance' },
  { to: '/tax', icon: ReceiptText, label: 'Tax Centre' },
  { to: '/budgets', icon: PieChart, label: 'Budgets' },
  { to: '/reports', icon: FileText, label: 'Reports' },
];

// Renders an <li>; must be used inside a <ul>/<ol> or the browser default list
// marker (disc) shows up, since Tailwind preflight only resets list-style on ul/ol.
function NavItem({ to, icon: Icon, label, exact, onNavigate }: NavEntry & { onNavigate?: () => void }) {
  return (
    <li>
      <NavLink
        to={to}
        end={exact}
        onClick={onNavigate}
        className={({ isActive }) =>
          cn(
            'flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition-colors',
            isActive
              ? 'bg-primary/[0.08] font-bold text-primary-text'
              : 'font-medium text-muted-foreground hover:bg-muted hover:text-foreground',
          )
        }
      >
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
  return (
    <aside className="flex h-full w-64 flex-col gap-7 border-r border-border bg-card px-4 py-6">
      <div className="flex items-center gap-3 px-2">
        <BrandMark />
        <span className="font-display text-lg font-bold leading-tight tracking-[-0.02em] text-foreground">
          Family Finance
        </span>
      </div>

      <nav aria-label="Main" className="-mx-1 flex-1 overflow-y-auto px-1">
        <ul className="space-y-0.5">
          {NAV_ITEMS.map((item) => <NavItem key={item.to} {...item} onNavigate={onNavigate} />)}
        </ul>
      </nav>

      <div className="flex flex-col gap-3">
        <Link
          to="/transactions?import=1"
          onClick={onNavigate}
          className="flex h-11 items-center justify-center gap-2.5 rounded-xl border border-dashed border-border-strong text-sm font-semibold text-foreground transition-colors hover:border-primary hover:text-primary-text"
        >
          <Upload className="h-[18px] w-[18px]" strokeWidth={1.8} aria-hidden="true" />
          Import statement
        </Link>
        <UserMenu />
        <p
          className="px-2 text-[11px] text-muted-foreground tabular-nums"
          title={builtAtLabel(BUILD_INFO)}
        >
          <span className="sr-only">App version </span>
          {versionLabel(BUILD_INFO)}
        </p>
      </div>
    </aside>
  );
}
