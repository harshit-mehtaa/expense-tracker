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
  // The strip scrolls sideways on narrow screens (overflow-x-auto), which in CSS also
  // makes it scroll vertically. Tabs pulled 1px past its bottom (-mb-px, to sit the
  // underline on a border) overflowed it by that pixel and showed a stray vertical
  // scrollbar. The line is an inset shadow instead, which the underline paints over.
  it('draws its bottom line without letting the tabs overflow the strip', () => {
    render(<Harness />);
    const list = screen.getByRole('tablist');
    expect(list.className).not.toMatch(/(^|\s)border-b(\s|$)/);
    expect(list.className).toMatch(/shadow-\[inset_0_-1px_0/);
    for (const tab of screen.getAllByRole('tab')) expect(tab.className).not.toMatch(/-mb-px/);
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
});
