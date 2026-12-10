import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemberChips } from '@/components/shared/MemberChips';

const MEMBERS = [
  { id: 'u-1', name: 'Asha', colorTag: '#ec4899' },
  { id: 'u-2', name: 'Ravi', colorTag: null },
] as Parameters<typeof MemberChips>[0]['members'];

describe('MemberChips', () => {
  it('renders a "View" radiogroup with the whole-family chip checked when no member is chosen', () => {
    render(<MemberChips members={MEMBERS} value={undefined} onChange={() => {}} />);
    expect(screen.getByRole('radiogroup', { name: 'View' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Whole family' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('radio', { name: 'Asha' })).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByRole('radio', { name: 'Ravi' })).toHaveAttribute('aria-checked', 'false');
  });

  it('checks the chosen member and reports clicks as user ids, undefined for the whole family', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<MemberChips members={MEMBERS} value="u-2" onChange={onChange} />);
    expect(screen.getByRole('radio', { name: 'Ravi' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('radio', { name: 'Whole family' })).toHaveAttribute('aria-checked', 'false');

    await user.click(screen.getByRole('radio', { name: 'Asha' }));
    expect(onChange).toHaveBeenLastCalledWith('u-1');
    await user.click(screen.getByRole('radio', { name: 'Whole family' }));
    expect(onChange).toHaveBeenLastCalledWith(undefined);
  });

  it('uses allLabel for the unscoped chip', () => {
    render(<MemberChips members={MEMBERS} value={undefined} onChange={() => {}} allLabel="My Data" />);
    expect(screen.getByRole('radio', { name: 'My Data' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.queryByRole('radio', { name: 'Whole family' })).toBeNull();
  });

  it('gives members an initial avatar in their colour, falling back to primary', () => {
    render(<MemberChips members={MEMBERS} value={undefined} onChange={() => {}} />);
    const asha = screen.getByRole('radio', { name: 'Asha' }).querySelector('[aria-hidden="true"]') as HTMLElement;
    const ravi = screen.getByRole('radio', { name: 'Ravi' }).querySelector('[aria-hidden="true"]') as HTMLElement;
    expect(asha).toHaveTextContent('A');
    expect(asha.style.backgroundColor).not.toBe('');
    expect(ravi.style.backgroundColor).toBe('hsl(var(--primary))');
    expect(screen.getByRole('radio', { name: 'Whole family' }).querySelector('[aria-hidden="true"]')).toBeNull();
  });

  it('replaces the chips with an error line when members fail to load', () => {
    render(<MemberChips members={[]} value={undefined} onChange={() => {}} isError />);
    expect(screen.getByText('Could not load members')).toBeInTheDocument();
    expect(screen.queryByRole('radiogroup')).toBeNull();
  });
});
