'use client';

import React, { useEffect, useState } from 'react';
import Badge from '@/components/ui/Badge';
import Modal from '@/components/ui/Modal';
import Button from '@/components/ui/Button';
import QuantityStepper from '@/components/ui/QuantityStepper';
import type { SkipRequest } from '@/types';

interface PartialSkipRow {
  id: string;
  date: string;
  meal_type: MealType;
  status: string;
  meal_qty_override: number;
  plan_qty: number;
}
interface PlanScheduleRow {
  date: string;
  meal_type: MealType;
  meal_qty: number;
  subscription_id: string;
  plan_type: string;
  plan_number: number;
  plan_start: string;
  plan_end: string;
}
interface PlanSkipRow extends PlanScheduleRow {
  id: string;
  skip_qty: number;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  requested_at: string;
}
import { addServiceDays } from '@/lib/dateUtils';
import { useTranslation } from '@/i18n';

type MealType = 'Breakfast' | 'Lunch' | 'Dinner';

function todayStr() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

function tomorrowStr() {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

function formatDateLabel(iso: string) {
  return new Date(iso).toLocaleDateString('en-IN', {
    weekday: 'short', day: 'numeric', month: 'short', year: 'numeric',
    timeZone: 'Asia/Kolkata',
  });
}

const MONTHS = {
  en: [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'
  ],
  ta: [
    'ஜனவரி', 'பிப்ரவரி', 'மார்ச்', 'ஏப்ரல்', 'மே', 'ஜூன்',
    'ஜூலை', 'ஆகஸ்ட்', 'செப்டம்பர்', 'அக்டோபர்', 'நவம்பர்', 'டிசம்பர்'
  ]
};

const WEEKDAYS = {
  en: ['M', 'T', 'W', 'T', 'F', 'S', 'S'],
  ta: ['தி', 'செ', 'பு', 'வி', 'வெ', 'ச', 'ஞ']
};

export default function SkipMealPage() {
  const { t, locale } = useTranslation();
  const [subscriptionState, setSubscriptionState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [sub, setSub] = useState<any | null>(null);
  const [selectedDates, setSelectedDates] = useState<string[]>([]);
  const [selectedMeals, setSelectedMeals] = useState<MealType[]>([]);
  const [multiple, setMultiple] = useState(false);
  const [amounts, setAmounts] = useState<Record<string, number>>({});
  const [schedule, setSchedule] = useState<Record<string, number>>({});
  const [planSchedule, setPlanSchedule] = useState<PlanScheduleRow[]>([]);
  const [selectedPlans, setSelectedPlans] = useState<Record<string, boolean>>({});
  const [refresh, setRefresh] = useState(0);
  const [scheduleError, setScheduleError] = useState('');
  const [checking, setChecking] = useState(false);
  const [requests, setRequests] = useState<SkipRequest[]>([]);
  const [planSkips, setPlanSkips] = useState<PlanSkipRow[]>([]);
  const [partialSkips, setPartialSkips] = useState<PartialSkipRow[]>([]);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  // Calendar states
  const [currentYear, setCurrentYear] = useState<number>(() => new Date().getFullYear());
  const [currentMonth, setCurrentMonth] = useState<number>(() => new Date().getMonth());

  // Define date limits derived from subscription
  const minDateStr = sub && sub.start_date.slice(0, 10) > todayStr() ? sub.start_date.slice(0, 10) : todayStr();
  const skipsCount = requests.filter(r => r.status === 'approved').length;
  const maxDateStr = sub ? (sub.meal_summaries ? sub.calendar_end : addServiceDays(sub.calendar_end || sub.end_date, skipsCount).toISOString().slice(0, 10)) : '';

  const loadSkipData = () => {
    fetch('/api/client/skip-requests', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => {
        setRequests(d.data ?? []);
        setPartialSkips(d.partialSkips ?? []);
        setPlanSkips(d.planSkips ?? []);
        if (!d.success) setError('Could not load your skip history. Please refresh.');
      }).catch(() => setError('Could not load your skip history. Please refresh.'));
  };

  useEffect(() => {
    loadSkipData();

    fetch('/api/client/subscription')
      .then((r) => r.json())
      .then((d) => {
        if (!d.success) throw new Error('Subscription unavailable');
        setSubscriptionState('ready');
        setSub(d.data);
        if (d.data) {
          const today = todayStr();
          const start = d.data.start_date.slice(0, 10);
          const defaultDate = start > today ? start : today;
          
          // Verify default date is not a Sunday
          const isSun = new Date(defaultDate + 'T12:00:00').getDay() === 0;
          if (!isSun) {
            setSelectedDates([defaultDate]);
          } else {
            const nextD = new Date(defaultDate + 'T12:00:00');
            nextD.setDate(nextD.getDate() + 1);
            setSelectedDates([nextD.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })]);
          }
          setSelectedMeals([]);

          // Set calendar month and year to default date month/year
          const [defaultYr, defaultMon] = defaultDate.split('-').map(Number);
          setCurrentYear(defaultYr);
          setCurrentMonth(defaultMon - 1);
        }
      }).catch(() => setSubscriptionState('failed'));
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams();
    selectedDates.forEach(date => params.append('date', date));
    setSchedule({});
    setPlanSchedule([]);
    setScheduleError('');
    setChecking(selectedDates.length > 0);
    if (!selectedDates.length) return;
    fetch('/api/client/skip-requests?' + params, { signal: controller.signal, cache: 'no-store' })
      .then(r => r.json())
      .then(result => {
        if (controller.signal.aborted) return;
        if (!result.success) throw new Error(result.error);
        const next: Record<string, number> = {};
        for (const row of result.data) next[row.date + row.meal_type] = (next[row.date + row.meal_type] || 0) + row.meal_qty;
        setPlanSchedule(result.data);
        setSchedule(next);
      }).catch(() => {
        if (!controller.signal.aborted) setScheduleError('Could not load scheduled boxes.');
      }).finally(() => { if (!controller.signal.aborted) setChecking(false); });
    return () => controller.abort();
  }, [selectedDates, refresh]);

  const toggleMeal = (meal: MealType) => {
    setError('');
    setSelectedMeals(prev => prev.includes(meal) ? prev.filter(m => m !== meal) : [...prev, meal]);
  };

  const toggleDate = (dStr: string) => {
    setError('');
    setSuccessMsg('');
    setAmounts({});
    setSelectedPlans({});
    setSelectedMeals([]);
    if (!multiple) {
      setSelectedDates([dStr]);
      return;
    }
    const targetDate = new Date(dStr + 'T12:00:00');
    if (targetDate.getDay() === 0) {
      setError(t('skip.sundayError'));
      return;
    }
    if (selectedDates.length >= 62 && !selectedDates.includes(dStr)) {
      setError('Choose up to 62 dates at once.');
      return;
    }
    setSelectedDates((prev) => {
      if (prev.includes(dStr)) {
        return prev.filter((x) => x !== dStr);
      } else {
        return [...prev, dStr];
      }
    });
  };

  const toKolkataDateStr = (d: Date) => {
    return d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  };

  const getDaysInMonth = (year: number, month: number) => {
    const firstDay = new Date(year, month, 1, 12, 0, 0);
    const days = [];
    
    // getDay() is 0 for Sunday, 1 for Monday, ..., 6 for Saturday
    const firstDayOfWeek = firstDay.getDay();
    // Monday = 0, Sunday = 6
    const prefixDays = firstDayOfWeek === 0 ? 6 : firstDayOfWeek - 1;
    
    const prevMonthLast = new Date(year, month, 0, 12, 0, 0).getDate();
    for (let i = prefixDays - 1; i >= 0; i--) {
      days.push({
        date: new Date(year, month - 1, prevMonthLast - i, 12, 0, 0),
        isCurrentMonth: false,
      });
    }
    
    const currentMonthLast = new Date(year, month + 1, 0, 12, 0, 0).getDate();
    for (let i = 1; i <= currentMonthLast; i++) {
      days.push({
        date: new Date(year, month, i, 12, 0, 0),
        isCurrentMonth: true,
      });
    }
    
    const totalCells = days.length <= 35 ? 35 : 42;
    const remaining = totalCells - days.length;
    for (let i = 1; i <= remaining; i++) {
      days.push({
        date: new Date(year, month + 1, i, 12, 0, 0),
        isCurrentMonth: false,
      });
    }
    return days;
  };

  const minDate = new Date(minDateStr + 'T12:00:00');
  const maxDate = maxDateStr ? new Date(maxDateStr + 'T12:00:00') : null;

  const isPrevDisabled = () => {
    const minYr = minDate.getFullYear();
    const minMon = minDate.getMonth();
    return currentYear < minYr || (currentYear === minYr && currentMonth <= minMon);
  };

  const isNextDisabled = () => {
    if (!maxDate) return false;
    const maxYr = maxDate.getFullYear();
    const maxMon = maxDate.getMonth();
    return currentYear > maxYr || (currentYear === maxYr && currentMonth >= maxMon);
  };

  const handlePrevMonth = () => {
    setCurrentMonth((prev) => {
      if (prev === 0) {
        setCurrentYear((y) => y - 1);
        return 11;
      }
      return prev - 1;
    });
  };

  const handleNextMonth = () => {
    setCurrentMonth((prev) => {
      if (prev === 11) {
        setCurrentYear((y) => y + 1);
        return 0;
      }
      return prev + 1;
    });
  };

  const getLocalizedMealName = (m: string) => {
    if (m === 'Breakfast') return t('meal.breakfast');
    if (m === 'Lunch') return t('meal.lunch');
    return t('meal.dinner');
  };

  const getStatusLabel = (status: string) => {
    if (status === 'approved') return t('meal.status.skipped'); // "Admin Acknowledged"
    if (status === 'pending') return t('skip.pending');
    if (status === 'rejected') return t('skip.rejected');
    return status;
  };

  function handleRequestClick() {
    setError('');
    setSuccessMsg('');
    if (selectedDates.length === 0) {
      setError(t('skip.noDates'));
      return;
    }
    if (selectedMeals.length === 0) {
      setError(t('skip.selectMeal'));
      return;
    }

    if (requestsToSubmit.length === 0) {
      setError('Choose a plan for each skip request.');
      return;
    }

    setShowConfirm(true);
  }

  async function submitSkip() {
    setLoading(true);
    setError('');
    try {
      const results = await Promise.all(requestsToSubmit.map(async ({ date, meal, skip, qty, subscription_id }) => {
        const label = formatDateLabel(date) + ' · ' + getLocalizedMealName(meal);
        try {
          const res = await fetch('/api/client/skip-requests', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ date, meal_type: meal, subscription_id, skip_qty: skip, expected_qty: qty }),
          });
          const data = await res.json();
          if (!res.ok || !data.success) return { date, meal, error: label + ' — ' + (data.error || t('skip.failed')) };
          return { date, meal, message: label + ` — ${skip} ${skip === 1 ? 'box' : 'boxes'} awaiting approval` };
        } catch {
          return { date, meal, error: label + ' — could not confirm. Check your history and retry.' };
        }
      }));
      const failures = results.filter(r => r.error);
      setError(failures.map(r => r.error).join('\n'));
      setSuccessMsg(results.flatMap(r => r.message || []).join('\n'));
      setShowConfirm(false);
      setSelectedDates([...new Set(failures.map(r => r.date))]);
      setSelectedMeals([...new Set(failures.map(r => r.meal))]);
      setAmounts(Object.fromEntries(requestsToSubmit.filter(item =>
        failures.some(f => f.date === item.date && f.meal === item.meal)
      ).map(item => [item.key, item.skip])));
      loadSkipData();
      setSelectedPlans({});
      setRefresh(v => v + 1);
    } finally {
      setLoading(false);
    }
  }

  async function restorePartialSkip(deliveryId: string) {
    setRestoringId(deliveryId);
    setSuccessMsg('');
    setError('');
    try {
      const res = await fetch(`/api/client/skip-requests?delivery_id=${encodeURIComponent(deliveryId)}`, {
        method: 'DELETE',
      });
      const json = await res.json();
      if (json.success) {
        setSuccessMsg('Your skipped boxes have been restored.');
        setRefresh(v => v + 1);
        loadSkipData();
      } else {
        setError(json.error || 'Could not restore box count.');
      }
    } catch {
      setError('Could not restore your boxes. Please retry.');
    } finally {
      setRestoringId(null);
    }
  }

  async function cancelPlanRequest(requestId: string) {
    setRestoringId(requestId); setSuccessMsg(''); setError('');
    try {
      const res = await fetch(`/api/client/skip-requests?request_id=${encodeURIComponent(requestId)}`, { method: 'DELETE' });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || 'Could not cancel the request.');
      setSuccessMsg('Your pending skip request was cancelled.');
      setRefresh(v => v + 1); loadSkipData();
    } catch (error) { setError(error instanceof Error ? error.message : 'Could not cancel the request.'); }
    finally { setRestoringId(null); }
  }

  const getExistingSkip = (dStr: string, meal: MealType) => {
    return requests.find(
      (r) => r.status !== 'rejected' && r.date.slice(0, 10) === dStr && r.meal_type === meal
    );
  };

  const getExistingPartial = (dStr: string, meal: MealType) => {
    return partialSkips.find(
      (p) => String(p.date).slice(0, 10) === dStr && p.meal_type === meal
    );
  };

  const availablePlans = planSchedule.filter(plan => selectedDates.includes(plan.date) && selectedMeals.includes(plan.meal_type));
  const requestsToSubmit = availablePlans.flatMap(plan => {
    const key = plan.date + plan.meal_type + plan.subscription_id;
    if (!selectedPlans[key] || getExistingSkip(plan.date, plan.meal_type) || getExistingPartial(plan.date, plan.meal_type)) return [];
    return [{ date: plan.date, meal: plan.meal_type, subscription_id: plan.subscription_id, plan, key,
      qty: plan.meal_qty, skip: Math.min(plan.meal_qty, amounts[key] || 1) }];
  });

  const status = sub ? sub.status : 'expired';
  const isExpired = !sub || status === 'expired';

  const todayVal = todayStr();
  const tomorrowVal = tomorrowStr();
  const showTodayBtn = todayVal >= minDateStr && (!maxDateStr || todayVal <= maxDateStr) && new Date(todayVal + 'T00:00:00').getDay() !== 0;
  const showTomorrowBtn = tomorrowVal >= minDateStr && (!maxDateStr || tomorrowVal <= maxDateStr) && new Date(tomorrowVal + 'T00:00:00').getDay() !== 0;

  return (
    <div style={{ animation: 'fadeIn 0.3s ease' }}>
      <h1 style={{
        fontSize: 22, fontWeight: 900, color: 'var(--color-text)',
        fontFamily: 'Georgia, serif', marginBottom: 6,
      }}>
        {t('skip.title')}
      </h1>
      <p style={{ fontSize: 13, color: 'var(--color-text-muted)', marginBottom: 24, lineHeight: 1.6 }}>
        {t('skip.subtitle')}
      </p>

      {successMsg && (
        <div style={{
          background: '#EBF5EB', border: '1px solid #A8D4A8',
          borderRadius: 12, padding: '12px 16px', marginBottom: 16,
          fontSize: 13, fontWeight: 600, color: '#2C5E2E',
          display: 'flex', alignItems: 'center', gap: 8,
        }}>
          <span role="status" style={{ whiteSpace: 'pre-line' }}>✓ {successMsg}</span>
        </div>
      )}

      {subscriptionState === 'loading' ? <p role="status">Loading your plan…</p>
        : subscriptionState === 'failed' ? <div role="alert">Could not load your plan. <button onClick={() => window.location.reload()}>Retry</button></div>
        : isExpired ? (
        <div style={{
          background: '#FEF2F2', border: '1.5px solid #FECACA',
          borderRadius: 20, padding: 20, marginBottom: 16, textAlign: 'center',
        }}>
          <div style={{ fontSize: 32, marginBottom: 8 }}>⚠️</div>
          <div style={{ fontSize: 17, fontWeight: 800, color: '#DC2626', marginBottom: 6 }}>
            {t('sub.expiredTitle')}
          </div>
          <div style={{ fontSize: 13, color: '#7F1D1D', lineHeight: 1.5 }}>
            {t('skip.noActiveMsg')}
          </div>
        </div>
      ) : (
        <div className="skip-grid">
          {/* Step 1: Date */}
          <div style={sectionCard}>
            <label style={sectionLabel}>{t('skip.step1')}</label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 42, fontSize: 14 }}>
              <input type="checkbox" checked={multiple} onChange={e => {
                setMultiple(e.target.checked);
                setSelectedDates(e.target.checked ? [] : selectedDates.slice(0, 1));
                setSelectedMeals([]);
                setAmounts({});
                setSelectedPlans({});
              }} /> Select multiple dates
            </label>
            {(showTodayBtn || showTomorrowBtn) && (
              <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
                {showTodayBtn && (
                  <button
                    onClick={() => toggleDate(todayVal)}
                    style={{
                      flex: 1, padding: '10px 8px',
                      background: selectedDates.includes(todayVal) ? 'var(--color-primary)' : 'var(--color-bg)',
                      color: selectedDates.includes(todayVal) ? 'white' : 'var(--color-text-muted)',
                      border: `1.5px solid ${selectedDates.includes(todayVal) ? 'var(--color-primary)' : 'var(--color-border)'}`,
                      borderRadius: 10, fontWeight: 700, fontSize: 12, cursor: 'pointer',
                      transition: 'all 0.15s ease',
                    }}
                  >
                    {t('skip.today')}
                  </button>
                )}
                {showTomorrowBtn && (
                  <button
                    onClick={() => toggleDate(tomorrowVal)}
                    style={{
                      flex: 1, padding: '10px 8px',
                      background: selectedDates.includes(tomorrowVal) ? 'var(--color-primary)' : 'var(--color-bg)',
                      color: selectedDates.includes(tomorrowVal) ? 'white' : 'var(--color-text-muted)',
                      border: `1.5px solid ${selectedDates.includes(tomorrowVal) ? 'var(--color-primary)' : 'var(--color-border)'}`,
                      borderRadius: 10, fontWeight: 700, fontSize: 12, cursor: 'pointer',
                      transition: 'all 0.15s ease',
                    }}
                  >
                    {t('skip.tomorrow')}
                  </button>
                )}
              </div>
            )}
            <div style={{ marginBottom: 12 }}>
              {/* Calendar Header */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
                <button
                  type="button"
                  onClick={handlePrevMonth}
                  disabled={isPrevDisabled()}
                  style={{
                    width: 32, height: 32,
                    borderRadius: '50%',
                    border: '1px solid var(--color-border)',
                    background: 'white',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    cursor: 'pointer',
                    fontSize: 16,
                    fontWeight: 'bold',
                    opacity: isPrevDisabled() ? 0.3 : 1,
                    pointerEvents: isPrevDisabled() ? 'none' : 'auto',
                    transition: 'all 0.15s ease',
                  }}
                >
                  ‹
                </button>
                <span style={{ fontFamily: 'Georgia, serif', fontSize: 15, fontWeight: 800, color: 'var(--color-text)' }}>
                  {MONTHS[locale as 'en' | 'ta'][currentMonth]} {currentYear}
                </span>
                <button
                  type="button"
                  onClick={handleNextMonth}
                  disabled={isNextDisabled()}
                  style={{
                    width: 32, height: 32,
                    borderRadius: '50%',
                    border: '1px solid var(--color-border)',
                    background: 'white',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    cursor: 'pointer',
                    fontSize: 16,
                    fontWeight: 'bold',
                    opacity: isNextDisabled() ? 0.3 : 1,
                    pointerEvents: isNextDisabled() ? 'none' : 'auto',
                    transition: 'all 0.15s ease',
                  }}
                >
                  ›
                </button>
              </div>

              {/* Weekdays Row */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 6, textAlign: 'center', marginBottom: 8 }}>
                {WEEKDAYS[locale as 'en' | 'ta'].map((day, idx) => (
                  <div key={idx} style={{ fontSize: 11, fontWeight: 700, color: idx === 6 ? 'var(--color-error)' : 'var(--color-text-muted)' }}>
                    {day}
                  </div>
                ))}
              </div>

              {/* Days Grid */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 6 }}>
                {getDaysInMonth(currentYear, currentMonth).map((day, idx) => {
                  const cellDateStr = toKolkataDateStr(day.date);
                  const isSunday = day.date.getDay() === 0;
                  const isOutOfRange = cellDateStr < minDateStr || (maxDateStr && cellDateStr > maxDateStr);
                  const isValid = day.isCurrentMonth && !isSunday && !isOutOfRange;
                  const isSelected = selectedDates.includes(cellDateStr);

                  // Skips indicators
                  const skipsForDate = [...requests, ...planSkips].filter((r) => r.date.slice(0, 10) === cellDateStr);
                  const hasApproved = skipsForDate.some((r) => r.status === 'approved');
                  const hasPending = skipsForDate.some((r) => r.status === 'pending');

                  let cellStyle: React.CSSProperties = {
                    minWidth: 0, padding: 0, aspectRatio: '1',
                    borderRadius: 12,
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: 13,
                    fontWeight: 700,
                    cursor: 'pointer',
                    position: 'relative',
                    transition: 'all 0.15s ease',
                    border: 'none',
                    background: 'transparent',
                    outline: 'none',
                  };

                  if (!day.isCurrentMonth) {
                    cellStyle = {
                      ...cellStyle,
                      color: 'var(--color-text-light)',
                      opacity: 0.25,
                      cursor: 'not-allowed',
                    };
                  } else if (isSunday) {
                    cellStyle = {
                      ...cellStyle,
                      color: 'var(--color-error)',
                      background: '#FEF2F2',
                      opacity: 0.5,
                      cursor: 'not-allowed',
                    };
                  } else if (isOutOfRange) {
                    cellStyle = {
                      ...cellStyle,
                      color: 'var(--color-text-light)',
                      opacity: 0.3,
                      cursor: 'not-allowed',
                    };
                  } else if (isSelected) {
                    cellStyle = {
                      ...cellStyle,
                      color: 'white',
                      background: 'var(--color-primary)',
                      boxShadow: '0 2px 6px rgba(44,94,46,0.2)',
                    };
                  } else {
                    cellStyle = {
                      ...cellStyle,
                      color: 'var(--color-text)',
                      background: 'var(--color-bg)',
                      border: '1px solid var(--color-border)',
                    };
                  }

                  return (
                    <button
                      key={idx}
                      type="button"
                      disabled={!isValid} aria-label={formatDateLabel(cellDateStr)} aria-pressed={isSelected}
                      onClick={() => toggleDate(cellDateStr)}
                      style={cellStyle}
                    >
                      <span>{day.date.getDate()}</span>
                      
                      {/* Existing skip dots */}
                      {day.isCurrentMonth && (hasApproved || hasPending) && (
                        <span style={{
                          position: 'absolute',
                          bottom: 4,
                          width: 5,
                          height: 5,
                          borderRadius: '50%',
                          background: isSelected ? 'var(--color-accent)' : (hasApproved ? 'var(--color-text-muted)' : 'var(--color-accent)'),
                        }} />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Display list of selected dates */}
            {selectedDates.length > 0 && (
              <div style={{ marginTop: 12 }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--color-text-muted)', textTransform: 'uppercase', marginBottom: 6 }}>
                  {t('skip.selectedDates')}
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {selectedDates.map((dStr) => (
                    <div key={dStr} style={{
                      background: 'var(--color-primary-light)',
                      border: '1.5px solid var(--color-primary)',
                      borderRadius: 10,
                      padding: '6px 12px',
                      fontSize: 12,
                      fontWeight: 700,
                      color: 'var(--color-primary)',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                    }}>
                      <span>{formatDateLabel(dStr)}</span>
                      <button
                        type="button"
                        aria-label={`Remove ${formatDateLabel(dStr)}`} onClick={() => setSelectedDates(prev => prev.filter(d => d !== dStr))}
                        style={{
                          background: 'none',
                          border: 'none',
                          color: '#DC2626',
                          cursor: 'pointer',
                          fontWeight: 'bold',
                          padding: 0,
                          fontSize: 12,
                        }}
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div>
          {/* Step 2: Meal */}
          <div style={sectionCard}>
            <label style={sectionLabel}>{t('skip.step2')}</label>
            {checking && <p role="status">Checking scheduled meals…</p>}
            {scheduleError && <p role="alert">{scheduleError} <button onClick={() => setRefresh(v => v + 1)}>Retry</button></p>}
            {!checking && !scheduleError && !Object.keys(schedule).length && (
              <p>{selectedDates.length ? 'No available meals on these dates.' : 'Select a date to see scheduled meals.'}</p>
            )}
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {([['Breakfast', '☕'], ['Lunch', '🍱'], ['Dinner', '🌙']] as [MealType, string][])
                .filter(([meal]) => selectedDates.some(date => schedule[date + meal]))
                .map(([m, icon]) => {
                  const isSel = selectedMeals.includes(m);
                  const planQty = selectedDates.length === 1 ? schedule[selectedDates[0] + m] : 0;
                  return (
                    <button
                      key={m}
                      aria-pressed={isSel} onClick={() => toggleMeal(m)}
                      style={{
                        flex: 1, padding: '14px 8px',
                        background: isSel ? 'var(--color-primary)' : 'var(--color-bg)',
                        color: isSel ? 'white' : 'var(--color-text-muted)',
                        border: `1.5px solid ${isSel ? 'var(--color-primary)' : 'var(--color-border)'}`,
                        borderRadius: 12, fontWeight: 700, fontSize: 14, cursor: 'pointer',
                        display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4,
                        transition: 'all 0.15s ease',
                      }}
                    >
                      <span style={{ fontSize: 22 }}>{icon}</span>
                      <span>{getLocalizedMealName(m)}</span>
                      {planQty > 1 && (
                        <span style={{
                          fontSize: 10.5,
                          fontWeight: 700,
                          opacity: isSel ? 0.9 : 0.75,
                        }}>
                          ×{planQty} boxes
                        </span>
                      )}
                    </button>
                  );
                })}
            </div>

            {availablePlans.map(plan => {
              const key = plan.date + plan.meal_type + plan.subscription_id;
              const selected = !!selectedPlans[key];
              const skip = Math.min(plan.meal_qty, amounts[key] || 1);
              return <div className="skip-count" key={key}>
                <div>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <input type="checkbox" checked={selected} onChange={e => setSelectedPlans(prev => ({ ...prev, [key]: e.target.checked }))} />
                    <b>{getLocalizedMealName(plan.meal_type)} · {formatDateLabel(plan.date)}</b>
                  </label>
                  <div>Plan {plan.plan_number} · {plan.plan_type || 'Plan'} · {formatDateLabel(plan.plan_start)} – {formatDateLabel(plan.plan_end)} · {plan.meal_qty} {plan.meal_qty === 1 ? 'box' : 'boxes'}</div>
                  {selected && <div>Request approval to skip {skip} {skip === 1 ? 'box' : 'boxes'} from this plan.</div>}
                </div>
                {selected && plan.meal_qty > 1 && <label>Boxes to skip
                  <QuantityStepper ariaLabel={`${plan.meal_type} boxes to skip for plan starting ${plan.plan_start} on ${plan.date}`} value={skip} min={1} max={plan.meal_qty}
                    onChange={value => setAmounts(prev => ({ ...prev, [key]: value }))} />
                </label>}
              </div>;
            })}
            {!checking && selectedDates.flatMap(date => selectedMeals.map(meal =>
              !schedule[date + meal] && <p key={date + meal}>{meal} unavailable on {formatDateLabel(date)}</p>
            ))}
          </div>

          {/* Error */}
          {error && (
            <div style={{
              background: '#FEF2F2', border: '1px solid #FECACA',
              borderRadius: 12, padding: '10px 14px', marginBottom: 12,
              fontSize: 13, fontWeight: 600, color: '#DC2626',
            }}>
              <span role="alert" style={{ whiteSpace: 'pre-line' }}>⚠ {error}</span>
            </div>
          )}

          {/* Existing skips warning */}
          {selectedDates.flatMap((d) => 
            selectedMeals.map((m) => {
              const skip = getExistingSkip(d, m);
              const partial = getExistingPartial(d, m);
              if (skip) {
                return (
                  <div key={`${d}-${m}`} style={{
                    background: '#F7F8F5', border: '1.5px solid var(--color-border)',
                    borderRadius: 12, padding: '12px 16px', marginBottom: 12,
                    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                  }}>
                    <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text-muted)' }}>
                      {t('skip.alreadyRequested', { meal: getLocalizedMealName(m) })} ({formatDateLabel(d)})
                    </div>
                    <Badge variant={skip.status === 'approved' ? 'skipped' : skip.status}>
                      {getStatusLabel(skip.status)}
                    </Badge>
                  </div>
                );
              }
              if (partial) {
                const skippedCount = Math.max(0, partial.plan_qty - partial.meal_qty_override);
                return (
                  <div key={`${d}-${m}-partial`} style={{
                    background: '#FEF3C7', border: '1.5px solid #FDE68A',
                    borderRadius: 12, padding: '10px 14px', marginBottom: 12,
                    fontSize: 12.5, fontWeight: 700, color: '#92400E',
                  }}>
                    ℹ️ {getLocalizedMealName(m)} on {formatDateLabel(d)} currently delivers {partial.meal_qty_override} of {partial.plan_qty} boxes ({skippedCount} skipped). Restore it below before changing the count.
                  </div>
                );
              }
              return null;
            })
          )}

          {requestsToSubmit.length > 0 && (
            <Button
              variant="accent"
              fullWidth
              onClick={handleRequestClick}
            >
              {t('skip.requestBtn')} ({requestsToSubmit.length}) →
            </Button>
          )}
          </div>
        </div>
      )}

      {/* Partial box skips */}
      {partialSkips.length > 0 && (
        <div style={{ marginTop: 28 }}>
          <h3 style={{
            fontSize: 12, fontWeight: 700, color: 'var(--color-text-muted)',
            textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 12,
          }}>
            Partial Box Skips
          </h3>
          {partialSkips.map((p) => {
            const skippedCount = Math.max(0, p.plan_qty - p.meal_qty_override);
            const canUndo = ['pending', 'assigned'].includes(p.status) && String(p.date).slice(0, 10) >= todayVal;
            return (
              <div
                key={p.id}
                style={{
                  background: 'white',
                  border: '1.5px solid #FDE68A',
                  borderRadius: 12, padding: '13px 16px',
                  marginBottom: 8,
                  display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap',
                }}
              >
                <div>
                  <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--color-text)' }}>
                    {getLocalizedMealName(p.meal_type)} — {formatDateLabel(p.date)}
                  </div>
                  <div style={{ fontSize: 11.5, color: '#92400E', fontWeight: 600, marginTop: 2 }}>
                    Skipped {skippedCount} {skippedCount === 1 ? 'box' : 'boxes'} · Delivering {p.meal_qty_override} of {p.plan_qty}
                  </div>
                </div>
                {canUndo ? (
                  <button
                    type="button"
                    disabled={restoringId === p.id}
                    onClick={() => restorePartialSkip(p.id)}
                    style={{
                      padding: '6px 10px',
                      borderRadius: 8,
                      border: '1px solid #D1D5DB',
                      background: '#F9FAFB',
                      color: '#374151',
                      fontSize: 11.5,
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    {restoringId === p.id ? 'Restoring…' : `Restore ${p.plan_qty} boxes`}
                  </button>
                ) : (
                  <Badge variant="pending">Partial</Badge>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* My Skip Requests */}
      {planSkips.length > 0 && <div style={{ marginTop: 28 }}>
        <h3 style={{ fontSize: 12, fontWeight: 700, color: 'var(--color-text-muted)', textTransform: 'uppercase', marginBottom: 12 }}>Plan skip requests</h3>
        {planSkips.map(request => <div key={request.id} style={{ background: 'white', border: '1.5px solid var(--color-border)', borderRadius: 12, padding: '13px 16px', marginBottom: 8 }}>
          <b>{getLocalizedMealName(request.meal_type)} — {formatDateLabel(request.date)}</b>
          <div>Plan {request.plan_number} · {request.plan_type || 'Plan'} · {formatDateLabel(request.plan_start)} – {formatDateLabel(request.plan_end)} · {request.skip_qty} {request.skip_qty === 1 ? 'box' : 'boxes'}</div>
          <Badge variant={request.status === 'approved' ? 'skipped' : request.status === 'cancelled' ? 'rejected' : request.status}>{getStatusLabel(request.status)}</Badge>
          {request.status === 'pending' && <button type="button" disabled={restoringId === request.id} onClick={() => cancelPlanRequest(request.id)} style={{ marginLeft: 8 }}>Cancel request</button>}
        </div>)}
      </div>}
      {requests.length > 0 && (
        <div style={{ marginTop: 28 }}>
          <h3 style={{
            fontSize: 12, fontWeight: 700, color: 'var(--color-text-muted)',
            textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 12,
          }}>
            {t('skip.myRequests')}
          </h3>
          {requests.map((r) => (
            <div
              key={r.id}
              style={{
                background: 'white',
                border: `1.5px solid ${r.status === 'pending' ? '#FEF3DC' : 'var(--color-border)'}`,
                borderRadius: 12, padding: '13px 16px',
                marginBottom: 8,
                display: 'flex', alignItems: 'center', justifyContent: 'space-between',
              }}
            >
              <div>
                <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--color-text)' }}>
                  {getLocalizedMealName(r.meal_type as MealType)} — {formatDateLabel(r.date)}
                </div>
                <div style={{ fontSize: 11, color: 'var(--color-text-light)', marginTop: 2 }}>
                  {t('skip.requestedAt', { date: formatDateLabel(r.requested_at) })}
                </div>
              </div>
              <Badge variant={r.status === 'approved' ? 'skipped' : r.status}>
                {getStatusLabel(r.status)}
              </Badge>
            </div>
          ))}
        </div>
      )}

      {/* Confirm Modal */}
      <Modal open={showConfirm} onClose={() => !loading && setShowConfirm(false)}>
        <div style={{ textAlign: 'center', marginBottom: 20 }}>
          <div style={{ fontSize: 44, marginBottom: 10 }}>⏭</div>
          <h3 style={{ fontSize: 19, fontWeight: 800, color: 'var(--color-text)', margin: '0 0 8px' }}>
            {t('skip.confirmTitle')}
          </h3>
          <div style={{ maxHeight: '43vh', overflowY: 'auto' }}>
            {requestsToSubmit.map(({ date, meal, plan, key, skip }) => (
              <div key={key} style={{ marginTop: 12, fontSize: 14 }}>
                <b>{formatDateLabel(date)} · {getLocalizedMealName(meal)}</b>
                <p>Plan {plan.plan_number} ({formatDateLabel(plan.plan_start)} – {formatDateLabel(plan.plan_end)}): request approval to skip {skip} {skip === 1 ? 'box' : 'boxes'}.</p>
              </div>
            ))}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <Button variant="ghost" fullWidth disabled={loading} onClick={() => setShowConfirm(false)}>{t('common.cancel')}</Button>
          <Button variant="primary" fullWidth loading={loading} onClick={submitSkip}>{t('skip.confirmBtn')}</Button>
        </div>
      </Modal>
    </div>
  );
}

const sectionCard: React.CSSProperties = {
  background: 'white',
  border: '1.5px solid var(--color-border)',
  borderRadius: 16, padding: 16, marginBottom: 14,
};

const sectionLabel: React.CSSProperties = {
  display: 'block',
  fontSize: 11, fontWeight: 700,
  color: 'var(--color-text-muted)',
  textTransform: 'uppercase', letterSpacing: '0.08em',
  marginBottom: 10,
};
