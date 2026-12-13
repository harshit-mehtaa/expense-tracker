import { describe, it, expect, vi } from 'vitest';
import { useState } from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ChipGroup, PersonPicker, Toggle, Slider, Checkbox } from '@/components/shared/Controls';
import { PreviewBlock, ChangeRow, BigFigure, Note, StackBar } from '@/components/shared/Preview';
import { SlideOver } from '@/components/shared/SlideOver';
import { AmountInput } from '@/components/shared/Field';

describe('ChipGroup', () => {
  it('is a radio group whose chosen chip is checked', async () => {
    const onChange = vi.fn();
    render(<ChipGroup label="Period" value="m" onChange={onChange} options={[{ value: 'm', label: 'Month' }, { value: 'y', label: 'Year' }]} />);
    expect(screen.getByRole('radiogroup', { name: 'Period' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Month' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('radio', { name: 'Year' })).toHaveAttribute('aria-checked', 'false');
    await userEvent.click(screen.getByRole('radio', { name: 'Year' }));
    expect(onChange).toHaveBeenCalledWith('y');
  });
});

describe('PersonPicker', () => {
  it('shows each member with an avatar and reports the chosen id', async () => {
    const onChange = vi.fn();
    render(<PersonPicker label="Whose" value="a" onChange={onChange} people={[{ id: 'a', name: 'Asha' }, { id: 'b', name: 'Ravi', color: '#2343d0' }]} />);
    expect(screen.getByRole('radio', { name: /Asha/ })).toHaveAttribute('aria-checked', 'true');
    await userEvent.click(screen.getByRole('radio', { name: /Ravi/ }));
    expect(onChange).toHaveBeenCalledWith('b');
  });
});

describe('Toggle', () => {
  it('is a switch that flips', async () => {
    function T() {
      const [on, setOn] = useState(false);
      return <Toggle label="Senior citizen" checked={on} onChange={setOn} />;
    }
    render(<T />);
    const sw = screen.getByRole('switch', { name: 'Senior citizen' });
    expect(sw).toHaveAttribute('aria-checked', 'false');
    await userEvent.click(sw);
    expect(sw).toHaveAttribute('aria-checked', 'true');
    expect(sw).toHaveClass('bg-primary');
  });

  it('can be disabled', () => {
    render(<Toggle label="x" checked onChange={() => {}} disabled />);
    expect(screen.getByRole('switch')).toBeDisabled();
  });
});

describe('Slider', () => {
  it('is a labelled range whose filled track follows the value', () => {
    const onChange = vi.fn();
    const { container } = render(<Slider label="Tenure" valueText="12 years" min={0} max={20} value={5} onChange={onChange} />);
    const input = screen.getByRole('slider', { name: 'Tenure' });
    expect(input).toHaveAttribute('aria-valuetext', '12 years');
    expect((container.querySelectorAll('[aria-hidden="true"]')[1] as HTMLElement).style.width).toBe('25%');
    fireEvent.change(input, { target: { value: '10' } });
    expect(onChange).toHaveBeenCalledWith(10);
  });

  it('clamps the fill and copes with an empty range', () => {
    const { container, rerender } = render(<Slider label="x" min={0} max={10} value={20} onChange={() => {}} />);
    expect((container.querySelectorAll('[aria-hidden="true"]')[1] as HTMLElement).style.width).toBe('100%');
    rerender(<Slider label="x" min={5} max={5} value={5} onChange={() => {}} />);
    expect((container.querySelectorAll('[aria-hidden="true"]')[1] as HTMLElement).style.width).toBe('0%');
  });
});

describe('Checkbox', () => {
  it('is labelled by its text and reports the new state', async () => {
    const onChange = vi.fn();
    render(<Checkbox id="c" checked={false} onChange={onChange}>Paid for others</Checkbox>);
    await userEvent.click(screen.getByRole('checkbox', { name: 'Paid for others' }));
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it('can be disabled', () => {
    render(<Checkbox id="c" checked onChange={() => {}} disabled>X</Checkbox>);
    expect(screen.getByRole('checkbox')).toBeDisabled();
  });
});

describe('Preview blocks', () => {
  it('ChangeRow shows from → to, and only the value when nothing changes', () => {
    const { rerender } = render(<ChangeRow label="Balance" from={1000} to={500} />);
    expect(screen.getByText('Balance').parentElement).toHaveTextContent(/from.*1,000.*to.*500/);
    rerender(<ChangeRow label="Balance" from={500} to={500} />);
    expect(screen.queryByText('from')).toBeNull();
  });

  it('ChangeRow marks a value past its limit in red', () => {
    render(<ChangeRow label="Food" from={100} to={900} over />);
    expect(screen.getByText('₹900.00')).toHaveClass('text-danger-ink');
  });

  it('PreviewBlock, BigFigure and Note render their content', () => {
    render(
      <>
        <PreviewBlock title="Envelope">inside</PreviewBlock>
        <BigFigure label="Maturity" sub="on 1 Jan">₹1L</BigFigure>
        <BigFigure label="Plain">₹2</BigFigure>
        <Note tone="red">Over limit</Note>
        <Note>Neutral</Note>
      </>,
    );
    expect(screen.getByText('Envelope')).toBeInTheDocument();
    expect(screen.getByText('on 1 Jan')).toBeInTheDocument();
    expect(screen.getByText('Over limit')).toHaveClass('text-danger-ink');
    expect(screen.getByText('Neutral')).toHaveClass('text-muted-foreground');
  });

  it('StackBar splits used and added, and turns red past the total', () => {
    const { container, rerender } = render(<StackBar before={40} add={20} total={100} />);
    const part = (n: string) => container.querySelector(`[data-part="${n}"]`) as HTMLElement;
    expect(part('before').style.width).toBe('40%');
    expect(parseFloat(part('add').style.width)).toBeCloseTo(20);
    expect(part('add')).toHaveClass('opacity-40');
    rerender(<StackBar before={120} add={10} total={100} tone="green" />);
    expect(part('before')).toHaveClass('bg-danger');
    expect(part('add')).toHaveClass('bg-danger');
    rerender(<StackBar before={0} add={0} total={0} />);
    expect(part('before').style.width).toBe('0%');
  });
});

describe('SlideOver', () => {
  it('is a labelled modal panel that closes on Escape and from its backdrop', async () => {
    const onClose = vi.fn();
    render(<SlideOver title="Swiggy" sub="12 Dec" onClose={onClose} footer={<button type="button">Delete</button>}><input aria-label="Note" /></SlideOver>);
    const dialog = screen.getByRole('dialog', { name: 'Swiggy' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(screen.getByText('12 Dec')).toBeInTheDocument();
    expect(screen.getByLabelText('Note')).toHaveFocus();
    expect(document.body.style.overflow).toBe('hidden');
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await userEvent.click(screen.getByTestId('slideover-backdrop'));
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it('has no footer or sub line when none are given', () => {
    render(<SlideOver title="T" onClose={() => {}}>x</SlideOver>);
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
  });
});

describe('AmountInput big', () => {
  it('renders the 64px amount box and marks an invalid value', () => {
    const { rerender } = render(<AmountInput id="a" big aria-label="Amount" />);
    expect(screen.getByLabelText('Amount').parentElement).toHaveClass('h-16', 'border-border');
    rerender(<AmountInput id="a" big invalid aria-label="Amount" />);
    expect(screen.getByLabelText('Amount')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('Amount').parentElement).toHaveClass('border-danger');
  });
});
