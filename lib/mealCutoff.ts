import type { DietSchedule, MealType, WeekdayName } from '@/types';

export const SERVICE_WEEKDAYS: WeekdayName[] = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

const CUTOFF_CONFIG: Record<MealType, { minutes: number; label: string }> = {
  Breakfast: { minutes: 6 * 60, label: '6:00 AM' },
  Lunch:     { minutes: 8 * 60, label: '8:00 AM' },
  Dinner:    { minutes: 15 * 60, label: '3:00 PM' },
};

/**
 * Returns YYYY-MM-DD in IST for the current instant.
 */
export function getTodayIST(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

/**
 * Returns the English weekday name in IST for a YYYY-MM-DD date string.
 */
export function getWeekdayNameIST(dateStr: string): string {
  const safe = dateStr.slice(0, 10);
  return new Date(`${safe}T12:00:00+05:30`).toLocaleDateString('en-US', {
    weekday: 'long',
    timeZone: 'Asia/Kolkata',
  });
}

/**
 * Validates whether a client can modify a meal (skip or meal choice) for the given date & meal.
 * Cutoff rules (IST): Breakfast 6:00 AM, Lunch 8:00 AM, Dinner 3:00 PM on the delivery date.
 */
export function checkMealCutoff(
  dateStr: string,
  mealType: MealType,
  now: Date = new Date()
): { allowed: boolean; cutoffLabel: string; reason?: string } {
  const cfg = CUTOFF_CONFIG[mealType];
  const target = dateStr.slice(0, 10);
  const today = now.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

  const dayOfWeek = new Date(`${target}T12:00:00+05:30`).getDay();
  if (dayOfWeek === 0) {
    return { allowed: false, cutoffLabel: cfg.label, reason: 'Sundays are not service days.' };
  }

  if (target < today) {
    return { allowed: false, cutoffLabel: cfg.label, reason: 'Cannot modify meals for past dates.' };
  }

  if (target === today) {
    const istTimeStr = now.toLocaleTimeString('en-US', { timeZone: 'Asia/Kolkata', hour12: false });
    const [hour, minute] = istTimeStr.split(':').map(Number);
    const nowMinutes = hour * 60 + minute;
    if (nowMinutes >= cfg.minutes) {
      return {
        allowed: false,
        cutoffLabel: cfg.label,
        reason: `${mealType} changes for today close at ${cfg.label} IST.`,
      };
    }
  }

  return { allowed: true, cutoffLabel: cfg.label };
}

/**
 * Resolves the effective diet ('Veg' | 'Non-Veg') for a delivery date:
 * 1. Explicit per-delivery diet_override wins.
 * 2. If client uses 'Mix & Match' and has a weekday schedule entry, use that day's choice.
 * 3. Otherwise fall back to client's diet_preference ('Non-Veg' -> 'Non-Veg', else 'Veg').
 */
export function resolveEffectiveDiet(
  dietPreference: string | null | undefined,
  dietSchedule: DietSchedule | null | undefined,
  dateStr: string,
  dietOverride?: string | null
): 'Veg' | 'Non-Veg' {
  if (dietOverride === 'Veg' || dietOverride === 'Non-Veg') {
    return dietOverride;
  }
  if (dietPreference === 'Mix & Match' && dietSchedule && typeof dietSchedule === 'object') {
    const weekday = getWeekdayNameIST(dateStr) as WeekdayName;
    const dayChoice = dietSchedule[weekday];
    if (dayChoice === 'Veg' || dayChoice === 'Non-Veg') {
      return dayChoice;
    }
  }
  return dietPreference === 'Non-Veg' ? 'Non-Veg' : 'Veg';
}
