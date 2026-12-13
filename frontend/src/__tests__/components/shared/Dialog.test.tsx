import { describe, it, expect, vi } from 'vitest';
import { useState } from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Dialog } from '@/components/shared/Dialog';
import { Segmented } from '@/components/shared/Segmented';

function Opener({ onSubmit }: { onSubmit?: (e: { preventDefault: () => void }) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>Open</button>
      {open && (
        <Dialog
          title="Add loan"
          subtitle="Only the starred fields are required."
          onClose={() => setOpen(false)}
          onSubmit={onSubmit}
          footerStart={<a href="#x">Import instead</a>}
          footer={<button type="submit">Save</button>}
        >
          <input aria-label="Lender" />
        </Dialog>
      )}
    </>
  );
}

describe('Dialog', () => {
  it('is a labelled modal dialog with title and subtitle', () => {
    render(<Dialog title="Add loan" subtitle="Sub" onClose={() => {}}>body</Dialog>);
    const dialog = screen.getByRole('dialog', { name: 'Add loan' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(screen.getByText('Sub')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Add loan' })).toHaveClass('text-[21px]');
  });

  it('closes on Escape, on the backdrop and on the close button — not on a click inside', async () => {
    const onClose = vi.fn();
    render(<Dialog title="T" onClose={onClose}><p>inside</p></Dialog>);
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(screen.getByText('inside'));
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('dialog-backdrop'));
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it('ignores other keys', () => {
    const onClose = vi.fn();
    render(<Dialog title="T" onClose={onClose}>x</Dialog>);
    fireEvent.keyDown(document, { key: 'Enter' });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('focuses the first field on open and gives focus back to the opener on close', async () => {
    render(<Opener />);
    const opener = screen.getByRole('button', { name: 'Open' });
    await userEvent.click(opener);
    expect(screen.getByLabelText('Lender')).toHaveFocus();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(opener).toHaveFocus();
  });

  it('focuses a field marked data-autofocus first', () => {
    render(<Dialog title="T" onClose={() => {}}><button type="button">Kind</button><input aria-label="Amount" data-autofocus /></Dialog>);
    expect(screen.getByLabelText('Amount')).toHaveFocus();
  });

  it('focuses the close button when there is nothing else to focus', () => {
    render(<Dialog title="T" onClose={() => {}}>text only</Dialog>);
    expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus();
  });

  it('keeps Tab inside: forward from the last wraps to the first, backward from the first to the last', async () => {
    render(<Opener />);
    await userEvent.click(screen.getByRole('button', { name: 'Open' }));
    const save = screen.getByRole('button', { name: 'Save' });
    const close = screen.getByRole('button', { name: 'Close' });
    save.focus();
    await userEvent.tab();
    expect(close).toHaveFocus();
    await userEvent.tab({ shift: true });
    expect(save).toHaveFocus();
    // A Tab from the middle is left to the browser.
    screen.getByLabelText('Lender').focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(screen.getByLabelText('Lender')).toHaveFocus();
  });

  it('renders the footer and its left-hand slot, and wraps body and footer in a form when given onSubmit', async () => {
    const onSubmit = vi.fn((e: { preventDefault: () => void }) => e.preventDefault());
    render(<Opener onSubmit={onSubmit} />);
    await userEvent.click(screen.getByRole('button', { name: 'Open' }));
    expect(screen.getByRole('link', { name: 'Import instead' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('has no form without onSubmit, and the md size is narrower', () => {
    render(<Dialog title="T" size="md" onClose={() => {}}>x</Dialog>);
    expect(screen.getByRole('dialog').closest('form')).toBeNull();
    expect(screen.getByRole('dialog').querySelector('form')).toBeNull();
    expect(screen.getByRole('dialog')).toHaveClass('sm:max-w-[560px]');
  });

  it('renders on document.body, so the opener\'s layout (a space-y margin, a transform) cannot move it', () => {
    const { container } = render(
      <div className="space-y-4"><p>first</p><Dialog title="T" onClose={() => {}}>x</Dialog></div>,
    );
    expect(container).not.toContainElement(screen.getByRole('dialog'));
    expect(screen.getByTestId('dialog-backdrop').parentElement).toBe(document.body);
  });
});

describe('Segmented', () => {
  const OPTIONS = [{ value: 'a', label: 'Alpha' }, { value: 'b', label: 'Beta' }, { value: 'c', label: 'Gamma', disabled: true }] as const;

  it('is a labelled group of pressed buttons', () => {
    render(<Segmented label="Kind" value="a" onChange={() => {}} options={OPTIONS} />);
    expect(screen.getByRole('group', { name: 'Kind' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Alpha' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Beta' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: 'Gamma' })).toBeDisabled();
  });

  it('picks by click and by keyboard, and never submits a form', async () => {
    const onChange = vi.fn();
    const onSubmit = vi.fn((e) => e.preventDefault());
    render(<form onSubmit={onSubmit}><Segmented label="Kind" value="a" onChange={onChange} options={OPTIONS} /></form>);
    await userEvent.click(screen.getByRole('button', { name: 'Beta' }));
    expect(onChange).toHaveBeenLastCalledWith('b');
    screen.getByRole('button', { name: 'Alpha' }).focus();
    await userEvent.keyboard('{Enter}');
    expect(onChange).toHaveBeenLastCalledWith('a');
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('can be labelled by another element and stretch to full width', () => {
    render(<><span id="lbl">Mode</span><Segmented labelledBy="lbl" fullWidth value="a" onChange={() => {}} options={OPTIONS} /></>);
    expect(screen.getByRole('group', { name: 'Mode' })).toHaveClass('w-full');
  });

  it('wide with a preview puts a labelled live-preview aside beside the fields', () => {
    render(<Dialog title="Add deposit" size="wide" preview={<p>Matures at ₹1,10,000</p>} onClose={() => {}}><input aria-label="Amount" /></Dialog>);
    expect(screen.getByRole('dialog')).toHaveClass('sm:max-w-[940px]');
    const aside = screen.getByRole('complementary', { name: 'Live preview' });
    expect(aside).toHaveAttribute('aria-live', 'polite');
    expect(aside).toHaveTextContent('Matures at ₹1,10,000');
  });

  it('has no preview aside without a preview', () => {
    render(<Dialog title="T" onClose={() => {}}>x</Dialog>);
    expect(screen.queryByRole('complementary')).toBeNull();
  });
});
