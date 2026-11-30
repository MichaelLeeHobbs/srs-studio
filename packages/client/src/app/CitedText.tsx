import { escapeRegex, findIds, idPatternOf, type ItemSummary } from '@srs-studio/core';
import { useMemo, type ReactNode } from 'react';

import { useSnapshot } from '../api/react.js';
import { IdLink } from '../ui/IdLink.js';

// Requirement text with every cited ID that exists in the tree drawn as an ID link, marked "(pending)"
// when the cited item has nothing accepted yet.
export function CitedText({ text }: { readonly text: string }) {
  const snapshot = useSnapshot();
  const requirements = useMemo(() => new Map(snapshot.items.filter((item) => item.kind === 'requirement').map((item) => [item.id, item])), [snapshot]);
  const parts = useMemo(() => {
    const cited = findIds(idPatternOf(snapshot.config), text).filter((id) => requirements.has(id));
    if (cited.length === 0) return [text];
    const splitter = new RegExp(`(?<![A-Za-z0-9_-])(${cited.map(escapeRegex).join('|')})(?![A-Za-z0-9_]|-[A-Za-z0-9])`, 'g');
    return text.split(splitter);
  }, [snapshot.config, text, requirements]);
  const nodes: ReactNode[] = parts.map((part, index) => {
    const item: ItemSummary | undefined = index % 2 === 1 ? requirements.get(part) : undefined;
    return item === undefined ? part : <IdLink key={`${part}-${String(index)}`} id={part} pending={item.contract === null} />;
  });
  return <>{nodes}</>;
}
