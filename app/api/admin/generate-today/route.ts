import { NextRequest, NextResponse } from 'next/server';
import { todayIST } from '@/lib/dateUtils';
import { getSession } from '@/lib/session';
import { syncAndFetchTodayDeliveries } from '@/lib/todayDeliveries';
import type { ApiResponse } from '@/types';

export async function POST(req: NextRequest) {
  try {
    const session = await getSession();
    if (session?.role !== 'admin') {
      return NextResponse.json<ApiResponse>({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
    const body = await req.json().catch(() => ({}));
    const date = body.date || req.nextUrl.searchParams.get('date') || todayIST();
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) {
      return NextResponse.json<ApiResponse>({ success: false, error: 'Choose a valid date.' }, { status: 400 });
    }
    // Reuse the same eligibility and history protection as Today's List.
    const deliveries = await syncAndFetchTodayDeliveries(date);
    return NextResponse.json<ApiResponse>({ success: true, data: deliveries });
  } catch (err) {
    console.error('[admin/generate-today]', err);
    return NextResponse.json<ApiResponse>({ success: false, error: 'Server error' }, { status: 500 });
  }
}
