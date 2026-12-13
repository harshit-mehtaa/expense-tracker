import { useEffect, useRef, useState, type ReactNode } from 'react';

// Elements Tab can reach. tabindex="-1" takes any of them out of the Tab order.
const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]',
].map((s) => `${s}:not([tabindex="-1"])`).join(', ');

interface Layer {
  root: HTMLElement;
  close: () => void;
}

/**
 * The open modals, bottom to top. Only the top one answers Escape and keeps Tab inside it,
 * so a confirm opened over an edit dialog, or the command palette over anything, closes one
 * layer at a time.
 */
const layers: Layer[] = [];

function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE));
}

// One listener for every modal, on window in the bubble phase: it runs after anything inside
// the modal has had the key. A Radix menu or select open in the modal closes on Escape and
// marks the event handled (defaultPrevented); then the modal must stay open.
function onKeyDown(e: KeyboardEvent) {
  const top = layers[layers.length - 1];
  if (!top || e.defaultPrevented) return;

  if (e.key === 'Escape') {
    // An input method uses Escape to cancel what it is composing; that is not a close.
    if (e.isComposing) return;
    e.preventDefault();
    top.close();
    return;
  }
  if (e.key !== 'Tab') return;

  const all = focusables(top.root);
  const head = all[0];
  const tail = all[all.length - 1];
  const active = document.activeElement;
  if (!head) {
    e.preventDefault();
  } else if (!top.root.contains(active)) {
    e.preventDefault();
    (e.shiftKey ? tail : head).focus();
  } else if (e.shiftKey && active === head) {
    e.preventDefault();
    tail.focus();
  } else if (!e.shiftKey && active === tail) {
    e.preventDefault();
    head.focus();
  }
}

// The page scrolls as a whole (document scroll), so an open modal must stop the page under
// it from scrolling. One lock for the whole stack: taken by the first layer, released by
// the last, restoring whatever overflow the body had. (No scrollbar-gutter: a reserved
// gutter shows as a pale strip beside the dark backdrop; the mock accepts the small shift.)
let savedOverflow: string | null = null;

function lockScroll() {
  savedOverflow = document.body.style.overflow;
  document.body.style.overflow = 'hidden';
}

function unlockScroll() {
  document.body.style.overflow = savedOverflow ?? '';
  savedOverflow = null;
}

function add(layer: Layer) {
  if (layers.length === 0) {
    window.addEventListener('keydown', onKeyDown);
    lockScroll();
  }
  // React runs a child's effects before its parent's, so a modal rendered inside another in
  // the same commit registers first. Put the outer one beneath any it contains.
  const inner = layers.findIndex((l) => layer.root.contains(l.root));
  if (inner === -1) layers.push(layer);
  else layers.splice(inner, 0, layer);
}

function remove(layer: Layer) {
  const i = layers.indexOf(layer);
  if (i !== -1) layers.splice(i, 1);
  if (layers.length === 0) {
    window.removeEventListener('keydown', onKeyDown);
    unlockScroll();
  }
}

/**
 * Modal behaviour for the element the returned ref is put on, while it is mounted: focus
 * moves in (to a `data-autofocus` field, else the first field rather than the close button,
 * unless something inside already took focus), Escape calls `onClose`, Tab stays inside,
 * the page behind stops scrolling, and focus goes back to whatever opened it on close.
 */
export function useModal<T extends HTMLElement = HTMLDivElement>(onClose: () => void) {
  const ref = useRef<T>(null);
  // The latest onClose without re-running the effect: callers pass inline arrows.
  const close = useRef(onClose);
  close.current = onClose;
  // Whatever had focus when the modal first rendered. Read during render, not in the effect:
  // by the time effects run, a field inside with autoFocus has already taken focus, and the
  // modal would record its own field as the thing to return to.
  const [opener] = useState(() => document.activeElement as HTMLElement | null);

  useEffect(() => {
    const root = ref.current!;
    const layer: Layer = { root, close: () => close.current() };
    add(layer);

    if (!root.contains(document.activeElement)) {
      const all = focusables(root);
      const first = root.querySelector<HTMLElement>('[data-autofocus]')
        ?? all.find((el) => el.getAttribute('aria-label') !== 'Close') ?? all[0];
      first?.focus();
    }

    return () => {
      remove(layer);
      if (opener?.isConnected) opener.focus();
    };
  }, [opener]);

  return ref;
}

/**
 * Wraps a hand-built overlay (backdrop plus role="dialog" panel) in modal behaviour. It
 * renders a `display: contents` element, so the overlay's layout is unchanged, and it is
 * mounted exactly as long as the overlay is, so `{open && <ModalScope>…</ModalScope>}`
 * works as-is.
 */
export function ModalScope({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const ref = useModal(onClose);
  return <div ref={ref} className="contents">{children}</div>;
}
