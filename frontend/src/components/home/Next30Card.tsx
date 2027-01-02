import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import type { UpcomingAlert } from '@/api/dashboard';
import { BrandLogoBadge } from '@/components/shared/BrandLogoBadge';
import { resolveBrandLogo } from '@/lib/brandLogos';
import { formatDate } from '@/lib/dateFormat';
import { signedAmount } from '@/lib/alertMeta';
import { istDayMonth, relativeDays } from '@/lib/homeMetrics';
import { cn } from '@/lib/utils';
import { Amount, CardError, CardLink, HomeCard } from './homeParts';

const SHOWN = 7;


export function Next30Card({ alerts, kind, now, days = 30, isError, onRetry }: {
  alerts: UpcomingAlert[] | undefined;
  kind: Record<UpcomingAlert['type'], string>;
  now: Date;
  days?: number;
  isError?: boolean;
  onRetry?: () => void;
}) {
  const [all, setAll] = useState(false);
  const items = alerts ?? [];
  const amounts = items.map(signedAmount);
  const totIn = amounts.reduce<number>((s, v) => s + (v && v > 0 ? v : 0), 0);
  const totOut = amounts.reduce<number>((s, v) => s + (v && v < 0 ? -v : 0), 0);
  const shown = all ? items : items.slice(0, SHOWN);
  const end = new Date(now.getTime() + (days - 1) * 86_400_000);

  return (
    <HomeCard labelledBy="home-upcoming" className="flex flex-col xl:col-span-5">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 id="home-upcoming" className="font-display text-[18px] font-semibold leading-tight tracking-[-0.01em]">Next {days} days</h2>
          <p className="mt-1 text-[13px] leading-snug text-muted-foreground">{formatDate(now)} to {formatDate(end)}</p>
        </div>
        <CardLink to="/reminders">Reminders</CardLink>
      </div>
      {isError ? (
        <CardError message="Unable to load upcoming reminders." onRetry={onRetry} />
      ) : (
        <>
          <div className="mt-4 grid grid-cols-2 gap-3">
            <div className="rounded-2xl bg-success/10 px-3.5 py-3">
              <p className="text-[12.5px] text-success-ink">Coming in</p>
              <p className="font-display text-[19px] font-semibold tracking-[-0.01em]"><Amount v={totIn} tone="in" /></p>
            </div>
            <div className="rounded-2xl bg-warning/10 px-3.5 py-3">
              <p className="text-[12.5px] text-warning-ink">Going out</p>
              <p className="font-display text-[19px] font-semibold tracking-[-0.01em]"><Amount v={totOut} tone="out" /></p>
            </div>
          </div>
          {items.length === 0 ? (
            <p className="mt-4 text-sm text-muted-foreground">Nothing due in the next {days} days.</p>
          ) : (
            <ul className="mt-3 divide-y divide-border">
              {shown.map((a, i) => {
                const { dm, weekday } = istDayMonth(a.dueDate);
                const v = amounts[items.indexOf(a)];
                return (
                  <li key={`${a.type}-${a.entityId}-${i}`} className="flex items-center gap-3 py-3">
                    <div className="w-12 shrink-0 rounded-[10px] border border-border/70 bg-wash py-1.5 text-center" title={formatDate(a.dueDate)}>
                      <p className="font-display text-[14px] font-semibold leading-none tabular-nums">{dm}</p>
                      <p className="mt-1 text-[10.5px] font-medium text-muted-foreground">{weekday}</p>
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="flex min-w-0 items-center gap-2 text-[14px] font-medium">
                        <BrandLogoBadge logo={resolveBrandLogo(a.title, 'merchant')} size="sm" />
                        <span className="truncate">{a.title}</span>
                      </p>
                      <p className="truncate text-[12.5px] text-muted-foreground">{kind[a.type]}</p>
                    </div>
                    <div className="shrink-0 text-right">
                      {v !== null && <p className="text-[14px] font-semibold"><Amount v={v} signed tone="auto" /></p>}
                      <p className={cn('text-[11.5px]', a.daysUntilDue <= 3 ? 'font-semibold text-caution-ink' : 'text-muted-foreground')}>
                        {relativeDays(a.daysUntilDue)}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          {items.length > SHOWN && (
            <button
              type="button"
              onClick={() => setAll((x) => !x)}
              aria-expanded={all}
              className="mt-auto inline-flex h-11 items-center justify-center gap-1.5 rounded-xl border border-border text-[13.5px] font-semibold hover:bg-muted sm:h-10"
            >
              {all ? 'Show fewer' : `Show ${items.length - SHOWN} more`}
              <ChevronDown className={cn('h-4 w-4', all && 'rotate-180')} aria-hidden="true" />
            </button>
          )}
        </>
      )}
    </HomeCard>
  );
}
