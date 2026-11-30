// Placeholder owned by #14 (requirement detail): replace these two exports; the app's detail registry
// (src/app/details.ts) already renders them.
import type { DetailProps } from '../../app/extension.js';
import { EmptyState } from '../../ui/States.js';
import { KindView } from '../kind/KindView.js';

export function RequirementDetail(props: DetailProps) {
  return <KindView {...props} />;
}

export function NewRequirement() {
  return <EmptyState title="Add your first requirement">The requirement editor is not built yet.</EmptyState>;
}
