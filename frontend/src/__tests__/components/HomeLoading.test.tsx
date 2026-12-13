/**
 * Home's loading view: the greeting header shows at once (it needs only the clock and the
 * name) while the body waits behind the loader.
 */
import { describe, it, expect } from 'vitest';
import { screen } from '@testing-library/react';
import { HomeLoading } from '@/components/home/HomeLoading';
import { renderPage, failOnConsoleError } from '../support/renderPage';

failOnConsoleError();

describe('HomeLoading', () => {
  it('greets by first name in a real page header, over the loader', async () => {
    renderPage(<HomeLoading name="Asha Rao" />);
    const heading = await screen.findByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening), Asha\.$/ });
    expect(heading.closest('[data-page-header]')).not.toBeNull();
    expect(screen.getByRole('status', { name: 'Loading...' })).toBeInTheDocument();
  });

  it('greets without a name before the session is restored', async () => {
    renderPage(<HomeLoading />);
    expect(await screen.findByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening)\.$/ })).toBeInTheDocument();
  });
});
