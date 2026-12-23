import { usableMapLink, MAP_PIN_ERROR } from '@/lib/mapLocation';
import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import bcrypt from 'bcryptjs';
import pool from '@/lib/db';
import { getSession } from '@/lib/session';
import { adjustPaymentCycle, PaymentReviewRequired } from '@/lib/paymentCycles';
import { todayIST as getTodayIST, getCurrentActiveSubscriptions, isMealPlanCurrent, summarizeMealPlans } from '@/lib/dateUtils';
import type { ApiResponse } from '@/types';

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getSession();
    if (!session || session.role !== 'admin') {
      return NextResponse.json<ApiResponse>({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const { id } = await params;

    // Fetch user
    const userRes = await pool.query(
      `SELECT id, name, phone_number, location, pincode, gmap_link, delivery_note, diet_preference, diet_schedule, rice_quantity, is_active, created_at FROM users WHERE id = $1 AND role = 'client'`,
      [id]
    );

    if (userRes.rows.length === 0) {
      return NextResponse.json<ApiResponse>({ success: false, error: 'Client not found' }, { status: 404 });
    }

    const user = userRes.rows[0];

    const [subsRes, countsRes, skipsRes, deliveriesRes, paymentsRes] = await Promise.all([
      pool.query(
        `SELECT * FROM subscriptions WHERE client_id = $1 ORDER BY end_date DESC, created_at DESC`,
        [id]
      ),
      pool.query(
        `SELECT meal_type, date, 1::int AS count, NULL::varchar AS subscription_id, NULL::integer AS skip_qty
         FROM skip_requests WHERE client_id = $1 AND status = 'approved'
         UNION ALL
         SELECT meal_type, date, 1::int, subscription_id, skip_qty
         FROM plan_skip_requests WHERE client_id = $1 AND status = 'approved'`,
        [id]
      ),
      pool.query(
        `SELECT * FROM skip_requests WHERE client_id = $1 ORDER BY date DESC LIMIT 10`,
        [id]
      ),
      pool.query(
        `SELECT d.*, u.name as delivery_person_name
         FROM daily_deliveries d
         LEFT JOIN users u ON d.delivery_person_id = u.id
         WHERE d.client_id = $1
         ORDER BY d.date DESC, d.meal_type DESC
         LIMIT 15`,
        [id]
      ),
      pool.query(
        `SELECT id, month, year, amount, paid_amount, paid_amount_unverified, status, settled_at, payment_method,
                payment_reference, payment_notes, (proof_image IS NOT NULL) AS has_proof
         FROM payments WHERE client_id = $1 ORDER BY year DESC, month DESC`,
        [id]
      ),
    ]);
    const allSubs = subsRes.rows;
    const todayIST = getTodayIST();
    const currentSubs = getCurrentActiveSubscriptions(allSubs, countsRes.rows, todayIST);

    const lunchSub = currentSubs.find(s => isMealPlanCurrent(s, 'Lunch', countsRes.rows, todayIST)) || allSubs.find(s => s.subscribe_lunch && s.status === 'active') || allSubs.find(s => s.subscribe_lunch) || null;
    const dinnerSub = currentSubs.find(s => isMealPlanCurrent(s, 'Dinner', countsRes.rows, todayIST)) || allSubs.find(s => s.subscribe_dinner && s.status === 'active') || allSubs.find(s => s.subscribe_dinner) || null;
    const bfastSub = currentSubs.find(s => isMealPlanCurrent(s, 'Breakfast', countsRes.rows, todayIST)) || allSubs.find(s => s.subscribe_breakfast && s.status === 'active') || allSubs.find(s => s.subscribe_breakfast) || null;

    const activeLunchSubs = currentSubs.filter(s => isMealPlanCurrent(s, 'Lunch', countsRes.rows, todayIST));
    const activeDinnerSubs = currentSubs.filter(s => isMealPlanCurrent(s, 'Dinner', countsRes.rows, todayIST));
    const activeBfastSubs = currentSubs.filter(s => isMealPlanCurrent(s, 'Breakfast', countsRes.rows, todayIST));

    const latestActiveSub = currentSubs[0] || allSubs.find(s => s.status === 'active');
    const subscription = latestActiveSub || allSubs[0] || null;

    const uniqueCurrentSubs = currentSubs.filter((s, idx, arr) => arr.findIndex(x => x.id === s.id) === idx);
    const totalActiveAmount = uniqueCurrentSubs.reduce((sum, s) => sum + Number(s.amount || 0), 0);

    // Compute skip counts per meal
    const skipsByMeal: Record<string, number> = { Breakfast: 0, Lunch: 0, Dinner: 0 };
    const remainingSkipsByMeal: Record<string, number> = { Breakfast: 0, Lunch: 0, Dinner: 0 };
    if (allSubs.length > 0) {
      for (const r of countsRes.rows) {
        const meal = r.meal_type;
        const start = meal === 'Lunch' ? lunchSub?.start_date : meal === 'Dinner' ? dinnerSub?.start_date : bfastSub?.start_date;
        if (start && r.date >= start) {
          skipsByMeal[meal] = (skipsByMeal[meal] || 0) + parseInt(r.count, 10);
          if (r.date >= todayIST) {
            remainingSkipsByMeal[meal] = (remainingSkipsByMeal[meal] || 0) + parseInt(r.count, 10);
          }
        }
      }
    }
    const skipCounts = Object.entries(skipsByMeal).map(([meal_type, count]) => ({ meal_type, count }));
    const remainingSkipCounts = Object.entries(remainingSkipsByMeal).map(([meal_type, count]) => ({ meal_type, count }));

    return NextResponse.json<ApiResponse>({
      success: true,
      data: {
        client: user,
        subscription,
        subscriptions: allSubs.map(s => ({ ...s, is_current: currentSubs.some(current => current.id === s.id) })),
        meal_summaries: summarizeMealPlans(allSubs, countsRes.rows, todayIST),
        total_active_amount: totalActiveAmount,
        lunch_sub: lunchSub,
        dinner_sub: dinnerSub,
        breakfast_sub: bfastSub,
        active_lunch_subs: activeLunchSubs,
        active_dinner_subs: activeDinnerSubs,
        active_bfast_subs: activeBfastSubs,
        skips: skipsRes.rows,
        skipCounts,
        remainingSkipCounts,
        deliveries: deliveriesRes.rows,
        payments: paymentsRes.rows,
      },
    });
  } catch (err) {
    console.error('[admin/clients/[id] GET]', err);
    return NextResponse.json<ApiResponse>({ success: false, error: 'Server error' }, { status: 500 });
  }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getSession();
    if (!session) {
      return NextResponse.json<ApiResponse>({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const { id } = await params;
    const body = await req.json();
    const { name, phone_number, location, pincode, gmap_link, password, delivery_note, diet_preference, diet_schedule, is_active, sub_amount, start_date, end_date, sub_status, subscribe_lunch, subscribe_dinner, subscribe_breakfast, lunch_qty, dinner_qty, breakfast_qty } = body;
    if (body.rice_quantity !== undefined && body.rice_quantity !== null && ![0, 300, 500].includes(body.rice_quantity)) {
      return NextResponse.json<ApiResponse>({ success: false, error: 'Choose 300 g, 500 g, no rice, or leave unset.' }, { status: 400 });
    }
    if (pincode !== undefined && !pincode.trim()) {
      return NextResponse.json<ApiResponse>({ success: false, error: 'Pincode is required' }, { status: 400 });
    }

    const db = await pool.connect();
    try {
      await db.query('BEGIN');
      const currentUser = await db.query("SELECT id, gmap_link FROM users WHERE id=$1 AND role='client' FOR UPDATE", [id]);
      if (!currentUser.rowCount) {
        await db.query('ROLLBACK');
        return NextResponse.json({ success: false, error: 'Customer not found.' }, { status: 404 });
      }
      let mapLink: string | null = null;
      if (gmap_link !== undefined || is_active === true) {
        mapLink = await usableMapLink(gmap_link !== undefined ? gmap_link : currentUser.rows[0].gmap_link);
        if (!mapLink) {
          await db.query('ROLLBACK');
          return NextResponse.json({ success: false, error: MAP_PIN_ERROR }, { status: 400 });
        }
      }

      // Update user fields
      const updates: string[] = [];
      const values: any[] = [id];
      let placeholderIdx = 2;

      if (name !== undefined) {
        updates.push(`name = $${placeholderIdx++}`);
        values.push(name);
      }
      if (phone_number !== undefined) {
        updates.push(`phone_number = $${placeholderIdx++}`);
        values.push(phone_number);
        updates.push(`username = $${placeholderIdx++}`);
        values.push(phone_number);
      }
      if (location !== undefined) {
        updates.push(`location = $${placeholderIdx++}`);
        values.push(location);
      }
      if (pincode !== undefined) {
        updates.push(`pincode = $${placeholderIdx++}`);
        values.push(pincode);
      }
      if (gmap_link !== undefined || is_active === true) {
        updates.push(`gmap_link = $${placeholderIdx++}`);
        values.push(mapLink);
      }
      if (delivery_note !== undefined) {
        updates.push(`delivery_note = $${placeholderIdx++}`);
        values.push(delivery_note);
      }
      if (body.rice_quantity !== undefined) {
        updates.push(`rice_quantity = $${placeholderIdx++}`);
        values.push(body.rice_quantity);
      }
      if (diet_preference !== undefined) {
        updates.push(`diet_preference = $${placeholderIdx++}`);
        values.push(diet_preference);
      }
      if (diet_schedule !== undefined) {
        updates.push(`diet_schedule = $${placeholderIdx++}`);
        values.push(JSON.stringify(diet_schedule || {}));
      }
      if (is_active !== undefined) {
        updates.push(`is_active = $${placeholderIdx++}`);
        values.push(!!is_active);
      }
      if (password) {
        const passwordHash = await bcrypt.hash(password, 10);
        updates.push(`password_hash = $${placeholderIdx++}`);
        values.push(passwordHash);
      }

      if (updates.length > 0) {
        const userQuery = `UPDATE users SET ${updates.join(', ')} WHERE id = $1 AND role = 'client' RETURNING id`;
        const userResult = await db.query(userQuery, values);
        if (userResult.rows.length === 0) {
          await db.query('ROLLBACK');
          return NextResponse.json<ApiResponse>({ success: false, error: 'Client not found' }, { status: 404 });
        }
      }

      // Update subscription if details are provided
      if (sub_amount !== undefined || start_date !== undefined || end_date !== undefined || subscribe_lunch !== undefined || subscribe_dinner !== undefined || subscribe_breakfast !== undefined || lunch_qty !== undefined || dinner_qty !== undefined || breakfast_qty !== undefined || sub_status !== undefined || body.status !== undefined || body.subscription_id) {
        let subId = body.subscription_id;
        if (!subId) {
          const subRes = await db.query(
            `SELECT id FROM subscriptions WHERE client_id = $1 ORDER BY created_at DESC LIMIT 1`,
            [id]
          );
          if (subRes.rows.length > 0) {
            subId = subRes.rows[0].id;
          }
        }

        if (subId) {
          const previous = await db.query('SELECT * FROM subscriptions WHERE id=$1 AND client_id=$2 FOR UPDATE', [subId, id]);
          if (!previous.rowCount) {
            await db.query('ROLLBACK');
            return NextResponse.json<ApiResponse>({ success: false, error: 'Subscription not found.' }, { status: 404 });
          }
          const oldAmount = Number(previous.rows[0].amount || 0);
          const oldDate = String(previous.rows[0].start_date).slice(0, 10);
          const newAmount = sub_amount === undefined ? oldAmount : Number(sub_amount);
          const newDate = start_date === undefined ? oldDate : String(start_date);
          const newEnd = end_date === undefined ? String(previous.rows[0].end_date).slice(0, 10) : String(end_date);
          const old = previous.rows[0];
          const requestedStatus = sub_status ?? body.status;
          const changesCoverage = newDate !== oldDate || newEnd !== String(old.end_date).slice(0, 10) ||
            (requestedStatus !== undefined && requestedStatus !== old.status) ||
            (subscribe_lunch !== undefined && !!subscribe_lunch !== old.subscribe_lunch) ||
            (subscribe_dinner !== undefined && !!subscribe_dinner !== old.subscribe_dinner) ||
            (subscribe_breakfast !== undefined && !!subscribe_breakfast !== old.subscribe_breakfast) ||
            (lunch_qty !== undefined && Number(lunch_qty) !== Number(old.lunch_qty)) ||
            (dinner_qty !== undefined && Number(dinner_qty) !== Number(old.dinner_qty)) ||
            (breakfast_qty !== undefined && Number(breakfast_qty) !== Number(old.breakfast_qty));
          if (changesCoverage) {
            const requests = await db.query(`SELECT 1 FROM plan_skip_requests WHERE subscription_id=$1 AND status IN ('pending','approved') LIMIT 1`, [subId]);
            if (requests.rowCount) {
              await db.query('ROLLBACK');
              return NextResponse.json<ApiResponse>({ success: false, error: 'This plan has skip requests. Review them before changing its dates or meals.' }, { status: 409 });
            }
          }
          if (!Number.isFinite(newAmount) || newAmount < 0 || !/^\d{4}-\d{2}-\d{2}$/.test(newDate) || !/^\d{4}-\d{2}-\d{2}$/.test(newEnd) || newDate > newEnd) {
            await db.query('ROLLBACK');
            return NextResponse.json<ApiResponse>({ success: false, error: 'Enter a valid amount and start date.' }, { status: 400 });
          }
          if (newAmount !== oldAmount || oldDate.slice(0, 7) !== newDate.slice(0, 7)) {
            if (oldDate.slice(0, 7) === newDate.slice(0, 7)) {
              await adjustPaymentCycle(db, id, oldDate, newAmount - oldAmount, subId);
            } else {
              await adjustPaymentCycle(db, id, oldDate, -oldAmount);
              await adjustPaymentCycle(db, id, newDate, newAmount, subId);
            }
          }
          const subUpdates: string[] = [];
          const subValues: any[] = [subId];
          let subPlaceholderIdx = 2;

          if (sub_amount !== undefined) {
            subUpdates.push(`amount = $${subPlaceholderIdx++}`);
            subValues.push(newAmount);
          }
          if (start_date !== undefined) {
            subUpdates.push(`start_date = $${subPlaceholderIdx++}`);
            subValues.push(start_date || null);
          }
          if (end_date !== undefined) {
            subUpdates.push(`end_date = $${subPlaceholderIdx++}`);
            subValues.push(end_date || null);
          }
          if (sub_status !== undefined || body.status !== undefined) {
            subUpdates.push(`status = $${subPlaceholderIdx++}`);
            subValues.push(sub_status || body.status);
          }
          if (subscribe_lunch !== undefined) {
            subUpdates.push(`subscribe_lunch = $${subPlaceholderIdx++}`);
            subValues.push(!!subscribe_lunch);
          }
          if (subscribe_dinner !== undefined) {
            subUpdates.push(`subscribe_dinner = $${subPlaceholderIdx++}`);
            subValues.push(!!subscribe_dinner);
          }
          if (subscribe_breakfast !== undefined) {
            subUpdates.push(`subscribe_breakfast = $${subPlaceholderIdx++}`);
            subValues.push(!!subscribe_breakfast);
          }
          if (breakfast_qty !== undefined) {
            subUpdates.push(`breakfast_qty = $${subPlaceholderIdx++}`);
            subValues.push(Math.max(1, parseInt(String(breakfast_qty), 10) || 1));
          }
          if (lunch_qty !== undefined) {
            subUpdates.push(`lunch_qty = $${subPlaceholderIdx++}`);
            subValues.push(Math.max(1, parseInt(String(lunch_qty), 10) || 1));
          }
          if (dinner_qty !== undefined) {
            subUpdates.push(`dinner_qty = $${subPlaceholderIdx++}`);
            subValues.push(Math.max(1, parseInt(String(dinner_qty), 10) || 1));
          }

          if (subUpdates.length > 0) {
            await db.query(
              `UPDATE subscriptions SET ${subUpdates.join(', ')} WHERE id = $1`,
              subValues
            );
          }
        } else if (sub_amount && start_date && end_date) {
          // No subscription exists, create one!
          const subId = `sub_${randomUUID().replace(/-/g, '').slice(0, 10)}`;
          await db.query(
            `INSERT INTO subscriptions (id, client_id, type, amount, start_date, end_date, status, subscribe_lunch, subscribe_dinner, subscribe_breakfast, created_by)
             VALUES ($1, $2, 'Monthly', $3, $4, $5, 'active', $6, $7, $8, $9)`,
            [subId, id, parseFloat(sub_amount), start_date, end_date, subscribe_lunch !== false, subscribe_dinner !== false, subscribe_breakfast === true, session.id]
          );

          // Create payment for the starting month
          await adjustPaymentCycle(db, id, start_date, Number(sub_amount), subId);
        }
      }

      await db.query('COMMIT');
    } catch (e) {
      await db.query('ROLLBACK');
      throw e;
    } finally {
      db.release();
    }

    return NextResponse.json<ApiResponse>({ success: true });
  } catch (err: unknown) {
    if (err instanceof PaymentReviewRequired) return NextResponse.json<ApiResponse>({ success: false, error: err.message }, { status: 409 });
    console.error('[admin/clients/[id] PATCH]', err);
    if ((err as { code?: string }).code === '23505') {
      return NextResponse.json<ApiResponse>({ success: false, error: 'Phone number already registered' }, { status: 409 });
    }
    return NextResponse.json<ApiResponse>({ success: false, error: 'Server error' }, { status: 500 });
  }
}

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    await pool.query(
      `DELETE FROM users WHERE id = $1 AND role = 'client'`,
      [id]
    );
    return NextResponse.json<ApiResponse>({ success: true });
  } catch (err) {
    console.error('[admin/clients/[id] DELETE]', err);
    return NextResponse.json<ApiResponse>({ success: false, error: 'Server error' }, { status: 500 });
  }
}
