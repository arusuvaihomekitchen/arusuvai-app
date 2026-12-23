import { NextRequest, NextResponse } from 'next/server';
import pool from '@/lib/db';
import { getSession } from '@/lib/session';
import { isClientExpiringSoon } from '@/lib/expiringSoon';
import { countServiceDays, addServiceDays, todayIST } from '@/lib/dateUtils';
import { GET as getClients } from '../route';

function escapeCsv(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export async function GET(req: NextRequest) {
  try {
    const session = await getSession();
    if (!session || session.role !== 'admin') {
      return new NextResponse('Unauthorized', { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const filterStatus = searchParams.get('status') || 'all';
    const filterMeal = searchParams.get('meal') || 'all';
    const searchQuery = searchParams.get('search')?.toLowerCase() || '';

    const result = await pool.query(
      `SELECT
         u.*,
         COALESCE(sl.id, sd.id, sb.id, s_latest.id) as sub_id,
         CASE
           WHEN sl.id IS NOT NULL AND sd.id IS NOT NULL AND sl.id = sd.id THEN sl.amount
           WHEN sl.id IS NOT NULL OR sd.id IS NOT NULL OR sb.id IS NOT NULL THEN (COALESCE(sl.amount, 0) + COALESCE(sd.amount, 0) + COALESCE(sb.amount, 0))
           ELSE s_latest.amount
         END as sub_amount,
         COALESCE(sl.start_date, sd.start_date, sb.start_date, s_latest.start_date) as start_date,
         GREATEST(sl.end_date, sd.end_date, sb.end_date, s_latest.end_date) as end_date,
         CASE 
           WHEN sl.status = 'active' OR sd.status = 'active' OR sb.status = 'active' OR s_latest.status = 'active' THEN 'active'
           ELSE COALESCE(s_latest.status, 'expired')
         END as sub_status,
         (sl.id IS NOT NULL OR s_latest.subscribe_lunch = true) as subscribe_lunch,
         (sd.id IS NOT NULL OR s_latest.subscribe_dinner = true) as subscribe_dinner,
         (sb.id IS NOT NULL OR s_latest.subscribe_breakfast = true) as subscribe_breakfast,
         sl.start_date as lunch_start,
         sl.end_date as lunch_end,
         sl.status as lunch_status,
         sd.start_date as dinner_start,
         sd.end_date as dinner_end,
         sd.status as dinner_status,
         sb.start_date as bfast_start,
         sb.end_date as bfast_end,
         sb.status as bfast_status,
         p.status as payment_status,
         COALESCE(b_skips.count, 0) as breakfast_skips,
         COALESCE(l_skips.count, 0) as lunch_skips,
         COALESCE(d_skips.count, 0) as dinner_skips,
         COALESCE(b_rem_skips.count, 0) as breakfast_rem_skips,
         COALESCE(l_rem_skips.count, 0) as lunch_rem_skips,
         COALESCE(d_rem_skips.count, 0) as dinner_rem_skips
       FROM users u
       LEFT JOIN LATERAL (
         SELECT * FROM subscriptions
         WHERE client_id = u.id AND subscribe_lunch = true
         ORDER BY (status = 'active') DESC, created_at DESC LIMIT 1
       ) sl ON true
       LEFT JOIN LATERAL (
         SELECT * FROM subscriptions
         WHERE client_id = u.id AND subscribe_dinner = true
         ORDER BY (status = 'active') DESC, created_at DESC LIMIT 1
       ) sd ON true
       LEFT JOIN LATERAL (
         SELECT * FROM subscriptions
         WHERE client_id = u.id AND subscribe_breakfast = true
         ORDER BY (status = 'active') DESC, created_at DESC LIMIT 1
       ) sb ON true
       LEFT JOIN LATERAL (
         SELECT * FROM subscriptions
         WHERE client_id = u.id
         ORDER BY created_at DESC LIMIT 1
       ) s_latest ON true
       LEFT JOIN LATERAL (
         SELECT id as payment_id, status FROM payments
         WHERE client_id = u.id 
           AND year = EXTRACT(YEAR FROM COALESCE(sl.start_date, sd.start_date, s_latest.start_date))
           AND month = EXTRACT(MONTH FROM COALESCE(sl.start_date, sd.start_date, s_latest.start_date))
         LIMIT 1
       ) p ON true
       LEFT JOIN LATERAL (
         SELECT COUNT(*) as count FROM skip_requests sr
         WHERE sr.client_id = u.id AND sr.meal_type = 'Lunch' AND sr.status = 'approved' 
           AND sr.date >= COALESCE(sl.start_date, s_latest.start_date)
       ) l_skips ON true
       LEFT JOIN LATERAL (
         SELECT COUNT(*) as count FROM skip_requests sr
         WHERE sr.client_id = u.id AND sr.meal_type = 'Lunch' AND sr.status = 'approved' 
           AND sr.date >= GREATEST(CURRENT_DATE, COALESCE(sl.start_date, s_latest.start_date))
       ) l_rem_skips ON true
       LEFT JOIN LATERAL (
         SELECT COUNT(*) as count FROM skip_requests sr
         WHERE sr.client_id = u.id AND sr.meal_type = 'Dinner' AND sr.status = 'approved' 
           AND sr.date >= COALESCE(sd.start_date, s_latest.start_date)
       ) d_skips ON true
       LEFT JOIN LATERAL (
         SELECT COUNT(*) as count FROM skip_requests sr
         WHERE sr.client_id = u.id AND sr.meal_type = 'Dinner' AND sr.status = 'approved' 
           AND sr.date >= GREATEST(CURRENT_DATE, COALESCE(sd.start_date, s_latest.start_date))
       ) d_rem_skips ON true
       LEFT JOIN LATERAL (
         SELECT COUNT(*) as count FROM skip_requests sr
         WHERE sr.client_id = u.id AND sr.meal_type = 'Breakfast' AND sr.status = 'approved' 
           AND sr.date >= COALESCE(sb.start_date, s_latest.start_date)
       ) b_skips ON true
       LEFT JOIN LATERAL (
         SELECT COUNT(*) as count FROM skip_requests sr
         WHERE sr.client_id = u.id AND sr.meal_type = 'Breakfast' AND sr.status = 'approved' 
           AND sr.date >= GREATEST(CURRENT_DATE, COALESCE(sb.start_date, s_latest.start_date))
       ) b_rem_skips ON true
       WHERE u.role = 'client'
       ORDER BY u.name`
    );

    const today = new Date(`${todayIST()}T12:00:00`);
    today.setHours(0, 0, 0, 0);

    const canonical = await getClients();
    const canonicalPayload = await canonical.json();
    if (!canonical.ok || !canonicalPayload.success) throw new Error('Could not load clients for export');
    const clientById = new Map<string, Record<string, unknown>>(canonicalPayload.data.map((row: { id: string }) => [row.id, row]));
    let rows = result.rows.map(row => ({ ...row, ...(clientById.get(row.id) || {}) }));

    // Apply filtering if requested
    if (searchQuery) {
      rows = rows.filter(r =>
        (r.name || '').toLowerCase().includes(searchQuery) ||
        (r.location || '').toLowerCase().includes(searchQuery) ||
        (r.pincode || '').toLowerCase().includes(searchQuery)
      );
    }

    if (filterMeal === 'breakfast') rows = rows.filter(r => r.subscribe_breakfast === true);
    if (filterMeal === 'lunch') rows = rows.filter(r => r.subscribe_lunch !== false);
    if (filterMeal === 'dinner') rows = rows.filter(r => r.subscribe_dinner !== false);

    const headers = [
      'S.No',
      'Client Name',
      'Phone Number',
      'Diet Preference',
      'Location / Area',
      'Pincode',
      'Google Maps Link',
      'Subscribed Meals',
      'Plan Amount (INR)',
      'Payment Status',
      'Subscription Status',
      'Lunch Days Left',
      'Dinner Days Left',
      'Breakfast Days Left',
      'End Date',
      'Delivery Note',
      'Profile Status',
    ];

    const csvLines: string[] = [];
    csvLines.push(headers.map(escapeCsv).join(','));

    let sNo = 1;
    for (const c of rows) {
      // Calculate adjusted end dates & days left per meal
      let lunchDaysLeft: string = '—';
      let dinnerDaysLeft: string = '—';
      let bfastDaysLeft: string = '—';

      const baseLunchEnd = c.lunch_end || c.end_date;
      const baseDinnerEnd = c.dinner_end || c.end_date;
      const baseBfastEnd = c.bfast_end || c.end_date;

      let maxEnd: Date | null = null;

      if (c.subscribe_lunch !== false && baseLunchEnd && (!c.meal_summaries || c.meal_summaries.Lunch.end)) {
        const lSkips = parseInt(c.lunch_skips || '0', 10);
        const lRemSkips = c.meal_summaries?.Lunch.remainingSkips ?? parseInt(c.lunch_rem_skips || '0', 10);
        const lAdj = c.meal_summaries ? new Date(`${c.meal_summaries.Lunch.end}T12:00:00`) : addServiceDays(new Date(baseLunchEnd), lSkips);
        const lStart = c.meal_summaries?.Lunch.start ? new Date(`${c.meal_summaries.Lunch.start}T12:00:00`) : c.lunch_start ? new Date(c.lunch_start) : today;
        const lFrom = lStart > today ? lStart : today;
        const calDays = lAdj < today ? 0 : countServiceDays(lFrom, lAdj);
        const days = Math.max(0, calDays - lRemSkips);
        lunchDaysLeft = `${days} days`;
        maxEnd = lAdj;
      }

      if (c.subscribe_dinner !== false && baseDinnerEnd && (!c.meal_summaries || c.meal_summaries.Dinner.end)) {
        const dSkips = parseInt(c.dinner_skips || '0', 10);
        const dRemSkips = c.meal_summaries?.Dinner.remainingSkips ?? parseInt(c.dinner_rem_skips || '0', 10);
        const dAdj = c.meal_summaries ? new Date(`${c.meal_summaries.Dinner.end}T12:00:00`) : addServiceDays(new Date(baseDinnerEnd), dSkips);
        const dStart = c.meal_summaries?.Dinner.start ? new Date(`${c.meal_summaries.Dinner.start}T12:00:00`) : c.dinner_start ? new Date(c.dinner_start) : today;
        const dFrom = dStart > today ? dStart : today;
        const calDays = dAdj < today ? 0 : countServiceDays(dFrom, dAdj);
        const days = Math.max(0, calDays - dRemSkips);
        dinnerDaysLeft = `${days} days`;
        if (!maxEnd || dAdj.getTime() > maxEnd.getTime()) maxEnd = dAdj;
      }

      if (c.subscribe_breakfast === true && baseBfastEnd && (!c.meal_summaries || c.meal_summaries.Breakfast.end)) {
        const bSkips = parseInt(c.breakfast_skips || '0', 10);
        const bRemSkips = c.meal_summaries?.Breakfast.remainingSkips ?? parseInt(c.breakfast_rem_skips || '0', 10);
        const bAdj = c.meal_summaries ? new Date(`${c.meal_summaries.Breakfast.end}T12:00:00`) : addServiceDays(new Date(baseBfastEnd), bSkips);
        const bStart = c.meal_summaries?.Breakfast.start ? new Date(`${c.meal_summaries.Breakfast.start}T12:00:00`) : c.bfast_start ? new Date(c.bfast_start) : today;
        const bFrom = bStart > today ? bStart : today;
        const calDays = bAdj < today ? 0 : countServiceDays(bFrom, bAdj);
        const days = Math.max(0, calDays - bRemSkips);
        bfastDaysLeft = `${days} days`;
        if (!maxEnd || bAdj.getTime() > maxEnd.getTime()) maxEnd = bAdj;
      }

      const start = new Date(c.start_date || c.lunch_start || c.dinner_start || today);
      start.setHours(0, 0, 0, 0);
      const isSubActive = c.meal_summaries ? Object.values(c.meal_summaries as Record<string, { status: string }>).some(summary => summary.status === 'active') : !!maxEnd && maxEnd >= today && start <= today;
      const subStatusDisplay = isSubActive ? 'Active' : (c.end_date ? 'Expired' : 'No Subscription');

      if (filterStatus === 'active_sub' && (!c.is_active || !isSubActive)) continue;
      if (filterStatus === 'expired_sub' && (!c.is_active || isSubActive)) continue;
      if (filterStatus === 'deactivated' && c.is_active) continue;
      if (filterStatus === 'all' && !c.is_active) continue;
      if (filterStatus === 'expiring_soon' && !isClientExpiringSoon(c, todayIST())) continue;

      const meals = [
        c.subscribe_breakfast ? 'Breakfast' : null,
        c.subscribe_lunch ? 'Lunch' : null,
        c.subscribe_dinner ? 'Dinner' : null,
      ].filter(Boolean).join(' + ') || 'None';

      const line = [
        sNo++,
        c.name,
        c.phone_number || '',
        c.diet_preference || 'Veg',
        c.location || '',
        c.pincode || '',
        c.gmap_link || '',
        meals,
        c.sub_amount ? Number(c.sub_amount) : 0,
        c.payment_status === 'paid' ? 'Paid' : 'Unpaid',
        subStatusDisplay,
        lunchDaysLeft,
        dinnerDaysLeft,
        bfastDaysLeft,
        maxEnd ? maxEnd.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—',
        c.delivery_note || '',
        c.is_active ? 'Active' : 'Deactivated',
      ];

      csvLines.push(line.map(escapeCsv).join(','));
    }

    // Prepend UTF-8 BOM (\uFEFF) for Microsoft Excel compatibility
    const csvContent = '\uFEFF' + csvLines.join('\r\n');
    const dateStr = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

    return new NextResponse(csvContent, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="Arusuvai_Customers_${dateStr}.csv"`,
      },
    });
  } catch (err) {
    console.error('[admin/clients/export GET]', err);
    return new NextResponse('Server error', { status: 500 });
  }
}
