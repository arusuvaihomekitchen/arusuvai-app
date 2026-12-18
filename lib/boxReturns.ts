import type { BoxReturnStatus } from '@/types';

// A partial return leaves the outstanding boxes in the not-returned category.
export function boxReturn(status: BoxReturnStatus, total: number, count?: number) {
  const returned = count ?? (status === 'returned' ? total : 0);
  if (!Number.isInteger(returned) || returned < 0 || returned > total) return null;
  const state = returned === total ? 'returned' : returned > 0 ? 'not_returned' : status;
  if (state === 'returned' && returned !== total) return null;
  return { status: state, returned };
}
