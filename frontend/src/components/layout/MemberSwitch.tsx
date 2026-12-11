import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useAuth } from '@/contexts/AuthContext';
import { useMemberSelector } from '@/hooks/useMemberSelector';
import { useOutsideDismiss } from '@/hooks/useOutsideDismiss';
import { MemberAvatar } from '@/components/shared/MemberAvatar';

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
    'flex min-h-12 w-full items-center gap-2.5 rounded-xl border border-border-strong bg-background px-2.5 py-1.5 text-left text-sm text-foreground';

  if (!isAdmin) {
    return (
      <div className={shell}>
        {user && <MemberAvatar name={user.name} color={user.colorTag} className="h-[26px] w-[26px] text-[10px]" />}
        <Label value="Mine + shared" />
      </div>
    );
  }

  const selected = members.find((m) => m.id === viewUserId);
  const shown = selected ? [selected] : members;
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
        className={cn(shell, 'transition-colors hover:border-foreground/40')}
      >
        <span className="flex">
          {shown.map((m, i) => (
            <MemberAvatar
              key={m.id}
              name={m.name}
              color={m.colorTag}
              className={cn('h-[26px] w-[26px] text-[10px] ring-2 ring-background', i > 0 && '-ml-2')}
            />
          ))}
        </span>
        <Label value={selected?.name ?? EVERYONE} />
        <ChevronDown className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
      </button>

      {open && (
        <ul
          id={listId}
          role="listbox"
          aria-label="Whose money to show"
          onKeyDown={onListKey}
          className="absolute inset-x-0 top-full z-30 mt-1.5 rounded-xl border border-border bg-card p-1 shadow-lg"
        >
          {isMembersError && <li className="px-3 py-2 text-xs text-destructive">Could not load members</li>}
          {options.map((o) => {
            const isSelected = o.id === viewUserId;
            return (
              <li
                key={o.id ?? 'everyone'}
                role="option"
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
                  'flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm outline-none hover:bg-muted focus-visible:bg-muted',
                  isSelected ? 'font-bold' : 'font-medium',
                )}
              >
                {o.id ? (
                  <MemberAvatar name={o.name} color={members.find((m) => m.id === o.id)?.colorTag} className="h-6 w-6 text-[10px]" />
                ) : (
                  <span className="h-6 w-6" aria-hidden="true" />
                )}
                <span className="flex-1">{o.name}</span>
                {isSelected && <Check className="h-4 w-4 text-primary-text" aria-hidden="true" />}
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
    <span className="flex min-w-0 flex-1 flex-col leading-tight">
      <span className="text-[11px] text-muted-foreground">Showing</span>
      <span className="truncate font-bold">{value}</span>
    </span>
  );
}
