'use client';

import React, { useCallback, useEffect, useState } from 'react';
import DietSchedulePicker, { defaultMixSchedule } from '@/components/ui/DietSchedulePicker';
import Button from '@/components/ui/Button';
import type { DietSchedule, MealChoice, MealType } from '@/types';

interface MealOptionRow {
  meal_type: MealType;
  default_items: string[];
  alt_title: string;
  alt_items: string[];
  has_alternative: boolean;
  meal_choice: MealChoice;
  is_admin_override: boolean;
  delivery_status: string;
  can_change: boolean;
  cutoff_label: string;
  cutoff_reason?: string;
}

function getDateIST(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  // Skip Sunday automatically when picking tomorrow
  if (offsetDays > 0 && d.getDay() === 0) {
    d.setDate(d.getDate() + 1);
  }
  return d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

export default function ClientMealControls() {
  const todayIso = getDateIST(0);
  const nextServiceIso = getDateIST(1);

  const [selectedDate, setSelectedDate] = useState(todayIso);
  const [weekday, setWeekday] = useState('');
  const [effectiveDiet, setEffectiveDiet] = useState<'Veg' | 'Non-Veg'>('Veg');
  const [meals, setMeals] = useState<MealOptionRow[]>([]);
  const [loadingMeals, setLoadingMeals] = useState(true);
  const [savingMeal, setSavingMeal] = useState<string | null>(null);
  const [mealMsg, setMealMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Preferences state
  const [showPrefs, setShowPrefs] = useState(false);
  const [prefsLoading, setPrefsLoading] = useState(true);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [prefsMsg, setPrefsMsg] = useState<string | null>(null);
  const [prefs, setPrefs] = useState<{
    location: string;
    pincode: string;
    delivery_note: string;
    diet_preference: string;
    diet_schedule: DietSchedule;
  }>({
    location: '',
    pincode: '',
    delivery_note: '',
    diet_preference: 'Veg',
    diet_schedule: defaultMixSchedule(),
  });

  const loadMealOptions = useCallback(async (dateStr: string, preserveMessage = false) => {
    setLoadingMeals(true);
    if (!preserveMessage) setMealMsg(null);
    try {
      const res = await fetch(`/api/client/meal-choice?date=${dateStr}`, { cache: 'no-store' });
      const json = await res.json();
      if (json.success && json.data) {
        setWeekday(json.data.weekday);
        setEffectiveDiet(json.data.effective_diet);
        setMeals(json.data.meals ?? []);
      }
    } finally {
      setLoadingMeals(false);
    }
  }, []);

  useEffect(() => {
    loadMealOptions(selectedDate);
  }, [selectedDate, loadMealOptions]);

  useEffect(() => {
    fetch('/api/client/preferences', { cache: 'no-store' })
      .then((r) => r.json())
      .then((json) => {
        if (json.success && json.data) {
          const u = json.data;
          setPrefs({
            location: u.location || '',
            pincode: u.pincode || '',
            delivery_note: u.delivery_note || '',
            diet_preference: u.diet_preference || 'Veg',
            diet_schedule:
              u.diet_schedule && Object.keys(u.diet_schedule).length > 0
                ? u.diet_schedule
                : defaultMixSchedule(),
          });
        }
      })
      .finally(() => setPrefsLoading(false));
  }, []);

  async function chooseMeal(mealType: MealType, mealChoice: MealChoice) {
    setSavingMeal(mealType);
    setMealMsg(null);
    try {
      const res = await fetch('/api/client/meal-choice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date: selectedDate, meal_type: mealType, meal_choice: mealChoice }),
      });
      const json = await res.json();
      if (json.success) {
        await loadMealOptions(selectedDate, true);
        setMealMsg({
          type: 'ok',
          text: `${mealType} updated to ${mealChoice === 'alternative' ? 'Alternative Meal' : 'Default Meal'}.`,
        });
      } else {
        setMealMsg({ type: 'err', text: json.error || 'Could not update meal selection.' });
      }
    } finally {
      setSavingMeal(null);
    }
  }

  async function savePreferences(e: React.FormEvent) {
    e.preventDefault();
    setSavingPrefs(true);
    setPrefsMsg(null);
    try {
      const res = await fetch('/api/client/preferences', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...prefs,
          diet_schedule: prefs.diet_preference === 'Mix & Match' ? prefs.diet_schedule : {},
        }),
      });
      const json = await res.json();
      if (json.success) {
        setPrefsMsg('Preferences saved!');
        loadMealOptions(selectedDate);
      } else {
        setPrefsMsg(json.error || 'Failed to save preferences');
      }
    } finally {
      setSavingPrefs(false);
    }
  }

  return (
    <div style={{ marginTop: 22, display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Meal Selection (Default vs Alternative) */}
      <section
        style={{
          background: 'white',
          border: '1.5px solid var(--color-border)',
          borderRadius: 18,
          padding: 18,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: 'var(--color-text)', fontFamily: 'Georgia, serif' }}>
              🍽️ Choose Your Meal
            </h3>
            <p style={{ margin: '2px 0 0', fontSize: 11.5, color: 'var(--color-text-muted)' }}>
              {weekday ? `${weekday} · ` : ''}
              <span style={{ fontWeight: 700, color: effectiveDiet === 'Non-Veg' ? '#991B1B' : '#166534' }}>
                {effectiveDiet === 'Non-Veg' ? '🔴 Non-Veg' : '🟢 Veg'}
              </span>{' '}
              · No extra charge for alternative meal
            </p>
          </div>

          <div style={{ display: 'flex', gap: 6 }}>
            {[
              { label: 'Today', date: todayIso },
              { label: 'Next Day', date: nextServiceIso },
            ].map((btn) => {
              const active = selectedDate === btn.date;
              return (
                <button
                  key={btn.label}
                  type="button"
                  onClick={() => setSelectedDate(btn.date)}
                  style={{
                    padding: '6px 12px',
                    borderRadius: 9,
                    border: active ? '1.5px solid var(--color-primary)' : '1px solid var(--color-border)',
                    background: active ? 'var(--color-primary)' : 'var(--color-bg)',
                    color: active ? 'white' : 'var(--color-text)',
                    fontSize: 12,
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  {btn.label} ({btn.date.slice(5)})
                </button>
              );
            })}
          </div>
        </div>

        {mealMsg && (
          <div
            style={{
              padding: '8px 12px',
              borderRadius: 10,
              fontSize: 12.5,
              fontWeight: 600,
              marginBottom: 12,
              background: mealMsg.type === 'ok' ? '#ECFDF5' : '#FEF2F2',
              color: mealMsg.type === 'ok' ? '#166534' : '#991B1B',
              border: `1px solid ${mealMsg.type === 'ok' ? '#86EFAC' : '#FECACA'}`,
            }}
          >
            {mealMsg.text}
          </div>
        )}

        {loadingMeals ? (
          <div style={{ fontSize: 13, color: 'var(--color-text-muted)', padding: '12px 0' }}>Loading meal menu…</div>
        ) : meals.length === 0 ? (
          <div style={{ fontSize: 13, color: 'var(--color-text-muted)', padding: '8px 0' }}>
            No active meals scheduled for {selectedDate}.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {meals.map((m) => (
              <div
                key={m.meal_type}
                style={{
                  border: '1px solid var(--color-border)',
                  borderRadius: 14,
                  padding: 14,
                  background: '#FAF9F5',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
                  <div style={{ fontSize: 14, fontWeight: 800, color: 'var(--color-text)' }}>
                    {m.meal_type === 'Breakfast' ? '🍳' : m.meal_type === 'Lunch' ? '🍱' : '🌙'} {m.meal_type}
                    {m.is_admin_override && (
                      <span
                        style={{
                          marginLeft: 8,
                          fontSize: 10,
                          fontWeight: 700,
                          padding: '2px 7px',
                          borderRadius: 999,
                          background: '#FEF3C7',
                          color: '#92400E',
                          border: '1px solid #FDE68A',
                        }}
                      >
                        Set by Admin
                      </span>
                    )}
                  </div>
                  <span style={{ fontSize: 11, color: 'var(--color-text-muted)', fontWeight: 600 }}>
                    Cutoff: {m.cutoff_label} IST
                  </span>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
                  {/* Default Meal Card */}
                  <button
                    type="button"
                    disabled={!m.can_change || savingMeal === m.meal_type}
                    onClick={() => chooseMeal(m.meal_type, 'default')}
                    style={{
                      textAlign: 'left',
                      padding: 12,
                      borderRadius: 12,
                      cursor: m.can_change ? 'pointer' : 'default',
                      border: m.meal_choice === 'default' ? '2px solid var(--color-primary)' : '1px solid var(--color-border)',
                      background: m.meal_choice === 'default' ? '#F0FDF4' : 'white',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                      <span style={{ fontSize: 12.5, fontWeight: 800, color: 'var(--color-primary)' }}>
                        Default Complete Meal
                      </span>
                      {m.meal_choice === 'default' && (
                        <span style={{ fontSize: 11, fontWeight: 800, color: '#166534' }}>✓ Selected</span>
                      )}
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--color-text-muted)', lineHeight: 1.45 }}>
                      {m.default_items.length > 0 ? m.default_items.join(', ') : 'Standard daily menu'}
                    </div>
                  </button>

                  {/* Alternative Complete Meal Card */}
                  {m.has_alternative ? (
                    <button
                      type="button"
                      disabled={!m.can_change || savingMeal === m.meal_type}
                      onClick={() => chooseMeal(m.meal_type, 'alternative')}
                      style={{
                        textAlign: 'left',
                        padding: 12,
                        borderRadius: 12,
                        cursor: m.can_change ? 'pointer' : 'default',
                        border: m.meal_choice === 'alternative' ? '2px solid #D97706' : '1px solid var(--color-border)',
                        background: m.meal_choice === 'alternative' ? '#FFFBEB' : 'white',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                        <span style={{ fontSize: 12.5, fontWeight: 800, color: '#92400E' }}>
                          🔄 {m.alt_title || 'Alternative Meal'}
                        </span>
                        {m.meal_choice === 'alternative' && (
                          <span style={{ fontSize: 11, fontWeight: 800, color: '#92400E' }}>✓ Selected</span>
                        )}
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--color-text-muted)', lineHeight: 1.45 }}>
                        {m.alt_items.join(', ')}
                      </div>
                    </button>
                  ) : (
                    <div
                      style={{
                        padding: 12,
                        borderRadius: 12,
                        border: '1px dashed var(--color-border)',
                        background: '#F9FAFB',
                        fontSize: 12,
                        color: 'var(--color-text-light)',
                        display: 'flex',
                        alignItems: 'center',
                      }}
                    >
                      Only the default meal is available for this slot.
                    </div>
                  )}
                </div>

                {!m.can_change && m.cutoff_reason && (
                  <div style={{ marginTop: 8, fontSize: 11.5, fontWeight: 600, color: '#B45309' }}>
                    🔒 {m.cutoff_reason}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Food Preference & Delivery Location */}
      <section
        style={{
          background: 'white',
          border: '1.5px solid var(--color-border)',
          borderRadius: 18,
          padding: 18,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 15, fontWeight: 800, color: 'var(--color-text)' }}>
              🥗 Food Preference &amp; Delivery Location
            </h3>
            <p style={{ margin: '2px 0 0', fontSize: 12, color: 'var(--color-text-muted)' }}>
              Current: <strong>{prefs.diet_preference}</strong> · 📍 {prefs.location || 'Not set'} {prefs.pincode ? `(${prefs.pincode})` : ''}
            </p>
          </div>
          <Button type="button" size="sm" variant="ghost" onClick={() => setShowPrefs((s) => !s)}>
            {showPrefs ? 'Hide' : 'Update'}
          </Button>
        </div>

        {showPrefs && !prefsLoading && (
          <form onSubmit={savePreferences} style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div>
              <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--color-text-muted)', textTransform: 'uppercase', marginBottom: 6 }}>
                Food Preference &amp; Weekday Veg/Non-Veg Days
              </div>
              <DietSchedulePicker
                dietPreference={prefs.diet_preference}
                dietSchedule={prefs.diet_schedule}
                onChangePreference={(pref) => setPrefs((p) => ({ ...p, diet_preference: pref }))}
                onChangeSchedule={(sched) => setPrefs((p) => ({ ...p, diet_schedule: sched }))}
              />
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
              <div>
                <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: 'var(--color-text-muted)', marginBottom: 4 }}>
                  Area / Address
                </label>
                <input
                  value={prefs.location}
                  onChange={(e) => setPrefs((p) => ({ ...p, location: e.target.value }))}
                  style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: '1.5px solid var(--color-border)', fontSize: 13 }}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: 'var(--color-text-muted)', marginBottom: 4 }}>
                  Pincode
                </label>
                <input
                  value={prefs.pincode}
                  onChange={(e) => setPrefs((p) => ({ ...p, pincode: e.target.value }))}
                  style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: '1.5px solid var(--color-border)', fontSize: 13 }}
                />
              </div>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: 'var(--color-text-muted)', marginBottom: 4 }}>
                Delivery / Food Note
              </label>
              <input
                value={prefs.delivery_note}
                onChange={(e) => setPrefs((p) => ({ ...p, delivery_note: e.target.value }))}
                placeholder="e.g. Ring bell twice, less spice"
                style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: '1.5px solid var(--color-border)', fontSize: 13 }}
              />
            </div>

            {prefsMsg && (
              <div style={{ fontSize: 12.5, fontWeight: 700, color: '#166534' }}>{prefsMsg}</div>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <Button type="submit" size="sm" loading={savingPrefs}>
                Save Preferences
              </Button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}
