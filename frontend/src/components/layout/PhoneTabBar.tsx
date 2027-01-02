import { NavLink, Link } from 'react-router-dom';
import { Home, ArrowUpDown, Plus, Bell, SlidersHorizontal, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

const TAB = 'flex min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-xl py-1.5 text-[11px] font-semibold transition-colors';

function Tab({ to, end, icon: Icon, label }: { to: string; end?: boolean; icon: LucideIcon; label: string }) {
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) => cn(TAB, isActive ? 'bg-accent text-primary-text' : 'text-muted-foreground hover:text-foreground')}
    >
      <Icon className="h-[20px] w-[20px]" strokeWidth={1.8} aria-hidden="true" />
      {label}
    </NavLink>
  );
}

/**
 * The phone's navigation: four destinations either side of a raised Quick add button,
 * styled with Signature's frosted glass bar. "More" opens the full sidebar as a drawer.
 */
export function PhoneTabBar({ onMore }: { onMore: () => void }) {
  return (
    <nav
      aria-label="Phone navigation"
      className="sig-glass-bar fixed inset-x-0 bottom-0 z-30 flex h-[calc(68px+env(safe-area-inset-bottom))] items-center gap-1 border-t border-border px-2 py-1.5 pb-[calc(6px+env(safe-area-inset-bottom))] lg:hidden print:hidden"
    >
      <Tab to="/" end icon={Home} label="Home" />
      <Tab to="/transactions" icon={ArrowUpDown} label="Money" />
      <div className="flex flex-1 justify-center">
        <Link
          to="/quick-add"
          aria-label="Quick add"
          className="-mt-6 flex h-14 w-14 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-popover transition-colors hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
        >
          <Plus className="h-6 w-6" strokeWidth={2.4} aria-hidden="true" />
        </Link>
      </div>
      <Tab to="/reminders" icon={Bell} label="Reminders" />
      <button type="button" onClick={onMore} className={cn(TAB, 'text-muted-foreground hover:text-foreground')}>
        <SlidersHorizontal className="h-[20px] w-[20px]" strokeWidth={1.8} aria-hidden="true" />
        More
      </button>
    </nav>
  );
}
