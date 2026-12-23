// ================================================================
// ARUSUVAI — TypeScript Types
// ================================================================

export type Role = 'client' | 'admin' | 'delivery_person';
export type MealType = 'Breakfast' | 'Lunch' | 'Dinner';
export type SkipStatus = 'pending' | 'approved' | 'rejected';
export type DeliveryStatus = 'pending' | 'assigned' | 'delivered' | 'not_available' | 'skipped' | 'pending_skip';
export type SubscriptionStatus = 'active' | 'expired' | 'cancelled' | 'not_started';
export type PaymentStatus = 'paid' | 'unpaid';
export type DietPreference = 'Veg' | 'Non-Veg' | 'Mix & Match';
export type WeekdayName = 'Monday' | 'Tuesday' | 'Wednesday' | 'Thursday' | 'Friday' | 'Saturday';
export type DietSchedule = Partial<Record<WeekdayName, 'Veg' | 'Non-Veg'>>;
export type MealChoice = 'default' | 'alternative';
export type BoxReturnStatus = 'pending' | 'returned' | 'not_returned';

export interface User {
  id: string;
  name: string;
  phone_number: string;
  role: Role;
  location?: string;
  pincode?: string;
  gmap_link?: string;
  diet_preference?: DietPreference | string;
  diet_schedule?: DietSchedule;
  rice_quantity?: number | null;
  delivery_note: string;
  is_active: boolean;
  created_at: string;
}

export interface MonthlyBill {
  id: string;
  client_id: string;
  month: string;
  year: number;
  total_amount: number;
  status: PaymentStatus;
  created_at: string;
  due_date: string | null;
  paid_date: string | null;
}

export interface TodaySpecial {
  id: string;
  title: string;
  description: string;
  price: number;
  is_active: boolean;
  available_until: string | null;
  created_at: string;
}

export interface Subscription {
  id: string;
  client_id: string;
  type: string;
  amount: number;
  start_date: string;   // YYYY-MM-DD
  end_date: string;     // YYYY-MM-DD
  status: SubscriptionStatus;
  notes: string;
  subscribe_lunch?: boolean;
  subscribe_dinner?: boolean;
  subscribe_breakfast?: boolean;
  lunch_qty?: number;
  dinner_qty?: number;
  breakfast_qty?: number;
  // computed on client:
  total_service_days?: number;
  remaining_service_days?: number;
}

export interface SkipRequest {
  id: string;
  client_id: string;
  client_name?: string;
  phone_number?: string;
  date: string;
  meal_type: MealType;
  status: SkipStatus;
  is_admin_initiated: boolean;
  requested_at: string;
  approved_at: string | null;
}

export interface DailyDelivery {
  id: string;
  client_id: string;
  rice_quantity?: number | null;
  client_name?: string;
  phone_number?: string;
  location?: string;
  pincode?: string;
  gmap_link?: string;
  diet_preference?: string;
  diet_schedule?: DietSchedule;
  effective_diet?: 'Veg' | 'Non-Veg' | string;
  delivery_note_client?: string;
  delivery_person_id: string | null;
  delivery_person_name?: string;
  date: string;
  meal_type: MealType;
  status: DeliveryStatus;
  skip_request_id: string | null;
  skip_req_id?: string;
  skip_status?: string;
  assigned_at: string | null;
  delivered_at: string | null;
  delivery_note: string;
  diet_override?: string | null;
  meal_choice?: MealChoice;
  meal_choice_overridden_by_admin?: boolean;
  meal_qty?: number;
  box_return_status?: BoxReturnStatus;
  box_return_updated_at?: string | null;
}

export interface LocationFare {
  location: string;
  charge: number;
  pincode?: string | null;
}

export interface OnboardingRequest {
  breakfast_qty: number;
  lunch_qty: number;
  dinner_qty: number;
  id: string;
  name: string;
  phone_number: string;
  location: string;
  pincode: string;
  address_line?: string | null;
  gmap_link?: string | null;
  delivery_note?: string | null;
  diet_preference: DietPreference | string;
  diet_schedule: DietSchedule;
  meal_types: MealType[];
  package_id?: string | null;
  package_name?: string | null;
  estimated_amount?: number | null;
  delivery_charge?: number | null;
  preferred_start_date?: string | null;
  status: 'pending' | 'approved' | 'rejected';
  created_user_id?: string | null;
  created_at: string;
}

export interface Payment {
  id: string;
  client_id: string;
  client_name?: string;
  subscription_id: string | null;
  month: number;
  year: number;
  amount: number | null;
  paid_amount?: number | string | null;
  status: PaymentStatus;
  settled_at: string | null;
}

export interface SessionUser {
  id: string;
  name: string;
  role: Role;
  location: string;
}

export interface ApiResponse<T = unknown> {
  success: boolean;
  data?: T;
  error?: string;
}
