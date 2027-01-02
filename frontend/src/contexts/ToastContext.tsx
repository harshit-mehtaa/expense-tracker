import React, { createContext, useContext, useEffect, useReducer } from 'react';
import * as Toast from '@radix-ui/react-toast';
import { AlertTriangle, Check, X } from 'lucide-react';

export type ToastVariant = 'default' | 'success' | 'error' | 'warning';

interface ToastItem {
  id: string;
  title: string;
  description?: string;
  variant: ToastVariant;
}

interface ToastState {
  toasts: ToastItem[];
}

type ToastAction =
  | { type: 'ADD'; toast: ToastItem }
  | { type: 'REMOVE'; id: string };

function toastReducer(state: ToastState, action: ToastAction): ToastState {
  switch (action.type) {
    case 'ADD':
      // Cap at 5 simultaneous toasts
      return { toasts: [...state.toasts.slice(-4), action.toast] };
    case 'REMOVE':
      return { toasts: state.toasts.filter((t) => t.id !== action.id) };
    default:
      return state;
  }
}

interface ToastContextValue {
  toast: (opts: { title: string; description?: string; variant?: ToastVariant }) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

// The mock's toast: a dark pill at the bottom centre with a coloured mark for its kind.
// The pill inverts the theme (foreground on background), so it reads in light and dark.
const VARIANT_ICON: Record<ToastVariant, React.ReactNode> = {
  default: <Check className="h-[18px] w-[18px] shrink-0 text-success" strokeWidth={2.4} aria-hidden="true" />,
  success: <Check className="h-[18px] w-[18px] shrink-0 text-success" strokeWidth={2.4} aria-hidden="true" />,
  error: <AlertTriangle className="h-[18px] w-[18px] shrink-0 text-danger" aria-hidden="true" />,
  warning: <AlertTriangle className="h-[18px] w-[18px] shrink-0 text-caution" aria-hidden="true" />,
};

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [state, dispatch] = useReducer(toastReducer, { toasts: [] });

  const toast = ({
    title,
    description,
    variant = 'default',
  }: {
    title: string;
    description?: string;
    variant?: ToastVariant;
  }) => {
    const id = `${Date.now()}-${Math.random()}`;
    dispatch({ type: 'ADD', toast: { id, title, description, variant } });
  };

  // Listen for api:error custom events dispatched by the Axios interceptor / queryClient
  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<{ message?: string; code?: string }>).detail;
      const message = detail?.message ?? 'Something went wrong. Please try again.';
      toast({ title: 'Error', description: message, variant: 'error' });
    };
    window.addEventListener('api:error', handler);
    return () => window.removeEventListener('api:error', handler);
  }, []);

  return (
    <ToastContext.Provider value={{ toast }}>
      <Toast.Provider swipeDirection="down" duration={3200}>
        {children}

        {state.toasts.map((t) => (
          <Toast.Root
            key={t.id}
            // Errors stay up longer: they usually need reading.
            duration={t.variant === 'error' ? 6000 : undefined}
            data-variant={t.variant}
            className="sig-navy pointer-events-auto flex w-full max-w-[520px] animate-pop items-start gap-2.5 rounded-[12px] border border-navy-border px-4 py-3 text-[14px] font-medium shadow-pop"
            onOpenChange={(open) => {
              if (!open) dispatch({ type: 'REMOVE', id: t.id });
            }}
            defaultOpen
          >
            {VARIANT_ICON[t.variant]}
            <div className="min-w-0 flex-1">
              <Toast.Title>{t.title}</Toast.Title>
              {t.description && (
                <Toast.Description className="mt-0.5 text-[13px] font-normal opacity-80">
                  {t.description}
                </Toast.Description>
              )}
            </div>
            <Toast.Close aria-label="Dismiss" className="-mr-1 shrink-0 rounded-md p-0.5 opacity-70 hover:opacity-100">
              <X className="h-4 w-4" aria-hidden="true" />
            </Toast.Close>
          </Toast.Root>
        ))}

        {/* Above the phone tab bar below lg; 24px from the bottom on desktop. */}
        <Toast.Viewport className="pointer-events-none fixed inset-x-0 bottom-[calc(96px+env(safe-area-inset-bottom,0px))] z-[60] flex flex-col items-center gap-2 px-4 outline-none lg:bottom-[calc(24px+env(safe-area-inset-bottom,0px))]" />
      </Toast.Provider>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used inside ToastProvider');
  return ctx;
}
