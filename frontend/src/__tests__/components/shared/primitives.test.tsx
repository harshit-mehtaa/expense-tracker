import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Pill, CatChip } from '@/components/shared/Pill';
import { SectionHead, PageIntro, KV } from '@/components/shared/SectionHead';
import { MRow, TableWrap, Th, Td } from '@/components/shared/MRow';
import { ErrorState } from '@/components/shared/ErrorState';
import { MemberAvatar, AvatarStack } from '@/components/shared/MemberAvatar';
import { StatTile } from '@/components/shared/StatTile';
import { EmptyState } from '@/components/shared/EmptyState';
import { INRDisplay } from '@/components/shared/INRDisplay';
import { CardHead } from '@/components/ui/card';
import { IconButton, SmallButton, textLinkClass } from '@/components/ui/button';
import { TONE } from '@/lib/chipColors';

describe('TONE', () => {
  it('maps the mock tones onto the app tokens, orange to warning and red to danger', () => {
    expect(TONE.orange.ink).toBe('text-warning-ink');
    expect(TONE.red.fill).toBe('bg-danger');
    expect(TONE.brand.tint).toBe('bg-primary/10');
    expect(TONE.slate.tint).toBe('bg-slate/15');
  });
});

describe('Pill and CatChip', () => {
  it('tint the label in its tone, slate by default', () => {
    render(<><Pill tone="red">Over</Pill><Pill>Idle</Pill></>);
    expect(screen.getByText('Over')).toHaveClass('bg-danger/10', 'text-danger-ink');
    expect(screen.getByText('Idle')).toHaveClass('bg-slate/15', 'text-slate-ink');
  });

  it('CatChip puts a decorative dot before the name', () => {
    render(<CatChip name="Groceries" tone="green" />);
    const chip = screen.getByText('Groceries');
    expect(chip).toHaveClass('bg-success/10');
    expect(chip.querySelector('[aria-hidden="true"]')).toHaveClass('bg-success');
  });

  it('CatChip defaults to slate', () => {
    render(<CatChip name="Other" />);
    expect(screen.getByText('Other')).toHaveClass('text-slate-ink');
  });
});

describe('SectionHead, PageIntro, KV and CardHead', () => {
  it('SectionHead renders a level-2 heading, the line under it and the action', () => {
    render(<SectionHead id="dep" title="Deposits" sub="7 active" action={<button type="button">Add</button>} />);
    expect(screen.getByRole('heading', { level: 2, name: 'Deposits' })).toHaveAttribute('id', 'dep');
    expect(screen.getByText('7 active')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add' })).toBeInTheDocument();
  });

  it('SectionHead and CardHead leave the sub line out when there is none', () => {
    const { container } = render(<><SectionHead title="A" /><CardHead title="B" /></>);
    expect(container.querySelectorAll('p')).toHaveLength(0);
  });

  it('CardHead renders the title, sub line and action', () => {
    render(<CardHead id="nw" title="Net worth" sub="All members" action={<a href="#b">Breakdown</a>} />);
    expect(screen.getByRole('heading', { level: 2, name: 'Net worth' })).toHaveAttribute('id', 'nw');
    expect(screen.getByText('All members')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Breakdown' })).toBeInTheDocument();
  });

  it('PageIntro holds tabs left and actions right, and drops the action group when empty', () => {
    const { container, rerender } = render(<PageIntro actions={<button type="button">Import</button>}>tabs</PageIntro>);
    expect(screen.getByRole('button', { name: 'Import' })).toBeInTheDocument();
    expect(container.firstElementChild?.children).toHaveLength(2);
    rerender(<PageIntro>tabs</PageIntro>);
    expect(container.firstElementChild?.children).toHaveLength(1);
  });

  it('KV renders a term and its value', () => {
    render(<dl><KV k="Premium">₹12,000</KV></dl>);
    expect(screen.getByText('Premium').tagName).toBe('DT');
    expect(screen.getByText('₹12,000').tagName).toBe('DD');
  });
});

describe('MRow and TableWrap', () => {
  it('MRow shows title, sub and the figures, and omits empty sub lines', () => {
    const { rerender } = render(<ul><MRow title="HDFC" sub="Savings" right="₹10" rightSub="today" lead={<span>L</span>} /></ul>);
    expect(screen.getByText('Savings')).toBeInTheDocument();
    expect(screen.getByText('today')).toBeInTheDocument();
    rerender(<ul><MRow title="HDFC" right="₹10" /></ul>);
    expect(screen.queryByText('Savings')).not.toBeInTheDocument();
  });

  it('TableWrap without a list renders only the table', () => {
    render(<TableWrap min={500}><tbody><tr><Td>x</Td></tr></tbody></TableWrap>);
    expect(screen.getByRole('table')).toHaveStyle({ minWidth: '500px' });
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
  });

  it('TableWrap with a list renders the phone list and the table', () => {
    render(
      <TableWrap list={<MRow title="Row" />}>
        <thead><tr><Th>Name</Th><Th right>Amount</Th></tr></thead>
        <tbody><tr><Td>Row</Td><Td right>₹1</Td></tr></tbody>
      </TableWrap>,
    );
    expect(screen.getByRole('list')).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Amount' })).toHaveClass('text-right');
    expect(screen.getByRole('cell', { name: '₹1' })).toHaveClass('text-right');
    expect(screen.getByRole('columnheader', { name: 'Name' })).not.toHaveClass('text-right');
  });
});

describe('ErrorState', () => {
  it('is an alert with a retry and an optional second action', async () => {
    const retry = vi.fn();
    const other = vi.fn();
    render(<ErrorState title="Couldn't load" onRetry={retry} secondary="Go home" onSecondary={other}>Check the connection.</ErrorState>);
    expect(screen.getByRole('alert')).toHaveTextContent("Couldn't load");
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await userEvent.click(screen.getByRole('button', { name: 'Go home' }));
    expect(retry).toHaveBeenCalledTimes(1);
    expect(other).toHaveBeenCalledTimes(1);
  });

  it('has no second action or body when none are given', () => {
    render(<ErrorState title="Failed" onRetry={() => {}} />);
    expect(screen.getAllByRole('button')).toHaveLength(1);
  });
});

describe('MemberAvatar and AvatarStack', () => {
  it('shows a single initial', () => {
    const { container } = render(<MemberAvatar name="  harshit Mehta" />);
    expect(container.querySelector('[data-avatar]')).toHaveTextContent(/^H$/);
    expect(container.querySelector('[data-avatar]')).toHaveClass('bg-primary/15');
  });

  it('AvatarStack overlaps ringed avatars', () => {
    const { container } = render(<AvatarStack members={[{ name: 'Asha' }, { name: 'Ravi', color: '#2343d0' }]} />);
    const avatars = container.querySelectorAll('[data-avatar]');
    expect(avatars).toHaveLength(2);
    expect(avatars[1]).toHaveClass('ring-2');
    expect(avatars[1].parentElement).toHaveClass('-ml-2');
    expect(avatars[0].parentElement).not.toHaveClass('-ml-2');
  });
});

describe('StatTile', () => {
  it('renders label, value and note without the old dot', () => {
    const { container } = render(<StatTile label="Spent" value="₹10" note="this month" dot="bg-success" />);
    expect(screen.getByText('Spent')).toBeInTheDocument();
    expect(screen.getByText('this month')).toBeInTheDocument();
    expect(container.querySelector('.bg-success')).toBeNull();
  });
});

describe('EmptyState card', () => {
  it('draws its own card when asked', () => {
    const { container, rerender } = render(<EmptyState title="Nothing yet" card />);
    expect(container.firstElementChild).toHaveAttribute('data-card');
    rerender(<EmptyState title="Nothing yet" />);
    expect(container.firstElementChild).not.toHaveAttribute('data-card');
  });
});

describe('INRDisplay tones', () => {
  it.each([
    ['in', 5, 'text-success-ink'],
    ['out', 5, 'text-warning-ink'],
    ['over', 5, 'text-danger-ink'],
    ['auto', 5, 'text-success-ink'],
    ['auto', -5, 'text-warning-ink'],
  ] as const)('tone %s on %d is %s', (tone, amount, cls) => {
    const { container } = render(<INRDisplay amount={amount} tone={tone} />);
    expect(container.firstElementChild).toHaveClass(cls);
  });

  it('auto leaves zero uncoloured', () => {
    const { container } = render(<INRDisplay amount={0} tone="auto" />);
    expect(container.firstElementChild?.className).not.toMatch(/ink/);
  });
});

describe('IconButton, SmallButton and textLinkClass', () => {
  it('IconButton is named by its label', async () => {
    const click = vi.fn();
    render(<IconButton label="Close" onClick={click}>x</IconButton>);
    const b = screen.getByRole('button', { name: 'Close' });
    expect(b).toHaveAttribute('type', 'button');
    expect(b).toHaveAttribute('title', 'Close');
    await userEvent.click(b);
    expect(click).toHaveBeenCalled();
  });

  it('SmallButton is neutral by default and tinted with tone="brand"', () => {
    render(<><SmallButton>Edit</SmallButton><SmallButton tone="brand">Record</SmallButton></>);
    expect(screen.getByRole('button', { name: 'Edit' })).toHaveClass('bg-card');
    expect(screen.getByRole('button', { name: 'Record' })).toHaveClass('bg-primary/10');
  });

  it('textLinkClass uses the readable brand ink', () => {
    expect(textLinkClass).toContain('text-primary-text');
  });
});
