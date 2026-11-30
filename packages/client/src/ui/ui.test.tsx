// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { ActionsGate, WeightyButton } from './actions.js';
import { ConfirmDialog } from './ConfirmDialog.js';
import { DiffView } from './DiffView.js';
import { StatusBadge } from './StatusBadge.js';
import { ToastProvider, useToast } from './Toast.js';
import { VersionTimeline, type TimelineEntry } from './VersionTimeline.js';
import { VirtualList } from './VirtualList.js';

describe('StatusBadge', () => {
  it('shows the status as glyph and word, with the glyph hidden from screen readers', () => {
    render(<StatusBadge status="Accepted" />);
    const badge = screen.getByText('Accepted');
    expect(badge.dataset['status']).toBe('accepted');
    expect(badge.querySelector('[aria-hidden="true"]')?.textContent).toBe('✓︎');
  });

  it('shows Withdrawn with its own glyph, as text, never a colour emoji', () => {
    render(<StatusBadge status="Withdrawn" />);
    const badge = screen.getByText('Withdrawn');
    expect(badge.dataset['status']).toBe('withdrawn');
    expect(badge.querySelector('[aria-hidden="true"]')?.textContent).toBe('⊘︎');
  });
});

describe('WeightyButton', () => {
  it('carries its count in the label', () => {
    render(<WeightyButton count={23} label="Accept" />);
    expect(screen.getByRole('button', { name: 'Accept 23' })).toBeEnabled();
  });

  it('is disabled at a count of zero', () => {
    render(<WeightyButton count={0} label={(n) => `Submit ${String(n)} answers`} />);
    expect(screen.getByRole('button', { name: 'Submit 0 answers' })).toBeDisabled();
  });

  it('is disabled while actions are off because the server stopped', () => {
    render(
      <ActionsGate enabled={false}>
        <WeightyButton count={5} label="Approve" />
      </ActionsGate>,
    );
    expect(screen.getByRole('button', { name: 'Approve 5' })).toBeDisabled();
  });
});

describe('ConfirmDialog', () => {
  function Harness({ onConfirm }: { readonly onConfirm: () => void }) {
    const [open, setOpen] = useState(true);
    return (
      <ConfirmDialog
        open={open}
        title="Reject 12 requirements?"
        confirmLabel="Reject 12"
        tone="danger"
        typedCount={12}
        onConfirm={onConfirm}
        onCancel={() => {
          setOpen(false);
        }}
      />
    );
  }

  it('keeps confirm disabled until the typed count matches, then confirms and closes', async () => {
    const onConfirm = vi.fn();
    render(<Harness onConfirm={onConfirm} />);
    const confirm = screen.getByRole('button', { name: 'Reject 12' });
    expect(confirm).toBeDisabled();
    await userEvent.type(screen.getByLabelText('Type 12 to confirm'), '12');
    expect(confirm).toBeEnabled();
    await userEvent.click(confirm);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Reject 12' })).toBeNull();
  });
});

describe('DiffView', () => {
  it('marks inserted and deleted words with ins and del', () => {
    const { container } = render(<DiffView before="linked from the navigation" after="linked from the avatar menu" />);
    expect(container.querySelector('ins')?.textContent).toContain('avatar');
    expect(container.querySelector('del')?.textContent).toContain('navigation');
  });
});

describe('VersionTimeline', () => {
  const by = { role: 'agent' as const, name: 'claude', session: 's-7f2c' };
  const owner = { role: 'human' as const, name: 'owner', channel: 'client' };
  const content = { text: 'x', priority: 'P2', verify: 'Test', fields: {} };
  const source = { decision: null, quote: null, note: null };
  const history: TimelineEntry[] = [
    { type: 'version', at: '2026-11-29T14:02:11Z', by, n: 1, vid: 'k3P9x2Qa', basisN: null, standing: null, isContract: true, isPending: false, version: { n: 1, vid: 'k3P9x2Qa', basis: null, at: '2026-11-29T14:02:11Z', by, content, source } },
    {
      type: 'ruling',
      at: '2026-11-29T15:40:00Z',
      by: owner,
      status: 'Accepted',
      vid: 'k3P9x2Qa',
      n: 1,
      words: 'yes, avatar menu',
      inConflict: false,
      ruling: { rid: 'r-4Hd2', after: null, vid: 'k3P9x2Qa', n: 1, status: 'Accepted', at: '2026-11-29T15:40:00Z', by: owner, words: 'yes, avatar menu' },
    },
    { type: 'version', at: '2026-11-30T10:05:00Z', by, n: 2, vid: 'Zq81mWc0', basisN: 1, standing: null, isContract: false, isPending: true, version: { n: 2, vid: 'Zq81mWc0', basis: 'k3P9x2Qa', at: '2026-11-30T10:05:00Z', by, content, source } },
  ];

  it('names versions, the contract and the owner’s words in plain words', () => {
    render(<VersionTimeline history={history} />);
    expect(screen.getAllByText('Version 1')).toHaveLength(2);
    expect(screen.getByText('what builders build to')).toBeInTheDocument();
    expect(screen.getByText(/yes, avatar menu/)).toBeInTheDocument();
    expect(screen.getByText('waiting')).toBeInTheDocument();
  });
});

describe('VirtualList', () => {
  const items = Array.from({ length: 500 }, (_, index) => `ROW-${String(index + 1).padStart(3, '0')}`);

  function Harness() {
    const [selected, setSelected] = useState<string | null>(null);
    return (
      <VirtualList
        items={items}
        columns={[{ key: 'id', header: 'ID', width: '1fr', render: (item) => item }]}
        getKey={(item) => item}
        label="Rows"
        selectedKey={selected}
        onSelect={setSelected}
      />
    );
  }

  it('renders only the rows near the view, not all 500', () => {
    render(<Harness />);
    expect(screen.getAllByRole('row').length).toBeLessThan(100);
    expect(screen.getByRole('grid')).toHaveAttribute('aria-rowcount', '501');
  });

  it('moves the selection with j, k and End, and announces it through aria-activedescendant', () => {
    render(<Harness />);
    const grid = screen.getByRole('grid');
    fireEvent.keyDown(grid, { key: 'j' });
    fireEvent.keyDown(grid, { key: 'j' });
    fireEvent.keyDown(grid, { key: 'k' });
    const active = grid.getAttribute('aria-activedescendant');
    expect(active === null ? null : document.getElementById(active)?.textContent).toBe('ROW-001');
    fireEvent.keyDown(grid, { key: 'End' });
    const last = grid.getAttribute('aria-activedescendant');
    expect(last === null ? null : document.getElementById(last)?.textContent).toBe('ROW-500');
  });
});

describe('Toast', () => {
  function Trigger() {
    const toast = useToast();
    return (
      <button
        type="button"
        onClick={() => {
          toast.show({ title: 'Agent asks you to accept 6 rows', detail: 'RLT-ROLL on branch debate-roll' });
        }}
      >
        Raise
      </button>
    );
  }

  it('shows a toast in the Notifications region without taking focus, and closes it', async () => {
    render(
      <ToastProvider>
        <Trigger />
      </ToastProvider>,
    );
    const raise = screen.getByRole('button', { name: 'Raise' });
    await userEvent.click(raise);
    // jsdom hides every [popover] (it has no popover API to open one), so the query includes hidden nodes.
    const region = screen.getByRole('region', { hidden: true });
    expect(region).toHaveAttribute('aria-label', 'Notifications');
    expect(region).toHaveTextContent('Agent asks you to accept 6 rows');
    expect(raise).toHaveFocus();
    await userEvent.click(screen.getByRole('button', { name: 'Close', hidden: true }));
    expect(region).not.toHaveTextContent('Agent asks you');
  });
});
