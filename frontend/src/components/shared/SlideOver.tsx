import { useId, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useModal } from '@/hooks/useModal';

/**
 * A panel that slides in from the right (a transaction's detail), as in the mock: up to
 * 520px wide, full width on phones, its body scrolling under a fixed title and footer.
 * Modal like Dialog: Escape and the backdrop close it, Tab stays inside, the page behind
 * stops scrolling, and focus goes back to the row that opened it.
 */
export function SlideOver({ title, sub, onClose, children, footer }: {
  title: ReactNode;
  sub?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const titleId = useId();
  const panel = useModal<HTMLElement>(onClose);

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-end sm:items-stretch">
      <div
        data-testid="slideover-backdrop"
        aria-hidden="true"
        className="absolute inset-0 animate-fade bg-overlay/35 backdrop-blur-[5px]"
        onClick={onClose}
      />
      <aside
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="relative flex max-h-[94dvh] w-full animate-lift-sheet flex-col overflow-hidden rounded-t-[20px] border-t border-border bg-card shadow-dialog sm:h-dvh sm:max-h-dvh sm:max-w-[540px] sm:animate-slide sm:rounded-l-[20px] sm:rounded-tr-none sm:border-l sm:border-t-0"
        style={{ paddingTop: 'env(safe-area-inset-top, 0px)' }}
      >
        <div className="flex items-start justify-between gap-4 border-b border-border bg-card/95 px-5 py-4 backdrop-blur-sm sm:px-6">
          <div className="min-w-0">
            <h2 id={titleId} className="truncate font-display text-[21px] font-semibold tracking-[-0.02em]">{title}</h2>
            {sub && <p className="mt-0.5 text-[13px] text-muted-foreground">{sub}</p>}
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="flex h-11 w-11 flex-none items-center justify-center rounded-xl text-muted-foreground hover:bg-accent hover:text-primary-text sm:h-10 sm:w-10"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-5 sm:px-6">{children}</div>
        {footer && (
          <div
            className="flex justify-end gap-2 border-t border-border bg-card/95 px-5 pt-4 backdrop-blur-sm sm:px-6"
            style={{ paddingBottom: 'max(16px, env(safe-area-inset-bottom, 0px))' }}
          >
            {footer}
          </div>
        )}
      </aside>
    </div>,
    document.body,
  );
}
