/**
 * The shared page tabs: ARIA tabs pattern with a roving Tab stop, arrow/Home/End keys,
 * and the selected tab wired to the caller's panel.
 */
import { describe, it, expect } from 'vitest';
import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PageTabs, tabPanelProps, usePanelId } from '@/components/shared/PageTabs';

const TABS = [
  { id: 'a', label: 'Alpha' },
  { id: 'b', label: 'Beta' },
  { id: 'c', label: 'Gamma' },
] as const;
type Id = (typeof TABS)[number]['id'];

function Harness() {
  const [tab, setTab] = useState<Id>('a');
  const panelId = usePanelId();
  return (
    <>
      <PageTabs label="Sections" tabs={TABS} value={tab} onChange={setTab} panelId={panelId} />
      <div {...tabPanelProps(panelId, tab)}>panel {tab}</div>
    </>
  );
}

describe('PageTabs', () => {
  // Pill tabs as in the mock: the strip itself is a bordered pill, and the sideways
  // scrolling lives on a wrapper so a narrow screen scrolls the strip, never the tabs
  // out of it. The selected tab is tinted, not underlined.
  it('draws a pill strip that scrolls inside a wrapper, with the selected tab tinted', () => {
    render(<Harness />);
    const list = screen.getByRole('tablist');
    expect(list.className).toMatch(/rounded-2xl/);
    expect(list.className).not.toMatch(/overflow-x-auto/);
    expect(list.parentElement?.className).toMatch(/overflow-x-auto/);
    const selected = screen.getAllByRole('tab').find((t) => t.getAttribute('aria-selected') === 'true');
    expect(selected?.className).toMatch(/bg-primary\/10/);
    for (const tab of screen.getAllByRole('tab')) expect(tab.className).not.toMatch(/border-b-2/);
  });

  it('puts only the selected tab in the Tab order and wires it to the panel', () => {
    render(<Harness />);
    const [a, b] = screen.getAllByRole('tab');
    expect(a).toHaveAttribute('aria-selected', 'true');
    expect(a).toHaveAttribute('tabindex', '0');
    expect(b).toHaveAttribute('tabindex', '-1');
    expect(b).not.toHaveAttribute('aria-controls');
    const panel = screen.getByRole('tabpanel', { name: 'Alpha' });
    expect(a).toHaveAttribute('aria-controls', panel.id);
    expect(panel).toHaveTextContent('panel a');
  });

  it('moves and selects with the arrow keys, wrapping, and with Home/End', async () => {
    const ue = userEvent.setup();
    render(<Harness />);
    screen.getByRole('tab', { name: 'Alpha' }).focus();

    await ue.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'Beta' })).toHaveFocus();
    expect(screen.getByRole('tabpanel', { name: 'Beta' })).toHaveTextContent('panel b');

    await ue.keyboard('{End}');
    expect(screen.getByRole('tab', { name: 'Gamma' })).toHaveAttribute('aria-selected', 'true');
    await ue.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'Alpha' })).toHaveFocus();
    await ue.keyboard('{ArrowLeft}');
    expect(screen.getByRole('tab', { name: 'Gamma' })).toHaveFocus();
    await ue.keyboard('{Home}');
    expect(screen.getByRole('tab', { name: 'Alpha' })).toHaveAttribute('aria-selected', 'true');
  });

  it('selects on click', async () => {
    const ue = userEvent.setup();
    render(<Harness />);
    await ue.click(screen.getByRole('tab', { name: 'Gamma' }));
    expect(screen.getByRole('tabpanel')).toHaveTextContent('panel c');
  });

  it('shows a count pill after the label when a tab has one', () => {
    render(
      <PageTabs
        label="Assets"
        tabs={[{ id: 'all', label: 'All', count: 7 }, { id: 'gold', label: 'Gold', count: 0 }, { id: 'land', label: 'Land' }]}
        value="all"
        onChange={() => {}}
        panelId="p"
      />,
    );
    expect(screen.getByRole('tab', { name: 'All 7' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'Gold 0' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Land' })).toBeInTheDocument();
  });
});
