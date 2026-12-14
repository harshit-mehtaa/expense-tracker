import { useId, useState } from 'react';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { Download, ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { MemberAvatar } from '@/components/shared/MemberAvatar';
import { TablePagination } from '@/components/shared/TablePagination';
import { LoadingSpinner } from '@/components/shared/LoadingSpinner';
import { useAuth } from '@/contexts/AuthContext';
import { formatDateTime } from '@/lib/dateFormat';
import { describeActivity, KIND_LABEL } from '@/lib/activitySentence';
import {
  downloadActivityCsv,
  fetchActivity,
  fetchActivityAlerts,
  type ActivityEntry,
  type ActivityFilters,
  type ActivityKind,
} from '@/api/activity';

const PAGE_SIZE = 50;
const KINDS = Object.keys(KIND_LABEL) as ActivityKind[];
const WHEN = { '7': 'Last 7 days', '30': 'Last 30 days', '90': 'Last 90 days', all: 'All time' } as const;
type When = keyof typeof WHEN;
// All time by default: an empty result then truly means "no activity yet", and the
// newest-first pager keeps a long log usable.
const DEFAULT_WHEN: When = 'all';

const LABELLED_SELECT = 'flex h-11 items-center gap-1.5 rounded-xl border border-border bg-card pl-3.5 pr-2 text-sm focus-within:ring-2 focus-within:ring-ring';
const SELECT = 'h-full cursor-pointer bg-transparent pr-1 font-semibold focus:outline-none disabled:cursor-default disabled:text-muted-foreground';

const isKind = (v: string | null): v is ActivityKind => v !== null && (KINDS as string[]).includes(v);
const isWhen = (v: string | null): v is When => v !== null && Object.prototype.hasOwnProperty.call(WHEN, v);

/** The filters as the URL holds them: ?kind=&when=&security=1. Unknown values are ignored. */
function useActivityFilters() {
  const [params, setParams] = useSearchParams();
  const securityOnly = params.get('security') === '1';
  const pickedKind = isKind(params.get('kind')) ? (params.get('kind') as ActivityKind) : null;
  const when: When = isWhen(params.get('when')) ? (params.get('when') as When) : DEFAULT_WHEN;
  const kind = securityOnly ? 'SECURITY' : pickedKind;
  const active = securityOnly || pickedKind !== null || when !== DEFAULT_WHEN;

  function update(changes: Record<string, string | null>) {
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      for (const [key, value] of Object.entries(changes)) {
        if (value === null) next.delete(key);
        else next.set(key, value);
      }
      return next;
    }, { replace: true });
  }

  return { securityOnly, kind, when, active, update };
}

/** The server's filters; `since` is worked out when asked, so a page left open stays honest. */
function toFilters(kind: ActivityKind | null, when: When): ActivityFilters {
  return {
    ...(kind ? { kind } : {}),
    ...(when === 'all' ? {} : { since: new Date(Date.now() - Number(when) * 86_400_000).toISOString() }),
  };
}

/**
 * Family settings → Activity. An admin reads the whole family's log; a member what they
 * did and what was done to their account or data (the server decides, not this page).
 */
export function ActivityTab() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';
  const { securityOnly, kind, when, active, update } = useActivityFilters();
  const [page, setPage] = useState(1);
  const [exporting, setExporting] = useState(false);
  const titleId = useId();

  const log = useQuery({
    queryKey: ['activity', kind, when, page],
    queryFn: () => fetchActivity({ ...toFilters(kind, when), page, limit: PAGE_SIZE }),
    placeholderData: keepPreviousData,
  });
  const alerts = useQuery({ queryKey: ['activity', 'alerts'], queryFn: fetchActivityAlerts });

  function setFilters(changes: Record<string, string | null>) {
    setPage(1);
    update(changes);
  }
  const clear = () => setFilters({ kind: null, when: null, security: null });

  async function exportLog() {
    setExporting(true);
    try {
      await downloadActivityCsv(toFilters(kind, when));
    } catch {
      // Already surfaced by the api interceptor's toast.
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="space-y-5">
      {alerts.data && alerts.data.total > 0 && <FailedSignIns alerts={alerts.data} isAdmin={isAdmin} />}

      <div data-card="" className="flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-card p-3">
        <label className={LABELLED_SELECT}>
          <span className="text-muted-foreground">Kind</span>
          <select
            aria-label="Kind"
            value={kind ?? 'all'}
            disabled={securityOnly}
            onChange={(e) => setFilters({ kind: e.target.value === 'all' ? null : e.target.value })}
            className={SELECT}
          >
            <option value="all">Everything</option>
            {KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
          </select>
        </label>
        <label className={LABELLED_SELECT}>
          <span className="text-muted-foreground">When</span>
          <select
            aria-label="When"
            value={when}
            onChange={(e) => setFilters({ when: e.target.value === DEFAULT_WHEN ? null : e.target.value })}
            className={SELECT}
          >
            {(Object.keys(WHEN) as When[]).map((w) => <option key={w} value={w}>{WHEN[w]}</option>)}
          </select>
        </label>
        <label className="flex h-11 cursor-pointer items-center gap-2 rounded-xl border border-border bg-card px-3.5 text-sm font-semibold">
          <input
            type="checkbox"
            checked={securityOnly}
            onChange={(e) => setFilters({ security: e.target.checked ? '1' : null })}
            className="h-4 w-4 accent-primary"
          />
          Security only
        </label>
        <button
          type="button"
          onClick={clear}
          disabled={!active}
          className="px-2 text-sm font-semibold text-primary-text hover:underline disabled:cursor-default disabled:text-muted-foreground disabled:no-underline"
        >
          Clear
        </button>
        <Button variant="outline" className="ml-auto h-11 rounded-xl" disabled={exporting} onClick={exportLog}>
          <Download className="mr-2 h-4 w-4" aria-hidden="true" />
          {exporting ? 'Exporting…' : 'Export log'}
        </Button>
      </div>

      <section data-card="" aria-labelledby={titleId} className="min-w-0 rounded-3xl border border-border bg-card p-5 sm:p-7">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h2 id={titleId} className="card-title">Activity</h2>
          <p className="text-xs text-muted-foreground">
            {isAdmin
              ? 'Only admins see everyone’s activity · Members see their own'
              : 'You see what you did and what was done to your account'}
          </p>
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          Kept for good: it is how deleted records are recovered. Amounts here follow Hide amounts; the export has them in full.
          {/* Rate-limited attempts are refused before they reach a password check. */}
          {' '}Sign-in attempts refused for coming too fast are not listed.
        </p>

        {log.isPending ? (
          <div className="py-10"><LoadingSpinner /></div>
        ) : log.isError ? (
          <p role="alert" className="py-10 text-center text-sm text-danger-ink">Couldn’t load the activity log. Try again in a moment.</p>
        ) : log.data.rows.length === 0 ? (
          <div className="py-10 text-center">
            {active ? (
              <>
                <p className="font-medium">Nothing matches these filters.</p>
                <Button variant="outline" className="mt-3" onClick={clear}>Clear filters</Button>
              </>
            ) : (
              <p className="font-medium">No activity yet.</p>
            )}
          </div>
        ) : (
          <>
            <div className="mt-4 overflow-x-auto">
              <table aria-labelledby={titleId} className="w-full min-w-[720px] text-sm">
                <thead>
                  <tr className="border-b border-border text-xs text-muted-foreground">
                    <th scope="col" className="py-2 pr-3 text-left font-semibold">When</th>
                    <th scope="col" className="py-2 pr-3 text-left font-semibold">Who</th>
                    <th scope="col" className="py-2 pr-3 text-left font-semibold">What happened</th>
                    <th scope="col" className="py-2 pr-3 text-left font-semibold">From</th>
                    <th scope="col" className="py-2 text-left font-semibold">Kind</th>
                  </tr>
                </thead>
                <tbody>
                  {log.data.rows.map((e) => <ActivityRow key={e.id} entry={e} />)}
                </tbody>
              </table>
            </div>
            <div className="mt-3">
              <TablePagination page={page} pageSize={PAGE_SIZE} total={log.data.total} onPageChange={setPage} />
            </div>
          </>
        )}
      </section>
    </div>
  );
}

function ActivityRow({ entry: e }: { entry: ActivityEntry }) {
  const automatic = e.kind === 'AUTOMATIC';
  const from = [e.device ?? (automatic ? 'Server' : null), e.ipPrefix].filter(Boolean).join(' · ');
  return (
    <tr className="border-b border-border align-top last:border-0">
      <td className="whitespace-nowrap py-3 pr-3 tabular-nums text-muted-foreground">{formatDateTime(e.at)}</td>
      <td className="py-3 pr-3">
        {e.who ? (
          <span className="flex items-center gap-2">
            <MemberAvatar name={e.who.name} color={e.who.colorTag} className="h-7 w-7 text-[11px]" />
            <span>{e.who.name}</span>
          </span>
        ) : (
          <span className="text-muted-foreground">{automatic ? 'System' : '—'}</span>
        )}
      </td>
      <td className="py-3 pr-3">{describeActivity(e)}</td>
      <td className="py-3 pr-3 text-muted-foreground">{from || '—'}</td>
      <td className="py-3">
        <span className={e.kind === 'SECURITY'
          ? 'rounded-full bg-danger/[0.11] px-2.5 py-1 text-xs font-semibold text-danger-ink'
          : 'rounded-full bg-track px-2.5 py-1 text-xs font-semibold'}
        >
          {KIND_LABEL[e.kind as ActivityKind] ?? e.kind}
        </span>
      </td>
    </tr>
  );
}

/** The week's failed sign-ins, by account. Alert only: nothing is ever locked. */
function FailedSignIns({ alerts, isAdmin }: { alerts: { total: number; accounts: { userId: string | null; name: string | null; count: number; lastAt: string }[] }; isAdmin: boolean }) {
  const titleId = useId();
  const heading = `${alerts.total} failed sign-in${alerts.total === 1 ? '' : 's'} in the last 7 days`;
  return (
    <section aria-labelledby={titleId} className="flex gap-3 rounded-2xl border border-danger/30 bg-danger/[0.06] p-4 text-sm">
      <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-danger-ink" aria-hidden="true" />
      <div className="min-w-0 space-y-1">
        <h2 id={titleId} className="font-semibold text-danger-ink">{heading}</h2>
        <ul className="space-y-0.5">
          {alerts.accounts.map((a) => (
            <li key={a.userId ?? 'unknown'}>
              {a.count} for {a.name ? `${a.name}’s account` : a.userId ? 'a removed account' : 'an account that does not exist'}, last on {formatDateTime(a.lastAt)}
            </li>
          ))}
        </ul>
        <p className="text-muted-foreground">
          Nobody is locked out.{' '}
          {isAdmin
            ? 'If these weren’t the account’s owner, change that password.'
            : 'If this wasn’t you, change your password in My settings.'}
        </p>
      </div>
    </section>
  );
}
