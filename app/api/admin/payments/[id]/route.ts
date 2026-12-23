import { NextRequest, NextResponse } from 'next/server';
import pool from '@/lib/db';
import { getSession } from '@/lib/session';
import type { ApiResponse } from '@/types';

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getSession();
    if (session?.role !== 'admin') {
      return NextResponse.json<ApiResponse>({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const { id } = await params;
    const result = await pool.query('SELECT proof_image FROM payments WHERE id = $1', [id]);
    if (!result.rowCount) {
      return NextResponse.json<ApiResponse>({ success: false, error: 'Payment not found' }, { status: 404 });
    }
    const history = await pool.query(`SELECT id, paid_amount, settled_at, payment_method, payment_reference, payment_notes, proof_image
      FROM payment_receipt_history WHERE payment_id=$1 ORDER BY archived_at DESC, id DESC`, [id]);
    const installments = await pool.query(`SELECT id, amount, recorded_at, voided_at, payment_method, payment_reference, payment_notes, proof_image
      FROM payment_installments WHERE payment_id=$1 ORDER BY recorded_at DESC, id DESC`, [id]);
    return NextResponse.json<ApiResponse>(
      { success: true, data: { ...result.rows[0], history: history.rows, installments: installments.rows } },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err) {
    console.error('[admin/payments/[id] GET]', err);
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

    const { id } = await params;
    const { status, payment_method, payment_reference, payment_notes, proof_image, expected_amount, expected_paid_amount, verified_paid_amount, installment_amount, installment_id, void_installment_id } = await req.json();

    if (!['paid', 'unpaid'].includes(status)) {
      return NextResponse.json<ApiResponse>({ success: false, error: 'Invalid status' }, { status: 400 });
    }

    const db = await pool.connect();
    try {
    await db.query('BEGIN');
    const existing = await db.query('SELECT * FROM payments WHERE id=$1 FOR UPDATE', [id]);
    if (!existing.rowCount) {
      await db.query('ROLLBACK');
      return NextResponse.json<ApiResponse>({ success: false, error: 'Payment not found' }, { status: 404 });
    }
    const old = existing.rows[0];
    if (installment_amount !== undefined) {
      if (typeof installment_id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(installment_id)) {
        await db.query('ROLLBACK');
        return NextResponse.json<ApiResponse>({ success: false, error: 'Invalid payment request. Reopen and try again.' }, { status: 400 });
      }
      const previous = await db.query('SELECT payment_id FROM payment_installments WHERE id=$1', [installment_id]);
      if (previous.rowCount) {
        await db.query('ROLLBACK');
        if (previous.rows[0].payment_id !== id) return NextResponse.json<ApiResponse>({ success: false, error: 'Invalid payment request.' }, { status: 409 });
        return NextResponse.json<ApiResponse>({ success: true, data: { id, already_recorded: true } });
      }
    }
    if (expected_amount === undefined || expected_paid_amount === undefined ||
        Number(expected_amount) !== Number(old.amount) || Number(expected_paid_amount) !== Number(old.paid_amount)) {
      await db.query('ROLLBACK');
      return NextResponse.json<ApiResponse>({ success: false, error: 'The amount changed. Close and reopen the payment before saving.' }, { status: 409 });
    }
    if (void_installment_id !== undefined) {
      if (typeof void_installment_id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(void_installment_id)) {
        await db.query('ROLLBACK');
        return NextResponse.json<ApiResponse>({ success: false, error: 'Invalid payment entry.' }, { status: 400 });
      }
      const entry = await db.query('SELECT amount,voided_at FROM payment_installments WHERE id=$1 AND payment_id=$2 FOR UPDATE', [void_installment_id, id]);
      if (!entry.rowCount || entry.rows[0].voided_at || Number(entry.rows[0].amount) > Number(old.paid_amount)) {
        await db.query('ROLLBACK');
        return NextResponse.json<ApiResponse>({ success: false, error: 'This entry cannot be reversed. Reopen the payment and review its balance.' }, { status: 409 });
      }
      await db.query('UPDATE payment_installments SET voided_at=now(),voided_by=$2 WHERE id=$1', [void_installment_id, session.id]);
      const updated = await db.query(`UPDATE payments SET paid_amount=paid_amount-$2,
        status=CASE WHEN paid_amount-$2 >= COALESCE(amount,0) AND paid_amount-$2 > 0 THEN 'paid' ELSE 'unpaid' END,
        settled_at=CASE WHEN paid_amount-$2 >= COALESCE(amount,0) AND paid_amount-$2 > 0 THEN settled_at ELSE NULL END
        WHERE id=$1 RETURNING id,status,paid_amount`, [id, entry.rows[0].amount]);
      await db.query('COMMIT');
      return NextResponse.json<ApiResponse>({ success: true, data: updated.rows[0] });
    }
    if (verified_paid_amount !== undefined) {
      if (!old.paid_amount_unverified) {
        await db.query('ROLLBACK');
        return NextResponse.json<ApiResponse>({ success: false, error: 'This earlier payment has already been reviewed. Reopen the payment to see its current balance.' }, { status: 409 });
      }
      if (typeof verified_paid_amount !== 'number' || !Number.isFinite(verified_paid_amount) || verified_paid_amount < 0 || verified_paid_amount > 99999999.99) {
        await db.query('ROLLBACK');
        return NextResponse.json<ApiResponse>({ success: false, error: 'Enter a valid non-negative paid amount.' }, { status: 400 });
      }
      await db.query(`INSERT INTO payment_receipt_history(payment_id, paid_amount, settled_at, payment_method, payment_reference, payment_notes, proof_image, paid_by)
        SELECT id, paid_amount, settled_at, payment_method, payment_reference, payment_notes, proof_image, paid_by FROM payments WHERE id=$1`, [id]);
      const corrected = await db.query(`UPDATE payments SET paid_amount=$2, paid_amount_unverified=false,
        status=CASE WHEN $2::numeric >= COALESCE(amount,0) AND $2::numeric > 0 THEN 'paid' ELSE 'unpaid' END
        WHERE id=$1 RETURNING id, status, (proof_image IS NOT NULL) AS has_proof`, [id, verified_paid_amount]);
      await db.query('COMMIT');
      return NextResponse.json<ApiResponse>({ success: true, data: corrected.rows[0] });
    }
    if (installment_amount !== undefined) {
      const amount = Number(installment_amount);
      const cents = Math.round(amount * 100);
      const remainingCents = Math.round((Number(old.amount || 0) - Number(old.paid_amount || 0)) * 100);
      if (old.paid_amount_unverified) {
        await db.query('ROLLBACK');
        return NextResponse.json<ApiResponse>({ success: false, error: 'Verify the earlier amount received before recording a new payment.' }, { status: 409 });
      }
      if (typeof installment_amount !== 'number' || !Number.isFinite(amount) || cents <= 0 || Math.abs(amount * 100 - cents) > 0.000001 || cents > remainingCents) {
        await db.query('ROLLBACK');
        return NextResponse.json<ApiResponse>({ success: false, error: 'Enter an amount greater than zero and no more than the remaining balance, with up to two decimal places.' }, { status: 400 });
      }
      await db.query(`INSERT INTO payment_installments(id, payment_id, amount, payment_method, payment_reference, payment_notes, proof_image, recorded_by)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8)`, [installment_id, id, amount, payment_method || null, payment_reference || null, payment_notes || null, proof_image || null, session.id]);
      const result = await db.query(`UPDATE payments SET paid_amount=paid_amount+$2,
        status=CASE WHEN paid_amount+$2 >= COALESCE(amount,0) THEN 'paid' ELSE 'unpaid' END,
        settled_at=CASE WHEN paid_amount+$2 >= COALESCE(amount,0) THEN CURRENT_DATE ELSE NULL END
        WHERE id=$1 RETURNING id,status,paid_amount`, [id, amount]);
      await db.query('COMMIT');
      return NextResponse.json<ApiResponse>({ success: true, data: result.rows[0] });
    }
    if (status === 'unpaid' && Number(old.paid_amount) > 0) {
      const entries = await db.query('SELECT 1 FROM payment_installments WHERE payment_id=$1 AND voided_at IS NULL LIMIT 1', [id]);
      if (entries.rowCount) {
        await db.query('ROLLBACK');
        return NextResponse.json<ApiResponse>({ success: false, error: 'This payment has recorded installments. Contact support to correct them.' }, { status: 409 });
      }
    }
    if (status === 'paid' && Number(old.paid_amount) < Number(old.amount || 0) && Number(old.amount || 0) > 0) {
      await db.query('ROLLBACK');
      return NextResponse.json<ApiResponse>({ success: false, error: 'Enter the amount received to record a payment.' }, { status: 400 });
    }
    if (old.paid_amount_unverified && status === 'paid') {
      await db.query('ROLLBACK');
      return NextResponse.json<ApiResponse>({ success: false, error: 'Verify the earlier amount received before marking this payment paid.' }, { status: 409 });
    }
    if (Number(old.paid_amount) > 0 && (status === 'unpaid' || proof_image !== undefined || (status === 'paid' && Number(old.amount) !== Number(old.paid_amount)))) {
      await db.query(`INSERT INTO payment_receipt_history(payment_id, paid_amount, settled_at, payment_method, payment_reference, payment_notes, proof_image, paid_by)
        SELECT id, paid_amount, settled_at, payment_method, payment_reference, payment_notes, proof_image, paid_by FROM payments WHERE id=$1`, [id]);
    }
    const result =
      status === 'paid'
        ? await db.query(
            `UPDATE payments
             SET status = 'paid',
                 paid_amount = GREATEST(COALESCE(amount, 0), paid_amount),
                 paid_amount_unverified = false,
                 settled_at = CASE WHEN paid_amount < COALESCE(amount, 0) THEN CURRENT_DATE ELSE COALESCE(settled_at, CURRENT_DATE) END,
                 payment_method = COALESCE($2, payment_method, 'UPI'),
                 payment_reference = $3,
                 payment_notes = $4,
                 proof_image = CASE WHEN $7 THEN $5 WHEN paid_amount < COALESCE(amount, 0) THEN NULL ELSE proof_image END,
                 paid_by = $6
             WHERE id = $1
             RETURNING id, status, (proof_image IS NOT NULL) AS has_proof`,
            [
              id,
              payment_method || null,
              payment_reference !== undefined ? payment_reference : null,
              payment_notes !== undefined ? payment_notes : null,
              proof_image !== undefined ? proof_image : null,
              session.id,
              proof_image !== undefined,
            ]
          )
        : await db.query(
            `UPDATE payments
             SET status = 'unpaid',
                 paid_amount = 0,
                 paid_amount_unverified = false,
                 settled_at = NULL,
                 paid_by = NULL,
                 proof_image = NULL,
                 payment_reference = NULL,
                 payment_notes = NULL
             WHERE id = $1
             RETURNING id, status, (proof_image IS NOT NULL) AS has_proof`,
            [id]
          );

    await db.query('COMMIT');
    return NextResponse.json<ApiResponse>({ success: true, data: result.rows[0] });
    } catch (err) { await db.query('ROLLBACK'); throw err; }
    finally { db.release(); }
  } catch (err) {
    console.error('[admin/payments/[id] PATCH]', err);
    return NextResponse.json<ApiResponse>({ success: false, error: 'Server error' }, { status: 500 });
  }
}
