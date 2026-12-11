import { NavLink, Link } from 'react-router-dom';
import { Home, ArrowUpDown, Plus, Bell, SlidersHorizontal, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

const TAB = 'flex min-w-0 flex-1 flex-col items-center justify-center gap-1 text-[11px] font-semibold';

function Tab({ to, end, icon: Icon, label }: { to: string; end?: boolean; icon: LucideIcon; label: string }) {
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) => cn(TAB, isActive ? 'text-primary-text' : 'text-muted-foreground')}
    >
      <Icon className="h-[22px] w-[22px]" aria-hidden="true" />
      {label}
    </NavLink>
  );
}

/**
 * The phone's navigation, as the reskin draws it: four destinations either side of a
 * raised Quick add button. "More" opens the full sidebar as a drawer.
 */
export function PhoneTabBar({ onMore }: { onMore: () => void }) {
  return (
    <nav
      aria-label="Phone navigation"
      className="fixed inset-x-0 bottom-0 z-30 flex h-[calc(72px+env(safe-area-inset-bottom))] items-stretch border-t border-border bg-card/95 px-2 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden print:hidden"
    >
      <Tab to="/" end icon={Home} label="Home" />
      <Tab to="/transactions" icon={ArrowUpDown} label="Money" />
      <div className="flex flex-1 justify-center">
        <Link
          to="/quick-add"
          aria-label="Quick add"
          className="-mt-6 flex h-14 w-14 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-popover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
        >
          <Plus className="h-6 w-6" strokeWidth={2.4} aria-hidden="true" />
        </Link>
      </div>
      <Tab to="/reminders" icon={Bell} label="Reminders" />
      <button type="button" onClick={onMore} className={cn(TAB, 'text-muted-foreground')}>
        <SlidersHorizontal className="h-[22px] w-[22px]" aria-hidden="true" />
        More
      </button>
    </nav>
  );
}
