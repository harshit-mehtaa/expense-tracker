import { describe, it, expect, vi } from 'vitest';
import { useState } from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { ModalScope } from '@/hooks/useModal';

function Layer({ name, onClose, children }: { name: string; onClose: () => void; children?: React.ReactNode }) {
  return (
    <ModalScope onClose={onClose}>
      <div role="dialog" aria-label={name}>
        <button type="button" aria-label="Close">x</button>
        <input aria-label={`${name} first`} />
        <input aria-label={`${name} last`} />
        {children}
      </div>
    </ModalScope>
  );
}

const tab = (shiftKey = false) => fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Tab', shiftKey });
const escape = () => fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });

describe('useModal / ModalScope', () => {
  it('focuses the first field, not the close button, when it opens', () => {
    render(<Layer name="A" onClose={() => {}} />);
    expect(screen.getByLabelText('A first')).toHaveFocus();
  });

  it('prefers a field marked data-autofocus', () => {
    render(<ModalScope onClose={() => {}}><div><input aria-label="one" /><input aria-label="two" data-autofocus /></div></ModalScope>);
    expect(screen.getByLabelText('two')).toHaveFocus();
  });

  it('leaves focus alone when the content already focused itself (autoFocus)', () => {
    render(<ModalScope onClose={() => {}}><div><input aria-label="one" /><input aria-label="two" autoFocus /></div></ModalScope>);
    expect(screen.getByLabelText('two')).toHaveFocus();
  });

  it('closes on Escape', () => {
    const onClose = vi.fn();
    render(<Layer name="A" onClose={onClose} />);
    escape();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('keeps Tab inside: forward from the last wraps to the first, back from the first to the last', () => {
    render(<Layer name="A" onClose={() => {}} />);
    screen.getByLabelText('A last').focus();
    tab();
    expect(screen.getByLabelText('Close')).toHaveFocus();
    tab(true);
    expect(screen.getByLabelText('A last')).toHaveFocus();
  });

  it('pulls focus back in when it has escaped the modal', () => {
    render(<><button type="button">outside</button><Layer name="A" onClose={() => {}} /></>);
    screen.getByText('outside').focus();
    tab();
    expect(screen.getByLabelText('Close')).toHaveFocus();
  });

  it('Shift+Tab from outside lands on the last field', () => {
    render(<><button type="button">outside</button><Layer name="A" onClose={() => {}} /></>);
    screen.getByText('outside').focus();
    tab(true);
    expect(screen.getByLabelText('A last')).toHaveFocus();
  });

  it('lets Tab move normally between fields in the middle', () => {
    render(<Layer name="A" onClose={() => {}} />);
    const event = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    screen.getByLabelText('A first').dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });

  it('gives focus back to whatever opened it when it closes', () => {
    function Page() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>open</button>
          {open && <Layer name="A" onClose={() => setOpen(false)} />}
        </>
      );
    }
    render(<Page />);
    const opener = screen.getByText('open');
    opener.focus();
    fireEvent.click(opener);
    expect(screen.getByLabelText('A first')).toHaveFocus();
    escape();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(opener).toHaveFocus();
  });

  it('gives focus back to the opener even when a field inside takes focus with autoFocus', () => {
    // autoFocus runs during the commit, before the hook's effect: the opener has to be
    // recorded while rendering, or the hook records its own field and focus ends on <body>.
    function Page() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>open</button>
          {open && (
            <ModalScope onClose={() => setOpen(false)}>
              <div role="dialog"><input aria-label="search" autoFocus /></div>
            </ModalScope>
          )}
        </>
      );
    }
    render(<Page />);
    const opener = screen.getByText('open');
    opener.focus();
    fireEvent.click(opener);
    expect(screen.getByLabelText('search')).toHaveFocus();
    escape();
    expect(opener).toHaveFocus();
  });

  it('leaves Escape alone while an input method is composing text', () => {
    const onClose = vi.fn();
    render(<Layer name="A" onClose={onClose} />);
    fireEvent.keyDown(screen.getByLabelText('A first'), { key: 'Escape', isComposing: true });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('with two open, Escape and Tab belong to the top one only', () => {
    const outer = vi.fn();
    const inner = vi.fn();
    render(<Layer name="A" onClose={outer}><Layer name="B" onClose={inner} /></Layer>);
    expect(screen.getByLabelText('B first')).toHaveFocus();
    screen.getByLabelText('B last').focus();
    tab();
    expect(within('B', 'Close')).toHaveFocus();
    escape();
    expect(inner).toHaveBeenCalledOnce();
    expect(outer).not.toHaveBeenCalled();
  });

  it('hands Escape back to the one below once the top one has closed', () => {
    const outer = vi.fn();
    function Page() {
      const [inner, setInner] = useState(true);
      return <Layer name="A" onClose={outer}>{inner && <Layer name="B" onClose={() => setInner(false)} />}</Layer>;
    }
    render(<Page />);
    escape();
    expect(screen.queryByRole('dialog', { name: 'B' })).toBeNull();
    expect(outer).not.toHaveBeenCalled();
    escape();
    expect(outer).toHaveBeenCalledOnce();
  });

  it('leaves Escape to an open Radix menu inside it: the menu closes, the modal stays', async () => {
    const onClose = vi.fn();
    render(
      <Layer name="A" onClose={onClose}>
        <DropdownMenu.Root defaultOpen>
          <DropdownMenu.Trigger>menu</DropdownMenu.Trigger>
          <DropdownMenu.Portal><DropdownMenu.Content><DropdownMenu.Item>item</DropdownMenu.Item></DropdownMenu.Content></DropdownMenu.Portal>
        </DropdownMenu.Root>
      </Layer>,
    );
    expect(screen.getByRole('menu')).toBeInTheDocument();
    await act(async () => { fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' }); });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('ignores keys once nothing is open', () => {
    const onClose = vi.fn();
    const { unmount } = render(<Layer name="A" onClose={onClose} />);
    unmount();
    escape();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('swallows Tab when nothing inside can take focus, so focus cannot leave', () => {
    render(<><button type="button">outside</button><ModalScope onClose={() => {}}><div role="dialog" aria-label="empty">busy</div></ModalScope></>);
    const outside = screen.getByText('outside');
    outside.focus();
    const event = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    outside.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  it('does nothing on other keys', () => {
    const onClose = vi.fn();
    render(<Layer name="A" onClose={onClose} />);
    fireEvent.keyDown(screen.getByLabelText('A first'), { key: 'a' });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByLabelText('A first')).toHaveFocus();
  });

  it('uses the latest onClose without re-running (callers pass inline arrows)', () => {
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = render(<Layer name="A" onClose={first} />);
    screen.getByLabelText('A last').focus();
    rerender(<Layer name="A" onClose={second} />);
    expect(screen.getByLabelText('A last')).toHaveFocus();
    escape();
    expect(second).toHaveBeenCalledOnce();
    expect(first).not.toHaveBeenCalled();
  });

  it('stops the page scrolling while any modal is open and restores it after the last one closes', () => {
    document.body.style.overflow = 'auto';
    function Page() {
      const [inner, setInner] = useState(true);
      const [outer, setOuter] = useState(true);
      return (
        <>
          <button type="button" onClick={() => setInner(false)}>close inner</button>
          <button type="button" onClick={() => setOuter(false)}>close outer</button>
          {outer && <Layer name="A" onClose={() => setOuter(false)}>{inner && <Layer name="B" onClose={() => setInner(false)} />}</Layer>}
        </>
      );
    }
    render(<Page />);
    expect(document.body.style.overflow).toBe('hidden');
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'close inner' })); });
    expect(document.body.style.overflow).toBe('hidden');
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'close outer' })); });
    expect(document.body.style.overflow).toBe('auto');
    document.body.style.overflow = '';
  });
});

function within(dialog: string, label: string) {
  return screen.getByRole('dialog', { name: dialog }).querySelector(`[aria-label="${label}"]`) as HTMLElement;
}
