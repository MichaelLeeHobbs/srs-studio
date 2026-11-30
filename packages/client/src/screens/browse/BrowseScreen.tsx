import type { ItemSummary } from '@srs-studio/core';
import { createElement, useCallback, useMemo, useRef } from 'react';

import { useItemSummary, useItemView, useSnapshot } from '../../api/react.js';
import { itemKey } from '../../api/store.js';
import { detailFor, NewItemView } from '../../app/details.js';
import { navigate, NEW_ITEM, selectItem, useSearch, useSelection } from '../../app/router.js';
import { ActionButton } from '../../ui/actions.js';
import { plural } from '../../ui/format.js';
import { ItemList } from '../../ui/ItemList.js';
import { useKeyBindings } from '../../ui/KeyMap.js';
import { EmptyState } from '../../ui/States.js';
import { AreaTree } from './AreaTree.js';
import { FilterBar } from './FilterBar.js';
import { filterItems, filterOptions, readFilters, type BrowseFilters } from './filters.js';
import { buildTree, type TreeNode } from './tree.js';

function descriptionOf(content: unknown): string | null {
  return typeof content === 'object' && content !== null && 'description' in content && typeof content.description === 'string' ? content.description : null;
}

function IntroText({ kind, id }: { readonly kind: 'area' | 'sub-area'; readonly id: string }) {
  const view = useItemView(kind, id);
  const version = view.data?.contract?.version ?? view.data?.pending.at(-1);
  const description = version === undefined ? null : descriptionOf(version.content);
  if (description === null) return null;
  return <p className="intro">{description}</p>;
}

// The heading and description of the chosen area or sub-area, above the list.
function ListHeading({ filters, count }: { readonly filters: BrowseFilters; readonly count: number }) {
  const introKind = filters.sub === null ? 'area' : 'sub-area';
  const introId = filters.sub === null ? filters.area : `${filters.area ?? ''}-${filters.sub}`;
  const summary = useItemSummary(introKind, introId ?? '');
  return (
    <header className="list-head">
      <h2 className="pane-title">
        {introId === null ? 'All items' : <span className="mono">{introId}</span>}
        {summary === undefined ? null : <span className="pane-subtitle">{summary.line}</span>}
      </h2>
      <p className="muted small" aria-live="polite">
        {plural(count, 'item')}
      </p>
      {summary === undefined || introId === null ? null : <IntroText kind={introKind} id={introId} />}
    </header>
  );
}

function FirstRun() {
  return (
    <EmptyState
      title="Add your first requirement"
      action={
        <ActionButton
          tone="primary"
          onClick={() => {
            selectItem({ kind: 'requirement', id: NEW_ITEM });
          }}
        >
          Add a requirement
        </ActionButton>
      }
    >
      Nothing is written yet. A requirement you add here, or one an agent proposes, shows up in this list.
    </EmptyState>
  );
}

function DetailPane() {
  const selection = useSelection();
  if (selection === null) {
    return <EmptyState title="Nothing selected">Choose an item in the list to see it here.</EmptyState>;
  }
  if (selection.kind === 'requirement' && selection.id === NEW_ITEM) return <NewItemView />;
  return createElement(detailFor(selection.kind), { key: itemKey(selection.kind, selection.id), kind: selection.kind, id: selection.id });
}

export function BrowseScreen() {
  const snapshot = useSnapshot();
  const query = useSearch().toString();
  const selection = useSelection();
  const filters = useMemo(() => readFilters(new URLSearchParams(query)), [query]);
  const searchInput = useRef<HTMLInputElement>(null);
  const listPane = useRef<HTMLElement>(null);
  const treePane = useRef<HTMLElement>(null);

  const tree = useMemo(() => buildTree(snapshot), [snapshot]);
  const items = useMemo(() => filterItems(snapshot.items, filters), [snapshot.items, filters]);
  const options = useMemo(() => filterOptions(snapshot.items.filter((item) => filters.kind === 'all' || item.kind === filters.kind), snapshot.config.priorities), [snapshot, filters.kind]);
  const firstRun = !snapshot.items.some((item) => item.kind === 'requirement');

  const onSelectNode = useCallback((node: TreeNode) => {
    navigate({ area: node.area, sub: node.sub }, { replace: true });
  }, []);
  const onSelectItem = useCallback((item: ItemSummary) => {
    selectItem({ kind: item.kind, id: item.id }, { replace: true });
  }, []);

  useKeyBindings([
    { keys: '/', label: 'Find items', group: 'Browse', run: () => searchInput.current?.focus() },
    { keys: 't', label: 'Go to the area tree', group: 'Browse', run: () => treePane.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus() },
    { keys: 'l', label: 'Go to the list', group: 'Browse', run: () => listPane.current?.querySelector<HTMLElement>('[role="grid"]')?.focus() },
    { keys: 'j', label: 'Next item in the list', group: 'Lists' },
    { keys: 'k', label: 'Previous item in the list', group: 'Lists' },
  ]);

  const selectedKey = selection === null ? null : itemKey(selection.kind, selection.id);
  const treeKey = filters.area === null ? '*' : filters.sub === null ? filters.area : `${filters.area}-${filters.sub}`;

  return (
    <div className="panes">
      <nav className="pane pane-tree" aria-label="Areas" ref={treePane}>
        <AreaTree root={tree} selectedKey={treeKey} onSelect={onSelectNode} />
      </nav>
      <section className="pane pane-list" aria-label="Items" ref={listPane}>
        {firstRun ? (
          <FirstRun />
        ) : (
          <>
            <FilterBar filters={filters} options={options} searchRef={searchInput} />
            <ListHeading filters={filters} count={items.length} />
            <ItemList
              items={items}
              label="Items"
              selectedKey={selectedKey}
              onSelect={onSelectItem}
              empty={<EmptyState title="No items match">Change or clear the filters to see more.</EmptyState>}
            />
          </>
        )}
      </section>
      <section className="pane pane-detail" aria-label="Detail">
        <DetailPane />
      </section>
    </div>
  );
}
