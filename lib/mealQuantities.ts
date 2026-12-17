import type { MealType } from '@/types';

export const quantityKeys = {
  Breakfast: 'breakfast_qty',
  Lunch: 'lunch_qty',
  Dinner: 'dinner_qty',
} as const;

export type MealQuantities = Record<typeof quantityKeys[MealType], number>;

export const defaultQuantities: MealQuantities = { breakfast_qty: 1, lunch_qty: 1, dinner_qty: 1 };

export function requestedQuantities(input: Partial<MealQuantities>, meals: readonly string[]) {
  const quantities = { ...defaultQuantities };
  for (const [meal, key] of Object.entries(quantityKeys)) {
    if (!meals.includes(meal) || input[key] === undefined) continue;
    const value = input[key];
    if (!Number.isInteger(value) || value < 1 || value > 10) return null;
    quantities[key] = value;
  }
  return quantities;
}

export function describeMeals(request: Partial<MealQuantities> & { meal_types: MealType[] }) {
  return request.meal_types.map(meal => `${meal} ×${request[quantityKeys[meal]] ?? 1}`).join(', ');
}
