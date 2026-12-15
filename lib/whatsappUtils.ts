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

export interface WhatsAppTemplates {
  whatsapp_reminder_template: string;
  whatsapp_expired_template: string;
  whatsapp_delivered_template: string;
}

export const DEFAULT_WHATSAPP_TEMPLATES: WhatsAppTemplates = {
  whatsapp_reminder_template:
    'Hello {name}, your {plan} subscription has {days} left and is ending on {end_date}. Please contact us for renewal. Thank you - Arusuvai.',
  whatsapp_expired_template:
    'Hello {name}, your {plan} subscription ended on {end_date}. Please contact us to renew your plan. Thank you - Arusuvai.',
  whatsapp_delivered_template:
    'Hello {name}, your {meal} food from Arusuvai has been delivered! Enjoy your meal.',
};

function applyTemplate(template: string, vars: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '');
}

/**
 * Generates an English WhatsApp renewal reminder message using optional Admin-configured templates.
 */
export function buildRenewalReminderMessage(
  {
    name,
    mealType = 'meal',
    daysLeft,
    endDate,
    mealsSummary,
    isExpired = false,
  }: ReminderMessageParams,
  templates?: Partial<WhatsAppTemplates>
): string {
  const formattedEnd = formatReadableDate(endDate);
  const planLabel = mealsSummary ? `(${mealsSummary})` : mealType === 'All' ? 'meal' : `${mealType} meal`;

  if (isExpired) {
    const tpl = templates?.whatsapp_expired_template?.trim() || DEFAULT_WHATSAPP_TEMPLATES.whatsapp_expired_template;
    return applyTemplate(tpl, {
      name,
      plan: planLabel,
      meal: mealType,
      days: '0 days',
      end_date: formattedEnd,
    });
  }

  if (typeof daysLeft === 'number' && daysLeft >= 0) {
    const dayWord = daysLeft === 1 ? '1 day' : `${daysLeft} days`;
    const tpl = templates?.whatsapp_reminder_template?.trim() || DEFAULT_WHATSAPP_TEMPLATES.whatsapp_reminder_template;
    return applyTemplate(tpl, {
      name,
      plan: planLabel,
      meal: mealType,
      days: dayWord,
      end_date: formattedEnd,
    });
  }

  return `Hello ${name}, your ${planLabel} subscription is ending on ${formattedEnd}. Please contact us for renewal. Thank you - Arusuvai.`;
}

/**
 * Generates a delivery confirmation WhatsApp message for the customer after delivery.
 */
export function buildDeliveredNotificationMessage(
  name: string,
  meal: string,
  template?: string
): string {
  const tpl = template?.trim() || DEFAULT_WHATSAPP_TEMPLATES.whatsapp_delivered_template;
  return applyTemplate(tpl, { name, meal });
}

/**
 * Builds a clickable wa.me URL for a given phone number and pre-filled message.
 */
export function buildWhatsAppUrl(phone: string | null | undefined, message: string): string | null {
  const normalized = normalizeWhatsAppPhone(phone);
  if (!normalized) return null;
  return `https://wa.me/${normalized}?text=${encodeURIComponent(message)}`;
}
