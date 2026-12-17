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
    return NextResponse.json<ApiResponse>(
      { success: true, data: result.rows[0] },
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
    const { status, payment_method, payment_reference, payment_notes, proof_image } = await req.json();

    if (!['paid', 'unpaid'].includes(status)) {
      return NextResponse.json<ApiResponse>({ success: false, error: 'Invalid status' }, { status: 400 });
    }

    const result =
      status === 'paid'
        ? await pool.query(
            `UPDATE payments
             SET status = 'paid',
                 settled_at = COALESCE(settled_at, CURRENT_DATE),
                 payment_method = COALESCE($2, payment_method, 'UPI'),
                 payment_reference = COALESCE($3, payment_reference),
                 payment_notes = COALESCE($4, payment_notes),
                 proof_image = CASE WHEN $7 THEN $5 ELSE proof_image END,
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
        : await pool.query(
            `UPDATE payments
             SET status = 'unpaid',
                 settled_at = NULL,
                 paid_by = NULL
             WHERE id = $1
             RETURNING id, status, (proof_image IS NOT NULL) AS has_proof`,
            [id]
          );

    if (result.rowCount === 0) {
      return NextResponse.json<ApiResponse>({ success: false, error: 'Payment not found' }, { status: 404 });
    }

    return NextResponse.json<ApiResponse>({ success: true, data: result.rows[0] });
  } catch (err) {
    console.error('[admin/payments/[id] PATCH]', err);
    return NextResponse.json<ApiResponse>({ success: false, error: 'Server error' }, { status: 500 });
  }
}
