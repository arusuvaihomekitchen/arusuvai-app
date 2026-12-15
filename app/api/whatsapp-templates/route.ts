import { NextResponse } from 'next/server';
import pool from '@/lib/db';
import { getSession } from '@/lib/session';
import { DEFAULT_WHATSAPP_TEMPLATES } from '@/lib/whatsappUtils';
import type { ApiResponse } from '@/types';

/**
 * Returns saved WhatsApp message templates from site_settings (with defaults)
 * for authenticated admin and delivery staff.
 */
export async function GET() {
  try {
    const session = await getSession();
    if (!session || !['admin', 'delivery_person'].includes(session.role)) {
      return NextResponse.json<ApiResponse>({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const { rows } = await pool.query(
      `SELECT setting_key, setting_value
       FROM site_settings
       WHERE setting_key IN ('whatsapp_reminder_template', 'whatsapp_expired_template', 'whatsapp_delivered_template')`
    );

    const map: Record<string, string> = {};
    for (const r of rows) {
      map[r.setting_key] = r.setting_value;
    }

    return NextResponse.json<ApiResponse>({
      success: true,
      data: {
        whatsapp_reminder_template: map.whatsapp_reminder_template || DEFAULT_WHATSAPP_TEMPLATES.whatsapp_reminder_template,
        whatsapp_expired_template: map.whatsapp_expired_template || DEFAULT_WHATSAPP_TEMPLATES.whatsapp_expired_template,
        whatsapp_delivered_template: map.whatsapp_delivered_template || DEFAULT_WHATSAPP_TEMPLATES.whatsapp_delivered_template,
      },
    });
  } catch (err) {
    console.error('[whatsapp-templates GET]', err);
    return NextResponse.json<ApiResponse>({ success: false, error: 'Server error' }, { status: 500 });
  }
}
