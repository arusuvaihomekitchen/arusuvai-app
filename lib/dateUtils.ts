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
  subscription_id?: string | null;
  skip_qty?: string | number | null;
}

export type SubscriptionMeal = 'Breakfast' | 'Lunch' | 'Dinner';
type MealPlan = Pick<Subscription, 'id' | 'start_date' | 'end_date' | 'subscribe_breakfast' | 'subscribe_lunch' | 'subscribe_dinner' | 'breakfast_qty' | 'lunch_qty' | 'dinner_qty'>;

function planSkipAmount(sub: MealPlan, meal: SubscriptionMeal, skips: ApprovedSkipLike[], day: string, scheduled: number): number {
  const matching = skips.filter(skip => skip.meal_type === meal && toISTDateString(skip.date) === day);
  if (matching.some(skip => !skip.subscription_id)) return scheduled; // Existing whole-meal request.
  return Math.min(scheduled, matching.filter(skip => skip.subscription_id === sub.id)
    .reduce((sum, skip) => sum + Math.max(0, Number(skip.skip_qty) || 0), 0));
}

function nextServiceDate(day: string): string {
  const next = new Date(`${day}T12:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  if (next.getUTCDay() === 0) next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10);
}

/** Compute the projected end and, optionally, boxes scheduled on one day. */
function calculateMealPlan(
  sub: MealPlan, meal: SubscriptionMeal, approvedSkips: ApprovedSkipLike[], beforeDate?: string, requestedDate?: string,
): { end: string; quantity: number } | null {
  const enabled = meal === 'Breakfast' ? sub.subscribe_breakfast : meal === 'Lunch' ? sub.subscribe_lunch !== false : sub.subscribe_dinner;
  if (!enabled || !sub.start_date || !sub.end_date) return null;
  const start = toISTDateString(sub.start_date);
  const baseEnd = toISTDateString(sub.end_date);
  if (!start || !baseEnd) return null;
  const qtyKey = meal === 'Breakfast' ? 'breakfast_qty' : meal === 'Lunch' ? 'lunch_qty' : 'dinner_qty';
  const daily = Math.max(1, Number(sub[qtyKey]) || 1);
  const days = [...new Set(approvedSkips.filter(skip => skip.meal_type === meal && (!skip.subscription_id || skip.subscription_id === sub.id))
    .map(skip => toISTDateString(skip.date)).filter(day => day >= start && (!beforeDate || day < beforeDate)))].sort();
  let owed = 0;
  for (const day of days) {
    if (day > baseEnd) break;
    if (new Date(`${day}T12:00:00Z`).getUTCDay() !== 0) owed += planSkipAmount(sub, meal, approvedSkips, day, daily);
  }
  let end = baseEnd;
  let quantity = requestedDate && requestedDate >= start && requestedDate <= baseEnd && new Date(`${requestedDate}T12:00:00Z`).getUTCDay() !== 0 ? daily : 0;
  while (owed > 0) {
    const day = nextServiceDate(end);
    const scheduled = Math.min(daily, owed);
    if (requestedDate === day) quantity = scheduled;
    const skipped = !beforeDate || day < beforeDate ? planSkipAmount(sub, meal, approvedSkips, day, scheduled) : 0;
    owed -= scheduled - skipped;
    end = day;
  }
  return { end, quantity };
}

/** Project the final service date from approved whole or plan-specific box skips. */
export function getMealEffectiveEnd(
  sub: MealPlan,
  meal: SubscriptionMeal,
  approvedSkips: ApprovedSkipLike[],
  beforeDate?: string,
): string | null {
  return calculateMealPlan(sub, meal, approvedSkips, beforeDate)?.end ?? null;
}

export function getMealPlanQuantity(sub: MealPlan, meal: SubscriptionMeal, skips: ApprovedSkipLike[], date: string): number {
  return calculateMealPlan(sub, meal, skips, date, date)?.quantity ?? 0;
}

export function isMealPlanCurrent(
  sub: Subscription, meal: SubscriptionMeal, approvedSkips: ApprovedSkipLike[], todayStr: string = todayIST(),
): boolean {
  if (sub.status !== 'active' || toISTDateString(sub.start_date) > todayStr) return false;
  // On Sundays a plan can be active even though no box is delivered that day.
  const end = getMealEffectiveEnd(sub, meal, approvedSkips, todayStr);
  return end !== null && end >= todayStr;
}

export interface MealPlanSummary {
  status: 'active' | 'not_started' | 'expired' | 'none';
  start: string | null;
  end: string | null;
  extensionDays: number;
  remainingSkips: number;
  quantity: number;
}

/** One shared meal summary for customer and admin displays. */
export function summarizeMealPlans(
  subs: Subscription[], approvedSkips: ApprovedSkipLike[], todayStr: string = todayIST(),
): Record<SubscriptionMeal, MealPlanSummary> {
  const summaries = {} as Record<SubscriptionMeal, MealPlanSummary>;
  for (const meal of ['Breakfast', 'Lunch', 'Dinner'] as const) {
    const available = subs.filter(s => s.status === 'active' && getMealEffectiveEnd(s, meal, approvedSkips) !== null);
    const current = available.filter(s => isMealPlanCurrent(s, meal, approvedSkips, todayStr));
    const upcoming = available.filter(s => toISTDateString(s.start_date) > todayStr);
    const fallback = available.filter(s => toISTDateString(s.start_date) <= todayStr)
      .sort((a, b) => (getMealEffectiveEnd(b, meal, approvedSkips) || '').localeCompare(getMealEffectiveEnd(a, meal, approvedSkips) || ''));
    const chosen = current.length ? current : upcoming.length ? upcoming : fallback.slice(0, 1);
    const ends = chosen.map(s => getMealEffectiveEnd(s, meal, approvedSkips) || '').filter(Boolean).sort();
    const starts = chosen.map(s => toISTDateString(s.start_date)).sort();
    const end = ends.at(-1) || null;
    const longest = chosen.find(s => getMealEffectiveEnd(s, meal, approvedSkips) === end);
    let extensionDays = 0;
    if (longest && end) {
      const afterBase = new Date(`${toISTDateString(longest.end_date)}T12:00:00`);
      afterBase.setDate(afterBase.getDate() + 1);
      const finalDate = new Date(`${end}T12:00:00`);
      if (afterBase <= finalDate) extensionDays = countServiceDays(afterBase, finalDate);
    }
    const futureDays = new Set(approvedSkips.filter(skip => {
      const day = toISTDateString(skip.date);
      if (skip.meal_type !== meal || day < todayStr || new Date(`${day}T12:00:00Z`).getUTCDay() === 0) return false;
      const scheduled = chosen.reduce((sum, plan) => sum + getMealPlanQuantity(plan, meal, approvedSkips, day), 0);
      const skipped = chosen.reduce((sum, plan) => sum + planSkipAmount(plan, meal, approvedSkips, day, getMealPlanQuantity(plan, meal, approvedSkips, day)), 0);
      return scheduled > 0 && scheduled === skipped;
    }).map(skip => toISTDateString(skip.date)));
    summaries[meal] = {
      status: current.length ? 'active' : upcoming.length ? 'not_started' : available.length ? 'expired' : 'none',
      start: starts[0] || null,
      end,
      extensionDays,
      remainingSkips: futureDays.size,
      quantity: current.reduce((sum, plan) => sum + getMealPlanQuantity(plan, meal, approvedSkips, todayStr), 0),
    };
  }
  return summaries;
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
    return (['Breakfast', 'Lunch', 'Dinner'] as const)
      .some(meal => isMealPlanCurrent(s, meal, approvedSkips, todayStr));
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
