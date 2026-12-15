import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import pool from '@/lib/db';
import { getSession } from '@/lib/session';
import type { ApiResponse } from '@/types';

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getSession();
    if (!session) return NextResponse.json<ApiResponse>({ success: false, error: 'Unauthorized' }, { status: 401 });

    const { id: clientId } = await params;
    const body = await req.json();

    const subsToInsert: any[] = [];
    if (Array.isArray(body.subscriptions) && body.subscriptions.length > 0) {
      subsToInsert.push(...body.subscriptions);
    } else if (body.amount && body.start_date && body.end_date) {
      subsToInsert.push(body);
    }

    if (subsToInsert.length === 0) {
      return NextResponse.json<ApiResponse>({ success: false, error: 'No subscription details provided' }, { status: 400 });
    }

    const client = await pool.connect();
    const insertedSubs: any[] = [];
    try {
      await client.query('BEGIN');
      for (const sub of subsToInsert) {
        const subId = `sub_${randomUUID().replace(/-/g, '').slice(0, 10)}`;
        const bQty = Math.max(1, parseInt(String(sub.breakfast_qty ?? 1), 10) || 1);
        const lQty = Math.max(1, parseInt(String(sub.lunch_qty ?? 1), 10) || 1);
        const dQty = Math.max(1, parseInt(String(sub.dinner_qty ?? 1), 10) || 1);
        const result = await client.query(
          `INSERT INTO subscriptions (id, client_id, type, amount, start_date, end_date, status, notes, created_by, subscribe_breakfast, subscribe_lunch, subscribe_dinner, breakfast_qty, lunch_qty, dinner_qty)
           VALUES ($1, $2, $3, $4, $5, $6, 'active', $7, $8, $9, $10, $11, $12, $13, $14)
           RETURNING *`,
          [
            subId,
            clientId,
            sub.type ?? 'Monthly',
            sub.amount,
            sub.start_date,
            sub.end_date,
            sub.notes ?? '',
            session.id,
            sub.subscribe_breakfast ?? false,
            sub.subscribe_lunch ?? false,
            sub.subscribe_dinner ?? false,
            bQty,
            lQty,
            dQty,
          ]
        );
        insertedSubs.push(result.rows[0]);

        // Create payment for the starting month
        const startDate = new Date(sub.start_date);
        const payId = `${clientId}-${startDate.getFullYear()}-${startDate.getMonth() + 1}`;
        await client.query(
          `INSERT INTO payments (id, client_id, subscription_id, month, year, amount, status)
           VALUES ($1, $2, $3, $4, $5, $6, 'unpaid')
           ON CONFLICT (client_id, year, month) DO UPDATE SET amount = payments.amount + EXCLUDED.amount`,
          [payId, clientId, subId, startDate.getMonth() + 1, startDate.getFullYear(), sub.amount]
        );
      }
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }

    return NextResponse.json<ApiResponse>({ success: true, data: insertedSubs }, { status: 201 });
  } catch (err) {
    console.error('[admin/clients/[id]/subscription]', err);
    return NextResponse.json<ApiResponse>({ success: false, error: 'Server error' }, { status: 500 });
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getSession();
    if (!session || session.role !== 'admin') {
      return NextResponse.json<ApiResponse>({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const { id: clientId } = await params;
    const { searchParams } = new URL(req.url);
    const subscriptionId = searchParams.get('subscription_id') || searchParams.get('id');

    if (!subscriptionId) {
      return NextResponse.json<ApiResponse>({ success: false, error: 'Subscription ID is required' }, { status: 400 });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      // Verify subscription belongs to this client
      const subRes = await client.query(
        `SELECT * FROM subscriptions WHERE id = $1 AND client_id = $2`,
        [subscriptionId, clientId]
      );

      if (subRes.rows.length === 0) {
        await client.query('ROLLBACK');
        return NextResponse.json<ApiResponse>({ success: false, error: 'Subscription not found' }, { status: 404 });
      }

      const sub = subRes.rows[0];

      // Clean up or adjust unpaid payment record linked to this subscription
      const paymentRes = await client.query(
        `SELECT * FROM payments WHERE subscription_id = $1 AND client_id = $2 AND status = 'unpaid'`,
        [subscriptionId, clientId]
      );

      if (paymentRes.rows.length > 0) {
        for (const p of paymentRes.rows) {
          const newAmount = Number(p.amount) - Number(sub.amount);
          if (newAmount <= 0) {
            await client.query(`DELETE FROM payments WHERE id = $1`, [p.id]);
          } else {
            await client.query(`UPDATE payments SET amount = $1, subscription_id = NULL WHERE id = $2`, [newAmount, p.id]);
          }
        }
      }

      // Delete the subscription
      await client.query(
        `DELETE FROM subscriptions WHERE id = $1 AND client_id = $2`,
        [subscriptionId, clientId]
      );

      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }

    return NextResponse.json<ApiResponse>({ success: true });
  } catch (err) {
    console.error('[admin/clients/[id]/subscription DELETE]', err);
    return NextResponse.json<ApiResponse>({ success: false, error: 'Server error' }, { status: 500 });
  }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getSession();
    if (!session || session.role !== 'admin') {
      return NextResponse.json<ApiResponse>({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const { id: clientId } = await params;
    const { subscription_id, meal_type, decrement_qty = true } = (await req.json()) as {
      subscription_id?: string;
      meal_type?: 'Breakfast' | 'Lunch' | 'Dinner';
      decrement_qty?: boolean;
    };

    if (!subscription_id || !meal_type || !['Breakfast', 'Lunch', 'Dinner'].includes(meal_type)) {
      return NextResponse.json<ApiResponse>(
        { success: false, error: 'subscription_id and valid meal_type are required' },
        { status: 400 }
      );
    }

    const db = await pool.connect();
    try {
      await db.query('BEGIN');

      const subRes = await db.query(
        `SELECT * FROM subscriptions WHERE id = $1 AND client_id = $2 FOR UPDATE`,
        [subscription_id, clientId]
      );
      const sub = subRes.rows[0];
      if (!sub) {
        await db.query('ROLLBACK');
        return NextResponse.json<ApiResponse>({ success: false, error: 'Subscription not found' }, { status: 404 });
      }

      const qtyCol = meal_type === 'Breakfast' ? 'breakfast_qty' : meal_type === 'Lunch' ? 'lunch_qty' : 'dinner_qty';
      const currentQty = Math.max(1, parseInt(String(sub[qtyCol] ?? 1), 10) || 1);

      // If this subscription includes multiple boxes (e.g. 2-3 Lunches) and caller wants to cancel just 1 box:
      if (decrement_qty && currentQty > 1) {
        const nextQty = currentQty - 1;
        const updatedQtyRes = await db.query(
          `UPDATE subscriptions SET ${qtyCol} = $1 WHERE id = $2 AND client_id = $3 RETURNING *`,
          [nextQty, subscription_id, clientId]
        );
        await db.query('COMMIT');
        return NextResponse.json<ApiResponse>({
          success: true,
          data: {
            subscription: updatedQtyRes.rows[0],
            cancelled_meal: meal_type,
            action: 'decremented',
            remaining_qty: nextQty,
            remaining_active: true,
          },
        });
      }

      const nextB = meal_type === 'Breakfast' ? false : Boolean(sub.subscribe_breakfast);
      const nextL = meal_type === 'Lunch' ? false : Boolean(sub.subscribe_lunch);
      const nextD = meal_type === 'Dinner' ? false : Boolean(sub.subscribe_dinner);
      const anyRemaining = nextB || nextL || nextD;

      const updated = await db.query(
        `UPDATE subscriptions
         SET subscribe_breakfast = $1,
             subscribe_lunch = $2,
             subscribe_dinner = $3,
             ${qtyCol} = 1,
             status = $4
         WHERE id = $5 AND client_id = $6
         RETURNING *`,
        [nextB, nextL, nextD, anyRemaining ? sub.status : 'cancelled', subscription_id, clientId]
      );

      // Only delete future pending deliveries if no other active subscription for this client covers the meal
      const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
      const mealCol = meal_type === 'Breakfast' ? 'subscribe_breakfast' : meal_type === 'Lunch' ? 'subscribe_lunch' : 'subscribe_dinner';
      const otherActiveRes = await db.query(
        `SELECT id FROM subscriptions
         WHERE client_id = $1 AND id <> $2 AND status = 'active' AND end_date >= $3 AND ${mealCol} = true
         LIMIT 1`,
        [clientId, subscription_id, today]
      );

      if (otherActiveRes.rows.length === 0) {
        await db.query(
          `DELETE FROM daily_deliveries
           WHERE client_id = $1 AND meal_type = $2 AND date >= $3 AND status IN ('pending', 'assigned')`,
          [clientId, meal_type, today]
        );
      }

      await db.query('COMMIT');
      return NextResponse.json<ApiResponse>({
        success: true,
        data: {
          subscription: updated.rows[0],
          cancelled_meal: meal_type,
          action: 'cancelled_meal',
          remaining_active: anyRemaining,
        },
      });
    } catch (e) {
      await db.query('ROLLBACK');
      throw e;
    } finally {
      db.release();
    }
  } catch (err) {
    console.error('[admin/clients/[id]/subscription PATCH]', err);
    return NextResponse.json<ApiResponse>({ success: false, error: 'Server error' }, { status: 500 });
  }
}

