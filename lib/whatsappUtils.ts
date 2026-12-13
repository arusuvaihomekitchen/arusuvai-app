export interface ReminderMessageParams {
  name: string;
  mealType?: string;
  daysLeft?: number | null;
  endDate?: string | null;
  mealsSummary?: string;
  isExpired?: boolean;
}

/**
 * Normalizes a phone number into digits suitable for https://wa.me/<digits>.
 * Defaults 10-digit Indian numbers to country code 91.
 */
export function normalizeWhatsAppPhone(phone?: string | null): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, '');
  if (!digits) return null;
  if (digits.length === 10) return `91${digits}`;
  if (digits.length >= 11) return digits;
  return null;
}

function formatReadableDate(dateStr?: string | null): string {
  if (!dateStr) return 'soon';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  });
}

/**
 * Generates a simple English WhatsApp renewal reminder message with client name & date info.
 */
export function buildRenewalReminderMessage({
  name,
  mealType = 'meal',
  daysLeft,
  endDate,
  mealsSummary,
  isExpired = false,
}: ReminderMessageParams): string {
  const formattedEnd = formatReadableDate(endDate);
  const planLabel = mealsSummary ? `(${mealsSummary})` : mealType === 'All' ? 'meal' : `${mealType} meal`;

  if (isExpired) {
    return `Hello ${name}, your ${planLabel} subscription ended on ${formattedEnd}. Please contact us to renew your plan. Thank you - Arusuvai.`;
  }

  if (typeof daysLeft === 'number' && daysLeft >= 0) {
    const dayWord = daysLeft === 1 ? '1 day' : `${daysLeft} days`;
    return `Hello ${name}, your ${planLabel} subscription has ${dayWord} left and is ending on ${formattedEnd}. Please contact us for renewal. Thank you - Arusuvai.`;
  }

  return `Hello ${name}, your ${planLabel} subscription is ending on ${formattedEnd}. Please contact us for renewal. Thank you - Arusuvai.`;
}

/**
 * Builds a clickable wa.me URL for a given phone number and pre-filled message.
 */
export function buildWhatsAppUrl(phone: string | null | undefined, message: string): string | null {
  const normalized = normalizeWhatsAppPhone(phone);
  if (!normalized) return null;
  return `https://wa.me/${normalized}?text=${encodeURIComponent(message)}`;
}
