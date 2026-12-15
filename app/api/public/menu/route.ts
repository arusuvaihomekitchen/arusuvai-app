import { NextRequest, NextResponse } from 'next/server';
import pool from '@/lib/db';

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const type = searchParams.get('type');

    if (!type || !['veg', 'non_veg'].includes(type)) {
      return NextResponse.json({ success: false, error: 'Invalid menu type. Use veg or non_veg.' }, { status: 400 });
    }

    const [result, settingRes] = await Promise.all([
      pool.query(
        `SELECT id, menu_type, day_of_week, meal_type, items, alt_title, alt_items, is_veg_override, updated_at
         FROM weekly_menu
         WHERE menu_type = $1
         ORDER BY
           CASE day_of_week
             WHEN 'Monday'    THEN 1
             WHEN 'Tuesday'   THEN 2
             WHEN 'Wednesday' THEN 3
             WHEN 'Thursday'  THEN 4
             WHEN 'Friday'    THEN 5
             WHEN 'Saturday'  THEN 6
           END,
           CASE meal_type WHEN 'Breakfast' THEN 1 WHEN 'Lunch' THEN 2 ELSE 3 END`,
        [type]
      ),
      pool.query(`SELECT setting_value FROM site_settings WHERE setting_key = 'menu_date_range' LIMIT 1`).catch(() => ({ rows: [] })),
    ]);

    return NextResponse.json({
      success: true,
      data: result.rows,
      dateRange: settingRes.rows[0]?.setting_value || 'This Week',
    });
  } catch (err) {
    console.error('[public/menu GET]', err);
    return NextResponse.json({ success: false, error: 'Server error' }, { status: 500 });
  }
}
