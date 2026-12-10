import { Bell, Plus, Moon, Sun, ChevronDown, ArrowUpRight, Search, Menu } from 'lucide-react';
import { useFY } from '@/contexts/FYContext';
import { formatFYLabel, listFYOptions } from '@/lib/financialYear';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useState, useRef } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { fetchUpcomingAlerts } from '@/api/dashboard';
import { formatINR } from '@/lib/indianFormat';
import { useTheme } from '@/contexts/ThemeContext';
import { useOutsideDismiss } from '@/hooks/useOutsideDismiss';
import { UserMenu } from './UserMenu';

interface HeaderProps {
  /** Opens the ⌘K search palette (owned by AppShell, which also binds the shortcut). */
  onOpenSearch?: () => void;
  /** Opens the navigation drawer below the lg breakpoint. */
  onOpenMenu?: () => void;
}

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

export function Header({ onOpenSearch, onOpenMenu }: HeaderProps = {}) {
  const { selectedFY, setSelectedFY } = useFY();
  const { resolved, toggle } = useTheme();
  const isDark = resolved === 'dark';
  const navigate = useNavigate();
  const fyOptions = listFYOptions(5);
  const [showNotifications, setShowNotifications] = useState(false);
  const notifRef = useRef<HTMLDivElement>(null);

  const { data: alerts = [] } = useQuery({
    queryKey: ['dashboard', 'alerts'],
    queryFn: () => fetchUpcomingAlerts(),
    staleTime: 5 * 60 * 1000,
  });

  useOutsideDismiss(notifRef, showNotifications, () => setShowNotifications(false));

  return (
    <header className="sticky top-0 z-10 flex min-w-0 items-center gap-2.5 bg-background/90 px-4 py-4 backdrop-blur md:px-9">
      {onOpenMenu && (
        <Button variant="outline" size="icon" className="h-11 w-11 shrink-0 lg:hidden" onClick={onOpenMenu} aria-label="Open navigation">
          <Menu className="h-[18px] w-[18px]" aria-hidden="true" />
        </Button>
      )}

      {/* Search: a field-shaped button that opens the ⌘K palette. */}
      <button
        type="button"
        onClick={onOpenSearch}
        aria-label="Search or quick add"
        className="flex h-11 min-w-0 flex-1 items-center gap-2.5 rounded-xl border border-border bg-card pl-3.5 pr-2 text-left text-faint transition-colors hover:border-border-strong md:max-w-md"
      >
        <Search className="h-[18px] w-[18px] shrink-0" strokeWidth={1.8} aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate text-sm">Search, or type “450 swiggy dinner”</span>
        <kbd className="hidden rounded-md border border-border-strong px-1.5 py-0.5 font-sans text-xs text-muted-foreground sm:inline">
          {isMac ? '⌘K' : 'Ctrl K'}
        </kbd>
      </button>

      <div className="ml-auto flex shrink-0 items-center gap-2.5">
        {/* Notifications */}
        <div className="relative" ref={notifRef}>
          <Button
            variant="outline"
            size="icon"
            aria-label="Notifications"
            onClick={() => setShowNotifications((v) => !v)}
            className="relative h-11 w-11 text-foreground"
          >
            <Bell className="h-[18px] w-[18px]" strokeWidth={1.8} />
            {alerts.length > 0 && (
              <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-bold leading-none text-destructive-foreground">
                {alerts.length > 9 ? '9+' : alerts.length}
              </span>
            )}
          </Button>
          {showNotifications && (
            <div className="absolute right-0 top-full z-50 mt-2 w-80 overflow-hidden rounded-2xl border border-border bg-popover shadow-popover animate-slide-up-fade">
              <div className="border-b border-border px-4 py-3">
                <p className="eyebrow">Notifications</p>
              </div>
              {alerts.length === 0 ? (
                <p className="px-4 py-6 text-center text-sm text-muted-foreground">No upcoming alerts</p>
              ) : (
                <div className="max-h-80 divide-y divide-border overflow-y-auto">
                  {alerts.map((alert) => (
                    <div key={alert.entityId} className="px-4 py-3 transition-colors hover:bg-muted/60">
                      <p className="text-sm font-medium">{alert.title}</p>
                      <p className={cn(
                        'mt-0.5 text-xs',
                        alert.daysUntilDue === 0 ? 'text-danger-ink' :
                        alert.daysUntilDue <= 3 ? 'text-warning-ink' :
                        'text-muted-foreground',
                      )}>
                        {alert.daysUntilDue === 0 ? 'Due today' :
                         alert.daysUntilDue === 1 ? 'Due tomorrow' :
                         `Due in ${alert.daysUntilDue} days`}
                        {alert.amount != null ? ` · ${formatINR(Number(alert.amount))}` : ''}
                      </p>
                    </div>
                  ))}
                </div>
              )}
              <Link
                to="/reminders"
                onClick={() => setShowNotifications(false)}
                className="flex items-center justify-center gap-1 border-t border-border px-4 py-2.5 text-xs font-semibold text-primary-text transition-colors hover:bg-muted/60"
              >
                View all <ArrowUpRight className="h-3 w-3" />
              </Link>
            </div>
          )}
        </div>

        {/* Theme toggle */}
        <Button variant="outline" size="icon" onClick={toggle} aria-label="Toggle dark mode" className="h-11 w-11 text-foreground">
          {isDark ? <Sun className="h-[18px] w-[18px]" strokeWidth={1.8} /> : <Moon className="h-[18px] w-[18px]" strokeWidth={1.8} />}
        </Button>

        {/* FY Selector */}
        <div className="relative hidden items-center sm:flex">
          <select
            value={selectedFY}
            onChange={(e) => setSelectedFY(e.target.value)}
            className={cn(
              'h-11 cursor-pointer appearance-none rounded-xl border border-border bg-card pl-3.5 pr-9 text-sm font-semibold text-foreground',
              'transition-colors hover:border-border-strong focus:outline-none focus:ring-2 focus:ring-ring',
            )}
            aria-label="Financial Year"
          >
            {fyOptions.map((fy) => (
              <option key={fy} value={fy}>
                {fy === selectedFY ? formatFYLabel(fy) : `FY ${fy}`}
              </option>
            ))}
          </select>
          <ChevronDown className="pointer-events-none absolute right-3 h-4 w-4 text-muted-foreground" aria-hidden="true" />
        </div>

        {/* Quick add */}
        <Button className="h-11 px-3 sm:px-[18px]" onClick={() => navigate('/transactions?add=1')} title="Add Transaction">
          <Plus className="h-[18px] w-[18px]" strokeWidth={2.2} aria-hidden="true" />
          <span className="hidden sm:inline">Add</span>
          <span className="sr-only sm:hidden">Add Transaction</span>
        </Button>

        {/* Account menu (Settings, Log out): the top-right corner. */}
        <UserMenu />
      </div>
    </header>
  );
}
