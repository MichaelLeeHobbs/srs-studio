import { useId, useMemo, useState } from 'react';

import { useApiClient, useSnapshot } from '../../api/react.js';
import { selectItem } from '../../app/router.js';
import { useToast } from '../../ui/Toast.js';
import { RequirementForm } from './RequirementForm.js';

// "Add your first requirement": the owner's own requirement, placed in a known area and sub-area.
export function NewRequirement() {
  const snapshot = useSnapshot();
  const client = useApiClient();
  const toast = useToast();
  const ids = useId();
  const [area, setArea] = useState(snapshot.config.defaultArea);
  const [sub, setSub] = useState('');

  const areas = useMemo(
    () => [...new Set([snapshot.config.defaultArea, ...snapshot.items.filter((item) => item.kind === 'area').map((item) => item.id)])].sort(),
    [snapshot],
  );
  const subs = useMemo(
    () =>
      snapshot.items
        .filter((item) => item.kind === 'sub-area' && item.id.startsWith(`${area}-`))
        .map((item) => item.id.slice(area.length + 1))
        .sort(),
    [snapshot, area],
  );

  const placement = (
    <div className="form-grid">
      <div className="form-field">
        <label htmlFor={`${ids}-area`}>Area</label>
        <select
          id={`${ids}-area`}
          name="area"
          value={area}
          onChange={(event) => {
            setArea(event.currentTarget.value);
            setSub('');
          }}
        >
          {areas.map((code) => (
            <option key={code}>{code}</option>
          ))}
        </select>
      </div>
      {subs.length === 0 ? null : (
        <div className="form-field">
          <label htmlFor={`${ids}-sub`}>Sub-area</label>
          <select
            id={`${ids}-sub`}
            name="sub"
            value={sub}
            onChange={(event) => {
              setSub(event.currentTarget.value);
            }}
          >
            <option value="">None</option>
            {subs.map((code) => (
              <option key={code}>{code}</option>
            ))}
          </select>
        </div>
      )}
    </div>
  );

  return (
    <article className="detail item-detail" aria-labelledby={`${ids}-title`}>
      <header className="detail-head">
        <h2 id={`${ids}-title`} className="pane-title">
          New requirement
        </h2>
        <p className="muted small">It gets the next free ID in its area when you save.</p>
      </header>
      <RequirementForm
        title="Version 1"
        config={snapshot.config}
        base={null}
        placement={placement}
        onCancel={() => {
          selectItem(null);
        }}
        onSave={async (content, acceptWords) => {
          const saved = await client.save({ area, sub: sub === '' ? null : sub, content, ...(acceptWords === undefined ? {} : { acceptWords }) });
          toast.show({ title: `${saved.id} added${saved.ruled === null ? ', waiting for a ruling' : ' and accepted'}`, timeoutMs: 6000 });
          selectItem({ kind: 'requirement', id: saved.id }, { replace: true });
        }}
      />
    </article>
  );
}
