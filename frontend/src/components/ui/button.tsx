import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-xl text-[14px] font-semibold transition-colors disabled:pointer-events-none disabled:opacity-45 select-none',
  {
    variants: {
      variant: {
        default:
          'bg-primary text-primary-foreground shadow-[0_1px_2px_rgba(23,47,99,0.18)] hover:bg-primary-hover active:translate-y-[0.5px]',
        destructive:
          'bg-destructive text-destructive-foreground hover:bg-destructive/90 active:translate-y-[0.5px]',
        outline:
          'border border-border bg-card text-foreground hover:border-primary/40 hover:bg-accent/60',
        secondary:
          'border border-border bg-card text-foreground hover:border-primary/40 hover:bg-accent/60',
        ghost:
          'text-muted-foreground hover:bg-accent/70 hover:text-foreground',
        link:
          'text-primary-text underline-offset-4 hover:text-primary-hover hover:underline p-0 h-auto',
      },
      size: {
        default: 'h-11 px-4 sm:h-10',
        sm: 'h-9 rounded-lg px-3 text-[13px]',
        lg: 'h-11 px-5',
        icon: 'h-11 w-11 sm:h-10 sm:w-10',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : 'button';
    return (
      <Comp className={cn(buttonVariants({ variant, size, className }))} ref={ref} {...props} />
    );
  },
);
Button.displayName = 'Button';

/** A square icon-only button with a border (header tools, row menus). `label` names it. */
const IconButton = React.forwardRef<HTMLButtonElement, React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string }>(
  ({ label, className, type = 'button', ...props }, ref) => (
    <button
      ref={ref}
      type={type}
      aria-label={label}
      title={label}
      className={cn(
        'relative inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-border bg-card/90 text-muted-foreground shadow-[0_1px_2px_rgba(32,62,118,0.04)] transition-colors hover:border-primary/30 hover:bg-accent hover:text-primary-text disabled:pointer-events-none disabled:opacity-45 sm:h-10 sm:w-10',
        className,
      )}
      {...props}
    />
  ),
);
IconButton.displayName = 'IconButton';

/** The compact 36px button used inside cards ("Edit", "Record payment"). `tone="brand"` tints it. */
const SmallButton = React.forwardRef<HTMLButtonElement, React.ButtonHTMLAttributes<HTMLButtonElement> & { tone?: 'brand' }>(
  ({ tone, className, type = 'button', ...props }, ref) => (
    <button
      ref={ref}
      type={type}
      className={cn(
        'inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-[13px] font-semibold transition-colors disabled:pointer-events-none disabled:opacity-45',
        tone === 'brand'
          ? 'border-primary/30 bg-primary/10 text-primary-text hover:bg-primary/15'
          : 'border-border bg-card text-foreground hover:bg-muted',
        className,
      )}
      {...props}
    />
  ),
);
SmallButton.displayName = 'SmallButton';

/** Classes for a card's text link ("Monthly report", "View all"). Use on a router Link or a button. */
const textLinkClass = 'shrink-0 rounded-md text-[13.5px] font-semibold text-primary-text underline-offset-4 hover:underline';

export { Button, buttonVariants, IconButton, SmallButton, textLinkClass };
