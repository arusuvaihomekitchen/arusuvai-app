'use client';

import React from 'react';
import { SERVICE_WEEKDAYS } from '@/lib/mealCutoff';
import type { DietPreference, DietSchedule, WeekdayName } from '@/types';

interface DietSchedulePickerProps {
  dietPreference: string;
  dietSchedule: DietSchedule;
  onChangePreference: (pref: DietPreference) => void;
  onChangeSchedule: (schedule: DietSchedule) => void;
}

const PREF_OPTIONS: { value: DietPreference; label: string; badge: string }[] = [
  { value: 'Veg', label: 'Everyday Veg', badge: '🟢' },
  { value: 'Non-Veg', label: 'Everyday Non-Veg', badge: '🔴' },
  { value: 'Mix & Match', label: 'Mix & Match (Select Days)', badge: '🟢🔴' },
];

export function defaultMixSchedule(): DietSchedule {
  const out: DietSchedule = {};
  for (const day of SERVICE_WEEKDAYS) {
    out[day] = day === 'Wednesday' || day === 'Saturday' ? 'Non-Veg' : 'Veg';
  }
  return out;
}

export default function DietSchedulePicker({
  dietPreference,
  dietSchedule,
  onChangePreference,
  onChangeSchedule,
}: DietSchedulePickerProps) {
  function handlePrefSelect(pref: DietPreference) {
    onChangePreference(pref);
    if (pref === 'Mix & Match' && Object.keys(dietSchedule || {}).length === 0) {
      onChangeSchedule(defaultMixSchedule());
    }
  }

  function setDayDiet(day: WeekdayName, choice: 'Veg' | 'Non-Veg') {
    onChangeSchedule({ ...(dietSchedule || {}), [day]: choice });
  }

  return (
    <div>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        {PREF_OPTIONS.map((opt) => {
          const active = dietPreference === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              onClick={() => handlePrefSelect(opt.value)}
              style={{
                padding: '7px 12px',
                borderRadius: 10,
                border: active ? '1.5px solid var(--color-primary)' : '1.5px solid var(--color-border)',
                background: active ? 'var(--color-primary-light)' : 'white',
                color: active ? 'var(--color-primary)' : 'var(--color-text)',
                fontSize: 12.5,
                fontWeight: active ? 800 : 600,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
              }}
            >
              <span>{opt.badge}</span>
              <span>{opt.label}</span>
            </button>
          );
        })}
      </div>

      {dietPreference === 'Mix & Match' && (
        <div
          style={{
            marginTop: 10,
            padding: 12,
            borderRadius: 12,
            background: '#F9FAFB',
            border: '1px solid var(--color-border)',
          }}
        >
          <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--color-text-muted)', marginBottom: 8, textTransform: 'uppercase' }}>
            Select Veg or Non-Veg for Each Day (Mon–Sat)
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(135px, 1fr))', gap: 8 }}>
            {SERVICE_WEEKDAYS.map((day) => {
              const val = dietSchedule?.[day] || 'Veg';
              return (
                <div
                  key={day}
                  style={{
                    background: 'white',
                    border: '1px solid var(--color-border)',
                    borderRadius: 10,
                    padding: '7px 9px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                  }}
                >
                  <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--color-text)' }}>{day}</span>
                  <div style={{ display: 'flex', gap: 4 }}>
                    {(['Veg', 'Non-Veg'] as const).map((choice) => {
                      const selected = val === choice;
                      const isNonVeg = choice === 'Non-Veg';
                      return (
                        <button
                          key={choice}
                          type="button"
                          onClick={() => setDayDiet(day, choice)}
                          style={{
                            flex: 1,
                            padding: '4px 6px',
                            borderRadius: 7,
                            fontSize: 11,
                            fontWeight: 700,
                            cursor: 'pointer',
                            border: selected
                              ? `1.5px solid ${isNonVeg ? '#DC2626' : '#16A34A'}`
                              : '1px solid var(--color-border)',
                            background: selected ? (isNonVeg ? '#FEF2F2' : '#F0FDF4') : '#F9FAFB',
                            color: selected ? (isNonVeg ? '#991B1B' : '#166534') : 'var(--color-text-muted)',
                          }}
                        >
                          {isNonVeg ? '🔴 NV' : '🟢 Veg'}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
