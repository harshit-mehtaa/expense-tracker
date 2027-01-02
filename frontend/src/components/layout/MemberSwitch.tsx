import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useAuth } from '@/contexts/AuthContext';
import { useMemberSelector } from '@/hooks/useMemberSelector';
import { useOutsideDismiss } from '@/hooks/useOutsideDismiss';
import { AvatarStack, MemberAvatar } from '@/components/shared/MemberAvatar';

const EVERYONE = 'Everyone';

/**
 * The sidebar's "Showing" switch: whose money every page shows, the whole family or one
 * member. Replaces the per-page member chips.
 *
 * An admin gets a button that opens a listbox. A member can only ever see their own data
 * plus what is shared with them, so for them it is a plain label, not a control.
 */
export function MemberSwitch() {
  const { user } = useAuth();
  const { isAdmin, viewUserId, setViewUserId, members, isMembersError } = useMemberSelector();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listId = useId();
  useOutsideDismiss(rootRef, open, () => setOpen(false));

  const shell =
    'flex h-10 w-full items-center gap-2 rounded-xl border border-border/90 bg-card/85 px-2.5 text-left text-[12.5px] text-foreground shadow-[0_1px_3px_rgba(32,62,118,0.05)]';

  if (!isAdmin) {
    return (
      <div className={shell}>
        {user && <MemberAvatar name={user.name} color={user.colorTag} className="h-6 w-6 text-[10px]" />}
        <Label value="Mine + shared" />
      </div>
    );
  }

  const selected = members.find((m) => m.id === viewUserId);
  const options = [{ id: undefined as string | undefined, name: EVERYONE }, ...members.map((m) => ({ id: m.id as string | undefined, name: m.name }))];

  const choose = (id: string | undefined) => {
    setViewUserId(id);
    setOpen(false);
    buttonRef.current?.focus();
  };

  const onListKey = (e: KeyboardEvent<HTMLUListElement>) => {
    const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[role="option"]'));
    const at = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = e.key === 'ArrowDown' ? Math.min(at + 1, items.length - 1) : Math.max(at - 1, 0);
      items[next]?.focus();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
      buttonRef.current?.focus();
    }
  };

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-label="Whose money to show"
        onClick={() => setOpen((o) => !o)}
        className={cn(shell, 'transition-colors hover:bg-muted')}
      >
        {selected
          ? <MemberAvatar name={selected.name} color={selected.colorTag} className="h-6 w-6 text-[10px]" />
          : <AvatarStack members={members.map((m) => ({ name: m.name, color: m.colorTag }))} className="h-[22px] w-[22px] text-[10px]" />}
        <Label value={selected?.name ?? EVERYONE} />
        <ChevronDown className={cn('h-[17px] w-[17px] shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')} strokeWidth={1.8} aria-hidden="true" />
      </button>

      {open && (
        <ul
          id={listId}
          role="listbox"
          aria-label="Whose money to show"
          onKeyDown={onListKey}
          className="absolute inset-x-0 top-[calc(100%+6px)] z-50 animate-pop rounded-2xl border border-border bg-card p-1.5 shadow-pop"
        >
          {isMembersError && <li className="px-3 py-2 text-xs text-destructive">Could not load members</li>}
          {options.map((o) => {
            const isSelected = o.id === viewUserId;
            return (
              <li
                key={o.id ?? 'everyone'}
                role="option"
                aria-label={o.name}
                aria-selected={isSelected}
                tabIndex={-1}
                ref={(el) => { if (el && isSelected) el.focus(); }}
                onClick={() => choose(o.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    choose(o.id);
                  }
                }}
                className={cn(
                  'flex cursor-pointer items-center gap-3 rounded-xl px-2.5 py-2 outline-none transition-colors hover:bg-muted focus-visible:bg-muted',
                )}
              >
                {o.id ? (
                  <MemberAvatar name={o.name} color={members.find((m) => m.id === o.id)?.colorTag} className="h-[26px] w-[26px] text-[11px]" />
                ) : (
                  <AvatarStack members={members.map((m) => ({ name: m.name, color: m.colorTag }))} className="h-[22px] w-[22px] text-[10px]" />
                )}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14px] font-medium">{o.name}</span>
                  {!o.id && <span className="block text-[12px] text-muted-foreground">Whole family</span>}
                </span>
                {isSelected && <Check className="h-[17px] w-[17px] text-primary-text" strokeWidth={2.2} aria-hidden="true" />}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function Label({ value }: { value: string }) {
  return (
    <span className="min-w-0 flex-1 truncate">
      <span className="text-muted-foreground">Showing: </span>
      <span className="font-semibold text-foreground">{value}</span>
    </span>
  );
}
