/**
 * Home's loading view: the header shows at once (it needs only the clock) while the body
 * waits behind the loader.
 */
import { describe, it, expect } from 'vitest';
import { screen } from '@testing-library/react';
import { HomeLoading } from '@/components/home/HomeLoading';
import { formatLongDate } from '@/lib/homeMetrics';
import { renderPage, failOnConsoleError } from '../support/renderPage';

failOnConsoleError();

describe('HomeLoading', () => {
  it('titles the page Home with today in a real page header, over the loader', async () => {
    renderPage(<HomeLoading />);
    const heading = await screen.findByRole('heading', { level: 1, name: 'Home' });
    const header = heading.closest('[data-page-header]');
    expect(header).not.toBeNull();
    expect(header).toHaveTextContent(formatLongDate(new Date()));
    expect(screen.getByRole('status', { name: 'Loading...' })).toBeInTheDocument();
  });
});
