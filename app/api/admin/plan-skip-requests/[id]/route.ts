import { NextRequest, NextResponse } from 'next/server';
import pool from '@/lib/db';
import { getSession } from '@/lib/session';
import { planSchedule } from '@/lib/deliveryQuantity';
import { todayIST } from '@/lib/dateUtils';

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (session?.role !== 'admin') return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  const { id } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
    return NextResponse.json({ success: false, error: 'Invalid request.' }, { status: 400 });
  }
  const { status } = await req.json();
  if (!['approved', 'rejected', 'cancelled'].includes(status)) {
    return NextResponse.json({ success: false, error: 'Invalid decision.' }, { status: 400 });
  }
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    const fail = async (error: string, code = 409) => {
      await db.query('ROLLBACK');
      return NextResponse.json({ success: false, error }, { status: code });
    };
    const initial = await db.query('SELECT * FROM plan_skip_requests WHERE id=$1', [id]);
    if (!initial.rowCount) return await fail('Request not found.', 404);
    const target = initial.rows[0];
    await db.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [target.client_id]);
    const subscription = await db.query('SELECT id, end_date FROM subscriptions WHERE id=$1 FOR UPDATE', [target.subscription_id]);
    const delivery = await db.query(`SELECT * FROM daily_deliveries WHERE client_id=$1 AND date=$2 AND meal_type=$3 FOR UPDATE`,
      [target.client_id, target.date, target.meal_type]);
    const locked = await db.query('SELECT * FROM plan_skip_requests WHERE id=$1 FOR UPDATE', [id]);
    if (!locked.rowCount || (status === 'cancelled' ? locked.rows[0].status !== 'approved' : locked.rows[0].status !== 'pending')) {
      return await fail('This request has already changed. Refresh the list.');
    }
    const row = delivery.rows[0];
    if (status === 'cancelled') {
      if (String(target.date).slice(0, 10) < todayIST() || !row || !['pending','assigned','skipped'].includes(row.status)) {
        return await fail('This skip can no longer be undone. Review the delivery record first.');
      }
      const later = await db.query(`SELECT 1 FROM plan_skip_requests WHERE subscription_id=$1 AND meal_type=$2
          AND date>$3 AND date>$4 AND status IN ('pending','approved')
        UNION ALL SELECT 1 FROM skip_requests WHERE client_id=$5 AND meal_type=$2 AND date>$3 AND date>$4
          AND status IN ('pending','approved') LIMIT 1`,
        [target.subscription_id, target.meal_type, target.date, subscription.rows[0]?.end_date, target.client_id]);
      if (later.rowCount) return await fail('Review later replacement-day skip requests before undoing this skip.');
      await db.query(`UPDATE plan_skip_requests SET status='cancelled',cancelled_by=$2,cancelled_at=now() WHERE id=$1`, [id, session.id]);
      if (row.status === 'skipped') {
        await db.query(`UPDATE daily_deliveries SET status=CASE WHEN delivery_person_id IS NULL THEN 'pending' ELSE 'assigned' END WHERE id=$1`, [row.id]);
      }
      await db.query('COMMIT');
      return NextResponse.json({ success: true });
    }
    if (status === 'approved' && (!row || !['pending', 'assigned'].includes(row.status) || row.meal_qty_override != null)) {
      return await fail('The delivery changed or was completed. Check it before reviewing this request.');
    }
    if (status === 'approved') {
      const legacy = await db.query(`SELECT 1 FROM skip_requests WHERE client_id=$1 AND date=$2 AND meal_type=$3 AND status IN ('pending','approved')`,
        [target.client_id, target.date, target.meal_type]);
      if (legacy.rowCount) return await fail('A whole-meal skip already exists for this date.');
      const eligible = await db.query(`SELECT * FROM (${planSchedule('$2', '$1')}) q WHERE q.meal_type=$3`,
        [target.client_id, target.date, target.meal_type]);
      const plan = eligible.rows.find(p => p.subscription_id === target.subscription_id);
      if (!plan || target.skip_qty > plan.plan_qty) return await fail('The selected plan no longer covers these boxes.');
      const approved = await db.query(`SELECT COALESCE(SUM(skip_qty),0)::int AS qty FROM plan_skip_requests
        WHERE client_id=$1 AND date=$2 AND meal_type=$3 AND status='approved'`, [target.client_id, target.date, target.meal_type]);
      const total = eligible.rows.reduce((sum, p) => sum + Number(p.plan_qty), 0);
      if (Number(approved.rows[0].qty) + target.skip_qty > total) return await fail('The scheduled quantity changed. Refresh and review it again.');
      await db.query(`UPDATE plan_skip_requests SET status='approved',reviewed_by=$2,reviewed_at=now() WHERE id=$1`, [id, session.id]);
      if (Number(approved.rows[0].qty) + target.skip_qty === total) {
        await db.query(`UPDATE daily_deliveries SET status='skipped' WHERE id=$1`, [row.id]);
      }
    } else {
      await db.query(`UPDATE plan_skip_requests SET status='rejected',reviewed_by=$2,reviewed_at=now() WHERE id=$1`, [id, session.id]);
    }
    await db.query('COMMIT');
    return NextResponse.json({ success: true });
  } catch (err) {
    await db.query('ROLLBACK');
    console.error('[admin/plan-skip-requests]', err);
    return NextResponse.json({ success: false, error: 'Could not review the request.' }, { status: 500 });
  } finally {
    db.release();
  }
}
