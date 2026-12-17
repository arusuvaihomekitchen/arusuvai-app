'use client';

import React, { useState } from 'react';
import dynamic from 'next/dynamic';

const LocationMapPicker = dynamic(() => import('@/components/public/LocationMapPicker'), {
  ssr: false,
  loading: () => (
    <div
      style={{
        marginTop: 10,
        padding: 18,
        borderRadius: 12,
        background: '#F9FBF9',
        border: '1px solid #D5E5D5',
        fontSize: 12,
        color: '#5C6E5C',
        textAlign: 'center',
      }}
    >
      Loading interactive map…
    </div>
  ),
});

interface MapPickerToggleProps {
  gmapLink: string;
  areaHint?: string;
  onSelectLink: (link: string) => void;
}

export default function MapPickerToggle({ gmapLink, areaHint, onSelectLink }: MapPickerToggleProps) {
  const [open, setOpen] = useState(false);

  return (
    <div style={{ marginTop: 6 }}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        style={{
          padding: '5px 10px',
          borderRadius: 8,
          border: '1px solid #C8D8C8',
          background: open ? '#FEE2E2' : '#EEF7EE',
          color: open ? '#991B1B' : '#1E4020',
          fontSize: 11.5,
          fontWeight: 700,
          cursor: 'pointer',
        }}
      >
        {open ? '✕ Hide Map' : '📍 Pick on Map'}
      </button>

      {open && (
        <LocationMapPicker
          gmapLink={gmapLink}
          areaHint={areaHint}
          onSelectLink={onSelectLink}
        />
      )}
    </div>
  );
}
