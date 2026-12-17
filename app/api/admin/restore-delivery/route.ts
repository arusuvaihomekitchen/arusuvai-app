import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/session';
import { adjustDelivery } from '@/lib/adjustDelivery';

export async function POST(req: NextRequest) {
  try {
    const session = await getSession();
    if (session?.role !== 'admin') {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
    return await adjustDelivery(await req.json(), session.id, true);
  } catch (err) {
    console.error('[admin/restore-delivery]', err);
    return NextResponse.json({ success: false, error: 'Could not restore delivery.' }, { status: 500 });
  }
}
