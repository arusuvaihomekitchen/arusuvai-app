'use client';

import { useState } from 'react';
import QuantityStepper from './QuantityStepper';

export default function BoxCount({ total, collected, onSave, disabled }: {
  total: number;
  collected: number;
  disabled: boolean;
  onSave: (count: number) => void;
}) {
  const [draft, setDraft] = useState<number | null>(null);
  if (total < 2) return null;
  return (
    <div className="box-count">
      <span>{collected} of {total} returned</span>
      {draft === null ? (
        <button type="button" disabled={disabled} onClick={() => setDraft(collected)}>Edit count</button>
      ) : (
        <>
          <QuantityStepper ariaLabel="Boxes returned" value={draft} min={0} max={total} onChange={setDraft} />
          <button type="button" disabled={disabled} onClick={() => { onSave(draft); setDraft(null); }}>Save count</button>
          <button type="button" onClick={() => setDraft(null)}>Cancel</button>
        </>
      )}
    </div>
  );
}
