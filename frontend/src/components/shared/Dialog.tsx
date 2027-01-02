import { useId, type FormEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useModal } from '@/hooks/useModal';

const WIDTH = {
  md: 'sm:max-w-[560px]',
  lg: 'sm:max-w-[760px]',
  wide: 'sm:max-w-[940px]',
} as const;

/**
 * The one modal shell every "add / record" form opens in, as in the mock: a 21px title
 * (with an optional line under it) over a border, the body, then a footer of actions with
 * an optional left-hand link. On phones it is a bottom sheet; from sm up a centred panel.
 * The body scrolls inside the panel, so the title and the actions stay in view.
 *
 * `size="wide"` with a `preview` puts the form on the left and a 340px "Live preview"
 * aside on the right (below it on phones), which announces its changes politely.
 *
 * Escape, the backdrop and the close button close it. Focus moves into it on open (to a
 * `data-autofocus` field if there is one), Tab stays inside it, the page behind it stops
 * scrolling, and focus goes back to whatever opened it on close.
 *
 * Given `onSubmit`, the body and footer sit in one <form>, so a submit button in the
 * footer submits the fields above it.
 *
 * It renders on document.body, not where it is used: a page's `space-y-*` would give a
 * fixed overlay a top margin, and a transformed ancestor would become its frame.
 */
export function Dialog({
  title, subtitle, onClose, children, footer, footerStart, onSubmit, size = 'lg', preview, className,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  footerStart?: ReactNode;
  onSubmit?: (e: FormEvent<HTMLFormElement>) => void;
  size?: keyof typeof WIDTH;
  /** The "Live preview" aside, shown beside the form (use with size="wide"). */
  preview?: ReactNode;
  className?: string;
}) {
  const titleId = useId();
  // Focus in, Escape, Tab kept inside, scroll lock, focus back on close: shared with every modal.
  const panel = useModal(onClose);

  const fields = <div className="flex flex-col gap-[18px] p-5 sm:p-6">{children}</div>;
  const body = (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {preview ? (
          <div className="grid md:grid-cols-[minmax(0,1fr)_340px]">
            {fields}
            <aside
              aria-label="Live preview"
              aria-live="polite"
              className="space-y-3 border-t border-border bg-muted/70 p-5 sm:p-6 md:border-l md:border-t-0"
            >
              <p className="text-[13px] font-medium text-muted-foreground">Live preview</p>
              {preview}
            </aside>
          </div>
        ) : fields}
      </div>
      {(footer || footerStart) && (
        <div
          className="flex flex-wrap items-center justify-end gap-2 border-t border-border px-5 pt-4 sm:px-6"
          style={{ paddingBottom: 'max(16px, env(safe-area-inset-bottom, 0px))' }}
        >
          {footerStart && <div className="mr-auto text-sm">{footerStart}</div>}
          {footer}
        </div>
      )}
    </>
  );

  // Ordinary creation/editing forms (onSubmit without a wide side-by-side preview) open as
  // Signature's right-side drawer on desktop and a bottom sheet on phones. Wide preview
  // editors and confirmation dialogs stay centered.
  const isDrawer = Boolean(onSubmit) && size !== 'wide';

  return createPortal(
    <div
      data-testid="dialog-backdrop"
      className={cn(
        'fixed inset-0 z-50 flex animate-fade items-end bg-overlay/35 backdrop-blur-[5px]',
        isDrawer ? 'justify-end sm:items-stretch sm:p-0' : 'justify-center sm:items-center sm:p-6',
      )}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={cn(
          'relative flex max-h-[94dvh] w-full flex-col overflow-hidden rounded-t-[20px] border border-border bg-card shadow-dialog',
          isDrawer
            ? 'animate-lift-sheet sm:h-dvh sm:max-h-dvh sm:animate-slide sm:rounded-l-[20px] sm:rounded-r-none sm:border-y-0 sm:border-r-0'
            : 'animate-lift-sheet sm:max-h-[90dvh] sm:animate-pop sm:rounded-[18px]',
          WIDTH[size],
          className,
        )}
      >
        <div className="flex items-center justify-between gap-4 border-b border-border bg-card/95 px-5 py-4 backdrop-blur-sm sm:px-6">
          <div className="flex min-w-0 flex-col gap-0.5">
            <h2 id={titleId} className="font-display text-[21px] font-semibold tracking-[-0.02em]">{title}</h2>
            {subtitle && <p className="text-[13px] text-muted-foreground">{subtitle}</p>}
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
        {onSubmit ? <form onSubmit={onSubmit} noValidate className="flex min-h-0 flex-1 flex-col">{body}</form> : body}
      </div>
    </div>,
    document.body,
  );
}
