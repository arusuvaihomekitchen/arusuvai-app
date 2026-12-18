import type { Subscription } from '@/types';

/**
 * Count service days (excluding Sundays) between two dates, inclusive.
 */
export function countServiceDays(startDate: Date, endDate: Date): number {
  let count = 0;
  const d = new Date(startDate);
  d.setHours(0, 0, 0, 0);
  const end = new Date(endDate);
  end.setHours(23, 59, 59, 999);

  while (d <= end) {
    const dow = d.getDay(); // 0 = Sunday
    if (dow !== 0) count++;
    d.setDate(d.getDate() + 1);
  }
  return count;
}

/**
 * Add service days (skipping Sundays) to a given date.
 */
export function addServiceDays(startDate: Date | string, daysToAdd: number): Date {
  const current = new Date(startDate);
  current.setHours(12, 0, 0, 0); // Avoid timezone boundary issues
  let added = 0;
  while (added < daysToAdd) {
    current.setDate(current.getDate() + 1);
    if (current.getDay() !== 0) added++; // Skip Sundays
  }
  return current;
}

/**
 * Count remaining service days from today (inclusive) to endDate.
 */
export function serviceDaysRemaining(endDate: Date): number {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  if (endDate < today) return 0;
  return countServiceDays(today, endDate);
}

/**
 * Compute subscription status from dates (not the stored status column).
 */
export function getSubscriptionStatus(
  sub: Pick<Subscription, 'start_date' | 'end_date'>
): 'active' | 'expired' | 'not_started' {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const start = new Date(sub.start_date);
  const end = new Date(sub.end_date);
  if (today < start) return 'not_started';
  if (today > end) return 'expired';
  return 'active';
}

/**
 * Format a date string (YYYY-MM-DD) as "01 Jun 2026"
 */
export function formatDate(dateStr: string): string {
  return new Date(dateStr).toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  });
}

/**
 * Format today as "Mon, 22 Jun 2026"
 */
export function formatToday(): string {
  return new Date().toLocaleDateString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  });
}

/**
 * Get today's date as YYYY-MM-DD in IST
 */
export function todayIST(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

/**
 * Normalize a Date or ISO date string into YYYY-MM-DD in IST.
 */
export function toISTDateString(value: Date | string): string {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.trim())) {
    return value.trim();
  }
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value)) {
    const d = new Date(value);
    if (!Number.isNaN(d.getTime())) {
      return d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    }
    return value.slice(0, 10);
  }
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

export interface ApprovedSkipLike {
  meal_type: string;
  date: Date | string;
  count?: string | number;
}

/**
 * Filters subscriptions down to plans that are still current (status === 'active'
 * and effective end date, including approved skips since start_date, is >= today).
 * Prevents ended historical renewals from inflating active totals into lifetime spend.
 */
export function getCurrentActiveSubscriptions<T extends Subscription>(
  subs: T[],
  approvedSkips: ApprovedSkipLike[],
  todayStr: string = todayIST()
): T[] {
  return subs.filter((s) => {
    if (s.status !== 'active' || !s.start_date || !s.end_date) return false;
    const startStr = toISTDateString(s.start_date);
    const endStr = toISTDateString(s.end_date);
    if (!endStr || startStr > todayStr) return false;
    if (endStr >= todayStr) return true;

    const enabledMeals: string[] = [];
    if (s.subscribe_breakfast) enabledMeals.push('Breakfast');
    if (s.subscribe_lunch !== false) enabledMeals.push('Lunch');
    if (s.subscribe_dinner) enabledMeals.push('Dinner');

    let maxSkipDays = 0;
    for (const meal of enabledMeals) {
      let mealSkips = 0;
      for (const sk of approvedSkips) {
        if (sk.meal_type !== meal) continue;
        const skStr = toISTDateString(sk.date);
        if (skStr >= startStr) {
          mealSkips += parseInt(String(sk.count ?? 1), 10) || 0;
        }
      }
      if (mealSkips > maxSkipDays) maxSkipDays = mealSkips;
    }

    if (maxSkipDays === 0) return false;
    const baseNoon = new Date(`${endStr}T12:00:00+05:30`);
    const adjEnd = addServiceDays(baseNoon, maxSkipDays);
    return toISTDateString(adjEnd) >= todayStr;
  });
}

/**
 * Get greeting based on time of day
 */
export function getGreeting(): string {
  const hour = new Date().toLocaleString('en-IN', {
    hour: 'numeric',
    hour12: false,
    timeZone: 'Asia/Kolkata',
  });
  const h = parseInt(hour);
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  return 'Good evening';
}
