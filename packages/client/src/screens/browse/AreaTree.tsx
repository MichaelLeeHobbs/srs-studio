import { useRef, type KeyboardEvent } from 'react';

import { flatten, type TreeNode } from './tree.js';

export interface AreaTreeProps {
  readonly root: TreeNode;
  readonly selectedKey: string;
  readonly onSelect: (node: TreeNode) => void;
}

// An ARIA tree drawn flat with aria-level (every area stays expanded): one tab stop on the selected node;
// Up and Down walk the nodes, Left goes to the parent, Right to the first sub-area.
export function AreaTree({ root, selectedKey, onSelect }: AreaTreeProps) {
  const rows = flatten(root);
  const list = useRef<HTMLUListElement>(null);
  const index = Math.max(0, rows.findIndex((row) => row.node.key === selectedKey));

  const go = (to: number) => {
    const target = Math.min(rows.length - 1, Math.max(0, to));
    const row = rows[target];
    if (row === undefined) return;
    onSelect(row.node);
    const element = list.current?.children.item(target);
    if (element instanceof HTMLElement) element.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLUListElement>) => {
    const current = rows[index];
    if (current === undefined) return;
    const parentIndex = current.parent === null ? -1 : rows.findIndex((row) => row.node === current.parent);
    const targets: Record<string, number | undefined> = {
      ArrowDown: index + 1,
      ArrowUp: index - 1,
      Home: 0,
      End: rows.length - 1,
      ArrowLeft: parentIndex >= 0 ? parentIndex : undefined,
      ArrowRight: current.node.children.length > 0 ? index + 1 : undefined,
    };
    const target = targets[event.key];
    if (target === undefined) return;
    event.preventDefault();
    go(target);
  };

  return (
    <ul className="tree" role="tree" aria-label="Areas" ref={list} onKeyDown={onKeyDown}>
      {rows.map(({ node, level, parent }, position) => {
        const siblings = parent === null ? [node] : parent.children;
        const selected = position === index;
        return (
          <li
            key={node.key}
            role="treeitem"
            data-key={node.key}
            aria-level={level}
            aria-setsize={siblings.length}
            aria-posinset={siblings.indexOf(node) + 1}
            aria-selected={selected}
            {...(node.children.length > 0 ? { 'aria-expanded': true } : {})}
            tabIndex={selected ? 0 : -1}
            className="tree-item"
            data-level={level}
            onClick={() => {
              onSelect(node);
            }}
          >
            <span className={node.area === null ? 'tree-label' : 'tree-label mono'}>{node.label}</span>
            {node.title === null ? null : <span className="tree-title truncate">{node.title}</span>}
            {node.waiting === 0 ? null : (
              <span className="tree-count" title={`${String(node.waiting)} waiting for a ruling`}>
                {node.waiting}
                <span className="visually-hidden"> waiting</span>
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}
