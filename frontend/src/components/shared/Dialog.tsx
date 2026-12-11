import { useEffect, useId, useRef, type FormEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * The one modal shell every "add / record" board opens in: a 26px title and subtitle
 * over a border, the body, then a footer of actions with an optional left-hand link.
 *
 * Escape, the backdrop and the close button close it. Focus moves into it on open (to a
 * `data-autofocus` field if there is one), Tab
 * stays inside it, and focus goes back to whatever opened it on close.
 *
 * Given `onSubmit`, the body and footer sit in one <form>, so a submit button in the
 * footer submits the fields above it.
 *
 * It renders on document.body, not where it is used: a page's `space-y-*` would give a
 * fixed overlay a top margin, and a transformed ancestor would become its frame.
 */
export function Dialog({
  title, subtitle, onClose, children, footer, footerStart, onSubmit, size = 'lg', className,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  footerStart?: ReactNode;
  onSubmit?: (e: FormEvent<HTMLFormElement>) => void;
  size?: 'md' | 'lg';
  className?: string;
}) {
  const titleId = useId();
  const panel = useRef<HTMLDivElement>(null);
  // The latest onClose without re-running the effects: callers pass inline arrows.
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const root = panel.current!;
    const items = () => Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE));
    // A field marked data-autofocus, else the first field — not the close button that
    // comes first in the DOM.
    const first = root.querySelector<HTMLElement>('[data-autofocus]')
      ?? items().find((el) => el.getAttribute('aria-label') !== 'Close') ?? items()[0];
    first?.focus();

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { close.current(); return; }
      if (e.key !== 'Tab') return;
      const all = items();
      const head = all[0];
      const tail = all[all.length - 1];
      if (e.shiftKey && document.activeElement === head) { e.preventDefault(); tail.focus(); }
      else if (!e.shiftKey && document.activeElement === tail) { e.preventDefault(); head.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      opener?.focus?.();
    };
  }, []);

  const body = (
    <>
      <div className="flex flex-col gap-[18px] px-5 py-6 sm:px-7">{children}</div>
      {(footer || footerStart) && (
        <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-border px-5 py-[18px] sm:px-7">
          {footerStart && <div className="mr-auto text-sm">{footerStart}</div>}
          {footer}
        </div>
      )}
    </>
  );

  return createPortal(
    <div
      data-testid="dialog-backdrop"
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/45 p-4 backdrop-blur-[2px] sm:p-6 md:pt-12"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={cn(
          'flex w-full flex-col rounded-[28px] border border-border bg-card shadow-popover',
          size === 'md' ? 'max-w-[640px]' : 'max-w-[760px]',
          className,
        )}
      >
        <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-5 sm:px-7 sm:py-6">
          <div className="flex min-w-0 flex-col gap-0.5">
            <h2 id={titleId} className="font-display text-[26px] font-semibold tracking-[-0.02em]">{title}</h2>
            {subtitle && <p className="text-[13px] text-muted-foreground">{subtitle}</p>}
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="flex h-11 w-11 flex-none items-center justify-center rounded-xl text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
        {onSubmit ? <form onSubmit={onSubmit} noValidate>{body}</form> : body}
      </div>
    </div>,
    document.body,
  );
}
