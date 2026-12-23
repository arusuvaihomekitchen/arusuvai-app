export interface TodayFilters {
  meal?: string;
  diet?: string;
  rice?: string;
  rider?: string;
  search?: string;
  status?: string;
}

export interface TodayFilterRow {
  meal_type: string;
  status: string;
  client_name?: string;
  phone_number?: string | null;
  location?: string | null;
  pincode?: string | null;
  delivery_person_name?: string | null;
  delivery_person_id?: string | null;
  effective_diet?: string;
  diet_override?: string | null;
  diet_preference?: string;
  rice_quantity?: number | null;
  box_return_status?: string;
  skip_req_id?: string | null;
  skip_status?: string | null;
  plan_skip_requests?: { status: string }[];
}

export const LIST_FILTERS = ['all', 'unassigned', 'assigned', 'delivered', 'skipped', 'pending_skips', 'unreturned_boxes'];
export const hasPendingRequest = (row: TodayFilterRow) => !!(row.skip_req_id && row.skip_status === 'pending')
  || !!row.plan_skip_requests?.some(request => request.status === 'pending');

/** The screen and filtered workbook use the same row-selection rules. */
export function filterTodayRows<T extends TodayFilterRow>(rows: T[], filters: TodayFilters): T[] {
  const q = filters.search?.trim().toLowerCase();
  return rows.filter(row => {
    if (filters.meal && filters.meal !== 'all' && row.meal_type !== filters.meal) return false;
    const diet = row.effective_diet || row.diet_override || (row.diet_preference === 'Non-Veg' ? 'Non-Veg' : 'Veg');
    if (filters.diet && filters.diet !== 'all' && diet !== filters.diet) return false;
    if (filters.rice && filters.rice !== 'all' && (filters.rice === 'unset' ? row.rice_quantity != null : row.rice_quantity !== Number(filters.rice))) return false;
    if (filters.rider && filters.rider !== 'all' && row.delivery_person_id !== filters.rider) return false;
    if (q && ![row.client_name, row.phone_number, row.location, row.pincode, row.delivery_person_name].some(value => value?.toLowerCase().includes(q))) return false;
    switch (filters.status) {
      case 'unassigned': return row.status === 'pending';
      case 'assigned': return row.status === 'assigned';
      case 'delivered': return row.status === 'delivered';
      case 'skipped': return row.status === 'skipped';
      case 'pending_skips': return ['pending', 'assigned'].includes(row.status) && hasPendingRequest(row);
      case 'unreturned_boxes': return ['delivered', 'not_available', 'skipped'].includes(row.status) && row.box_return_status === 'not_returned';
      default: return true;
    }
  });
}

export function validTodayFilters(filters: TodayFilters): boolean {
  return (!filters.meal || ['all', 'Breakfast', 'Lunch', 'Dinner'].includes(filters.meal))
    && (!filters.diet || ['all', 'Veg', 'Non-Veg'].includes(filters.diet))
    && (!filters.rice || ['all', 'unset', '0', '300', '500'].includes(filters.rice))
    && (!filters.status || LIST_FILTERS.includes(filters.status));
}
