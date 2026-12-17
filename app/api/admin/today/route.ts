import { NextRequest, NextResponse } from 'next/server';
import { todayIST } from '@/lib/dateUtils';
import { syncAndFetchTodayDeliveries } from '@/lib/todayDeliveries';
import type { ApiResponse } from '@/types';

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const date = searchParams.get('date') ?? todayIST();
    const deliveries = await syncAndFetchTodayDeliveries(date, searchParams.get('skipSync') === '1');
    return NextResponse.json<ApiResponse>({ success: true, data: deliveries });
  } catch (err) {
    console.error('[admin/today GET]', err);
    return NextResponse.json<ApiResponse>({ success: false, error: 'Server error' }, { status: 500 });
  }
}
