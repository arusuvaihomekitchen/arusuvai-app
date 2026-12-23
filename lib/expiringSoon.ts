import { addServiceDays, countServiceDays, type MealPlanSummary, type SubscriptionMeal } from './dateUtils';

type ExpiryClient = {
  is_active: boolean;
  meal_summaries?: Record<SubscriptionMeal, MealPlanSummary>;
  start_date?: string | null;
  end_date?: string | null;
  subscribe_breakfast?: boolean;
  subscribe_lunch?: boolean;
  subscribe_dinner?: boolean;
  lunch_start?: string | null; lunch_end?: string | null; lunch_skips?: string | number; lunch_rem_skips?: string | number;
  dinner_start?: string | null; dinner_end?: string | null; dinner_skips?: string | number; dinner_rem_skips?: string | number;
  bfast_start?: string | null; bfast_end?: string | null; breakfast_skips?: string | number; breakfast_rem_skips?: string | number;
};

export const EXPIRING_SOON_DAYS = 5;

/** Shared by the screen and CSV: only a currently active meal may qualify. */
export function isClientExpiringSoon(client: ExpiryClient, today: string): boolean {
  if (!client.is_active) return false;
  return (['Breakfast', 'Lunch', 'Dinner'] as const).some(meal => {
    const summary = client.meal_summaries?.[meal];
    let start: string | null | undefined;
    let end: string | null | undefined;
    let remainingSkips: number;
    if (client.meal_summaries) {
      if (!summary || summary.status !== 'active') return false;
      ({ start, end, remainingSkips } = summary);
    } else {
      const prefix = meal === 'Breakfast' ? 'bfast' : meal === 'Lunch' ? 'lunch' : 'dinner';
      const enabled = meal === 'Breakfast' ? client.subscribe_breakfast === true
        : meal === 'Lunch' ? client.subscribe_lunch !== false : client.subscribe_dinner !== false;
      if (!enabled) return false;
      start = client[`${prefix}_start`] || client.start_date;
      const baseEnd = client[`${prefix}_end`] || client.end_date;
      if (!baseEnd) return false;
      const skipPrefix = meal === 'Breakfast' ? 'breakfast' : meal === 'Lunch' ? 'lunch' : 'dinner';
      const extra = Number(client[`${skipPrefix}_skips`]) || 0;
      end = addServiceDays(`${baseEnd.slice(0, 10)}T12:00:00`, extra).toLocaleDateString('en-CA');
      remainingSkips = Number(client[`${skipPrefix}_rem_skips`]) || 0;
    }
    if (!start || !end || start.slice(0, 10) > today || end.slice(0, 10) < today) return false;
    const remaining = Math.max(0, countServiceDays(new Date(`${today}T12:00:00`), new Date(`${end.slice(0, 10)}T12:00:00`)) - remainingSkips);
    return remaining <= EXPIRING_SOON_DAYS;
  });
}
