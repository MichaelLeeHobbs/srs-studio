import { findCitations, idPatternOf, type ItemSummary } from '@srs-studio/core';
import { useMemo, type ReactNode } from 'react';

import { useSnapshot } from '../api/react.js';
import { IdLink } from '../ui/IdLink.js';

// Requirement text with every cited ID that exists in the tree drawn as an ID link, marked "(pending)"
// when the cited item has nothing accepted yet. Odd parts are IDs.
export function CitedText({ text }: { readonly text: string }) {
  const snapshot = useSnapshot();
  const requirements = useMemo(() => new Map(snapshot.items.filter((item) => item.kind === 'requirement').map((item) => [item.id, item])), [snapshot]);
  const parts = useMemo(() => {
    const parts: string[] = [];
    let from = 0;
    for (const { id, index } of findCitations(idPatternOf(snapshot.config), text)) {
      if (!requirements.has(id)) continue;
      parts.push(text.slice(from, index), id);
      from = index + id.length;
    }
    parts.push(text.slice(from));
    return parts;
  }, [snapshot.config, text, requirements]);
  const nodes: ReactNode[] = parts.map((part, index) => {
    const item: ItemSummary | undefined = index % 2 === 1 ? requirements.get(part) : undefined;
    return item === undefined ? part : <IdLink key={`${part}-${String(index)}`} id={part} pending={item.contract === null} />;
  });
  return <>{nodes}</>;
}
