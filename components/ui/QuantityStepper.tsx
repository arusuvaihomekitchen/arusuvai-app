'use client';

import React from 'react';

interface QuantityStepperProps {
  value: number;
  min?: number;
  max?: number;
  ariaLabel?: string;
  onChange: (next: number) => void;
}

export default function QuantityStepper({
  value,
  min = 1,
  max = 10,
  ariaLabel = 'Quantity',
  onChange,
}: QuantityStepperProps) {
  const safeVal = Math.min(max, Math.max(min, Number(value) || min));

  return (
    <div
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        border: '1.5px solid var(--color-border)',
        borderRadius: 9,
        background: 'white',
        overflow: 'hidden',
      }}
    >
      <button
        type="button"
        onClick={() => onChange(Math.max(min, safeVal - 1))}
        disabled={safeVal <= min}
        aria-label={`Decrease ${ariaLabel}`}
        style={{
          width: 32,
          height: 32,
          border: 'none',
          background: safeVal <= min ? '#F9FAFB' : '#F3F4F6',
          color: safeVal <= min ? '#9CA3AF' : '#111827',
          fontSize: 16,
          fontWeight: 800,
          cursor: safeVal <= min ? 'not-allowed' : 'pointer',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          lineHeight: 1,
        }}
      >
        −
      </button>
      <input
        type="text"
        inputMode="numeric"
        pattern="[0-9]*"
        aria-label={ariaLabel}
        value={safeVal}
        onChange={(e) => {
          const digits = e.target.value.replace(/\D/g, '');
          if (!digits) {
            onChange(min);
            return;
          }
          const parsed = parseInt(digits, 10);
          if (!Number.isNaN(parsed)) {
            onChange(Math.min(max, Math.max(min, parsed)));
          }
        }}
        style={{
          width: 38,
          height: 32,
          textAlign: 'center',
          border: 'none',
          borderLeft: '1px solid var(--color-border)',
          borderRight: '1px solid var(--color-border)',
          fontSize: 13.5,
          fontWeight: 800,
          color: 'var(--color-text)',
          background: 'white',
          outline: 'none',
          padding: 0,
        }}
      />
      <button
        type="button"
        onClick={() => onChange(Math.min(max, safeVal + 1))}
        disabled={safeVal >= max}
        aria-label={`Increase ${ariaLabel}`}
        style={{
          width: 32,
          height: 32,
          border: 'none',
          background: safeVal >= max ? '#F9FAFB' : '#EEF7EE',
          color: safeVal >= max ? '#9CA3AF' : '#1E4020',
          fontSize: 16,
          fontWeight: 800,
          cursor: safeVal >= max ? 'not-allowed' : 'pointer',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          lineHeight: 1,
        }}
      >
        +
      </button>
    </div>
  );
}
