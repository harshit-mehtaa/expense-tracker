import { describe, it, expect } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { resolveBrandLogo, resolveCategoryTone } from '@/lib/brandLogos';
import { BrandLogoBadge } from '@/components/shared/BrandLogoBadge';

describe('resolveBrandLogo', () => {
  it('resolves high-res bank & financial logos from real transaction and account names', () => {
    expect(resolveBrandLogo('HDFC Bank')).toEqual({ kind: 'img', src: '/brands/hdfc.svg', title: 'HDFC' });
    expect(resolveBrandLogo('HDFC Home Loan EMI')?.title).toBe('HDFC');
    expect(resolveBrandLogo('HDFC ERGO Family Floater Renewal')?.title).toBe('HDFC');
    expect(resolveBrandLogo('State Bank of India (Senior Citizen)')).toEqual({ kind: 'img', src: '/brands/sbi.svg', title: 'SBI' });
    expect(resolveBrandLogo('SBI PPF')?.title).toBe('SBI');
    expect(resolveBrandLogo('ICICI Bank')?.kind).toBe('svg');
    expect(resolveBrandLogo('Axis Platinum')?.kind).toBe('svg');
    expect(resolveBrandLogo('SIP — Parag Parikh Flexi Cap Direct')).toEqual({ kind: 'img', src: '/brands/ppfas.png', title: 'Parag Parikh' });
    expect(resolveBrandLogo('LIC Jeevan Anand')).toEqual({ kind: 'img', src: '/brands/lic.png', title: 'LIC' });
  });

  it('resolves bundled vector merchant logos for non-leading demo strings', () => {
    expect(resolveBrandLogo('Salary Credit — Infosys Technologies')?.title).toBe('Infosys');
    expect(resolveBrandLogo('Salary Credit — Razorpay Software')?.title).toBe('Razorpay');
    expect(resolveBrandLogo('BigBasket Weekly Groceries')?.title.toLowerCase()).toBe('bigbasket');
    expect(resolveBrandLogo('Swiggy Family Dinner — MTR')?.title).toBe('Swiggy');
    expect(resolveBrandLogo('Airtel Xstream Fiber 300 Mbps')?.title).toBe('Airtel');
    expect(resolveBrandLogo('Netflix Standard Plan')?.title).toBe('Netflix');
    expect(resolveBrandLogo('Uber Airport Ride')?.title).toBe('Uber');
    expect(resolveBrandLogo('Zomato Lunch')?.title).toBe('Zomato');
    expect(resolveBrandLogo('Zerodha Coin SIP')?.title).toBe('Zerodha');
  });

  it('respects bank context for co-branded cards and ignores Cash', () => {
    expect(resolveBrandLogo('ICICI Amazon Pay', 'bank')?.title).toBe('ICICI Bank');
    expect(resolveBrandLogo('Netflix Standard', 'bank')).toBeNull();
    expect(resolveBrandLogo('Cash')).toBeNull();
    expect(resolveBrandLogo('Cash', 'bank')).toBeNull();
  });

  it('handles underscore-delimited bank narrations, prefers merchant over payment bank, and avoids fruit Apple false positives', () => {
    expect(resolveBrandLogo('UPI/SWIGGY_INSTAMART/88412')?.title).toBe('Swiggy');
    expect(resolveBrandLogo('ACH_HDFC_HOME_LOAN')?.title).toBe('HDFC');
    expect(resolveBrandLogo('UPI/HDFC/SWIGGY/12345')?.title).toBe('Swiggy');
    expect(resolveBrandLogo('Apple Music Family')?.title).toBe('Apple');
    expect(resolveBrandLogo('Fresh Apple 2kg')).toBeNull();
  });

  it('avoids substring false positives and empty inputs', () => {
    expect(resolveBrandLogo('National Public School Term Fee')).toBeNull();
    expect(resolveBrandLogo('Utilities & Bills')).toBeNull();
    expect(resolveBrandLogo('Pineapple Juice')).toBeNull();
    expect(resolveBrandLogo('Tuber Clinic')).toBeNull();
    expect(resolveBrandLogo('')).toBeNull();
    expect(resolveBrandLogo('   ')).toBeNull();
    expect(resolveBrandLogo(null)).toBeNull();
    expect(resolveBrandLogo(undefined)).toBeNull();
  });
});

describe('resolveCategoryTone', () => {
  it('maps semantic categories and transaction types to icons and hues', () => {
    expect(resolveCategoryTone('Groceries', 'EXPENSE').hue).toBe('#08775a');
    expect(resolveCategoryTone('Dining Out', 'EXPENSE').hue).toBe('#a35013');
    expect(resolveCategoryTone('Fuel & Transport', 'EXPENSE').hue).toBe('#235ab3');
    expect(resolveCategoryTone('Shopping', 'EXPENSE').hue).toBe('#984274');
    expect(resolveCategoryTone('Utilities & Bills', 'EXPENSE').hue).toBe('#6945a5');
    expect(resolveCategoryTone('Housing & Rent', 'EXPENSE').hue).toBe('#986119');
    expect(resolveCategoryTone('Healthcare', 'EXPENSE').hue).toBe('#984274');
    expect(resolveCategoryTone('Education & Kids', 'EXPENSE').hue).toBe('#235ab3');
    expect(resolveCategoryTone('Insurance', 'EXPENSE').hue).toBe('#426492');
    expect(resolveCategoryTone('Subscriptions', 'EXPENSE').hue).toBe('#6945a5');
    expect(resolveCategoryTone(null, 'INCOME').hue).toBe('#08775a');
    expect(resolveCategoryTone('Groceries', 'TRANSFER').hue).toBe('#426492');
    expect(resolveCategoryTone('Miscellaneous', 'EXPENSE').hue).toBe('#426492');
  });
});

describe('BrandLogoBadge', () => {
  it('renders an inline SVG logo with zero textContent and aria-hidden', () => {
    const logo = resolveBrandLogo('Netflix')!;
    const { container } = render(<BrandLogoBadge logo={logo} size="md" />);
    expect(container.textContent).toBe('');
    expect(container.querySelector('svg')).not.toBeNull();
  });

  it('renders an image logo with alt="" and swaps to fallback on load error, recovering on src change', () => {
    const hdfc = resolveBrandLogo('HDFC Bank')!;
    const sbi = resolveBrandLogo('SBI')!;
    const { container, rerender } = render(
      <BrandLogoBadge logo={hdfc} size="xs" fallback={<span data-testid="fb">fallback</span>} />,
    );
    const img = container.querySelector('img') as HTMLImageElement;
    expect(img).toHaveAttribute('src', '/brands/hdfc.svg');
    expect(img).toHaveAttribute('alt', '');
    expect(container.textContent).toBe('');

    fireEvent.error(img);
    expect(screen.getByTestId('fb')).toBeInTheDocument();
    expect(container.querySelector('img')).toBeNull();

    rerender(<BrandLogoBadge logo={sbi} size="xs" fallback={<span data-testid="fb">fallback</span>} />);
    expect(screen.queryByTestId('fb')).toBeNull();
    expect(container.querySelector('img')).toHaveAttribute('src', '/brands/sbi.svg');
  });

  it('renders fallback when logo is null', () => {
    render(<BrandLogoBadge logo={null} fallback={<span data-testid="none">none</span>} />);
    expect(screen.getByTestId('none')).toBeInTheDocument();
  });
});
