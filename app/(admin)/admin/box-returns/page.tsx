'use client';

import BoxCount from '@/components/ui/BoxCount';
import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import type { BoxReturnStatus } from '@/types';
import { invalidateCache } from '@/lib/clientCache';

interface BoxReturnRow {
  id: string;
  client_id: string;
  client_name: string;
  phone_number: string;
  location: string;
  pincode?: string;
  date: string;
  meal_type: string;
  delivery_person_name: string | null;
  delivered_at: string | null;
  boxes: number;
  collected: number;
  box_return_status: BoxReturnStatus;
  box_return_updated_at: string | null;
}

export default function AdminBoxReturnsPage() {
  const [rows, setRows] = useState<BoxReturnRow[]>([]);
  const [counts, setCounts] = useState({ not_returned_count: 0, pending_count: 0, returned_count: 0 });
  const [filter, setFilter] = useState<'unreturned' | 'not_returned' | 'pending' | 'returned' | 'all'>('unreturned');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/box-returns?status=${filter}`, { cache: 'no-store' });
      const json = await res.json();
      if (json.success && json.data) {
        setRows(json.data.rows || []);
        setCounts(json.data.counts || { not_returned_count: 0, pending_count: 0, returned_count: 0 });
      }
    } finally {
      setLoading(false);
    }
  }, [filter]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  async function updateStatus(id: string, box_return_status: BoxReturnStatus, returned_qty?: number) {
    setUpdatingId(id);
    try {
      const res = await fetch(`/api/admin/deliveries/${id}/box-return`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ box_return_status, returned_qty }),
      });
      if (!res.ok) alert('Could not save the return count. Please retry.');
      if (res.ok) {
        invalidateCache('/api/admin/today');
        await loadData();
      }
    } finally {
      setUpdatingId(null);
    }
  }

  async function markAllForClientReturned(ids: string[]) {
    if (ids.length === 0) return;
    setUpdatingId(ids[0]);
    try {
      await Promise.all(
        ids.map((id) =>
          fetch(`/api/admin/deliveries/${id}/box-return`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ box_return_status: 'returned' }),
          })
        )
      );
      invalidateCache('/api/admin/today');
      await loadData();
    } finally {
      setUpdatingId(null);
    }
  }

  const filtered = rows.filter((r) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      r.client_name?.toLowerCase().includes(q) ||
      r.phone_number?.toLowerCase().includes(q) ||
      r.location?.toLowerCase().includes(q) ||
      r.delivery_person_name?.toLowerCase().includes(q)
    );
  });

  const groupedClients = Array.from(
    filtered
      .reduce((acc, row) => {
        const grp = acc.get(row.client_id) || {
          client_id: row.client_id,
          client_name: row.client_name,
          phone_number: row.phone_number,
          location: row.location,
          items: [] as BoxReturnRow[],
        };
        grp.items.push(row);
        acc.set(row.client_id, grp);
        return acc;
      }, new Map<string, { client_id: string; client_name: string; phone_number: string; location: string; items: BoxReturnRow[] }>())
      .values()
  );

  return (
    <div style={{ animation: 'fadeIn 0.3s ease' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginBottom: 16 }}>
        <div>
          <h1 style={{ fontSize: 22, fontWeight: 900, color: 'var(--color-text)', fontFamily: 'Georgia, serif', margin: 0 }}>
            📥 Unreturned Food Boxes
          </h1>
          <p style={{ fontSize: 12.5, color: 'var(--color-text-light)', margin: '2px 0 0' }}>
            Track every tiffin box across all delivery dates and mark boxes returned.
          </p>
        </div>
        <Link
          href="/admin"
          style={{
            padding: '8px 14px',
            borderRadius: 10,
            border: '1px solid var(--color-border)',
            background: 'white',
            fontSize: 12.5,
            fontWeight: 700,
            color: 'var(--color-primary)',
            textDecoration: 'none',
          }}
        >
          ← Today&apos;s List
        </Link>
      </div>

      {/* Summary Cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10, marginBottom: 16 }}>
        <div style={{ background: '#FEF2F2', border: '1.5px solid #FECACA', borderRadius: 14, padding: '12px 16px' }}>
          <div style={{ fontSize: 11, fontWeight: 700, color: '#991B1B', textTransform: 'uppercase' }}>Not Returned</div>
          <div style={{ fontSize: 24, fontWeight: 900, color: '#B91C1C', marginTop: 2 }}>{counts.not_returned_count}</div>
        </div>
        <div style={{ background: '#FFFBEB', border: '1.5px solid #FDE68A', borderRadius: 14, padding: '12px 16px' }}>
          <div style={{ fontSize: 11, fontWeight: 700, color: '#92400E', textTransform: 'uppercase' }}>Pending Check</div>
          <div style={{ fontSize: 24, fontWeight: 900, color: '#B45309', marginTop: 2 }}>{counts.pending_count}</div>
        </div>
        <div style={{ background: '#F0FDF4', border: '1.5px solid #BBF7D0', borderRadius: 14, padding: '12px 16px' }}>
          <div style={{ fontSize: 11, fontWeight: 700, color: '#166534', textTransform: 'uppercase' }}>Returned</div>
          <div style={{ fontSize: 24, fontWeight: 900, color: '#15803D', marginTop: 2 }}>{counts.returned_count}</div>
        </div>
      </div>

      {/* Filters & Search */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBottom: 14 }}>
        {([
          { k: 'unreturned', label: `Unreturned + Pending (${counts.not_returned_count + counts.pending_count})` },
          { k: 'not_returned', label: `✕ Not Returned (${counts.not_returned_count})` },
          { k: 'pending', label: `⏳ Pending (${counts.pending_count})` },
          { k: 'returned', label: `✓ Returned (${counts.returned_count})` },
          { k: 'all', label: 'All Delivered' },
        ] as const).map((tab) => {
          const active = filter === tab.k;
          return (
            <button
              key={tab.k}
              type="button"
              onClick={() => setFilter(tab.k)}
              style={{
                padding: '7px 12px',
                borderRadius: 10,
                fontSize: 12,
                fontWeight: 700,
                cursor: 'pointer',
                border: active ? '1.5px solid var(--color-primary)' : '1px solid var(--color-border)',
                background: active ? 'var(--color-primary-light)' : 'white',
                color: active ? 'var(--color-primary)' : 'var(--color-text-muted)',
              }}
            >
              {tab.label}
            </button>
          );
        })}

        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search client, phone, area, rider..."
          style={{
            marginLeft: 'auto',
            minWidth: 220,
            flex: '1 1 220px',
            maxWidth: 340,
            padding: '8px 12px',
            borderRadius: 10,
            border: '1px solid var(--color-border)',
            fontSize: 13,
            background: 'white',
          }}
        />
      </div>

      {loading ? (
        <div style={{ textAlign: 'center', padding: 40, color: 'var(--color-text-light)' }}>Loading box return records…</div>
      ) : groupedClients.length === 0 ? (
        <div style={{ textAlign: 'center', padding: 40, background: 'white', borderRadius: 16, border: '1px solid var(--color-border)' }}>
          <div style={{ fontSize: 32, marginBottom: 8 }}>📦</div>
          <div style={{ fontWeight: 700, color: 'var(--color-text)' }}>No matching box records found</div>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {groupedClients.map((grp) => {
            const due = grp.items.reduce((sum, i) => sum + i.boxes - i.collected, 0);
            const returned = grp.items.reduce((sum, i) => sum + i.collected, 0);
            const unreturnedIds = grp.items.filter((i) => i.box_return_status !== 'returned').map((i) => i.id);
            const hasNotRet = grp.items.some((i) => i.box_return_status === 'not_returned');
            const allRet = unreturnedIds.length === 0;
            return (
              <div
                key={grp.client_id}
                style={{
                  background: hasNotRet ? '#FEF2F2' : 'white',
                  border: `1.5px solid ${hasNotRet ? '#FCA5A5' : allRet ? '#BBF7D0' : '#FDE68A'}`,
                  borderRadius: 16,
                  padding: '14px 16px',
                }}
              >
                {/* Grouped Client Header */}
                <div style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: 10,
                  paddingBottom: 10,
                  marginBottom: 10,
                  borderBottom: '1px solid rgba(0,0,0,0.06)',
                }}>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <Link
                        href={`/admin/clients/${grp.client_id}`}
                        style={{ fontWeight: 800, fontSize: 15.5, color: 'var(--color-text)', textDecoration: 'none' }}
                      >
                        {grp.client_name}
                      </Link>
                      <span style={{
                        fontSize: 11, fontWeight: 800, padding: '2px 9px', borderRadius: 999,
                        background: unreturnedIds.length > 0 ? '#FEE2E2' : '#DCFCE7',
                        color: unreturnedIds.length > 0 ? '#991B1B' : '#166534',
                      }}>
                        {unreturnedIds.length > 0
                          ? `${due} Box${due > 1 ? 'es' : ''} Pending`
                          : `${returned} Returned`}
                      </span>
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--color-text-muted)', marginTop: 3 }}>
                      📞 {grp.phone_number} · 📍 {grp.location || '—'}
                    </div>
                  </div>

                  {unreturnedIds.length > 1 && (
                    <button
                      type="button"
                      disabled={updatingId !== null}
                      onClick={() => markAllForClientReturned(unreturnedIds)}
                      style={{
                        padding: '7px 13px',
                        borderRadius: 9,
                        border: 'none',
                        background: '#16A34A',
                        color: 'white',
                        fontSize: 12,
                        fontWeight: 700,
                        cursor: 'pointer',
                      }}
                    >
                      {updatingId && unreturnedIds.includes(updatingId)
                        ? 'Saving…'
                        : `✓ Mark All Returned (${due})`}
                    </button>
                  )}
                </div>

                {/* Individual Date Entries for this Client */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {grp.items.map((r) => {
                    const isNotRet = r.box_return_status === 'not_returned';
                    const isRet = r.box_return_status === 'returned';
                    return (
                      <div
                        key={r.id}
                        style={{
                          background: 'white',
                          border: `1px solid ${isNotRet ? '#FECACA' : isRet ? '#BBF7D0' : '#E5E7EB'}`,
                          borderRadius: 10,
                          padding: '9px 12px',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          flexWrap: 'wrap',
                          gap: 8,
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          <span style={{
                            fontSize: 12, fontWeight: 700, color: '#1F2937',
                          }}>
                            {new Date(`${String(r.date).slice(0, 10)}T12:00:00+05:30`).toLocaleDateString('en-IN', {
                              day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata',
                            })} · {r.meal_type}
                          </span>
                          {r.delivery_person_name && (
                            <span style={{ fontSize: 11.5, color: 'var(--color-text-muted)' }}>
                              🛵 {r.delivery_person_name}
                            </span>
                          )}
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          <span style={{
                            padding: '3px 9px',
                            borderRadius: 999,
                            fontSize: 11,
                            fontWeight: 800,
                            background: isNotRet ? '#FEE2E2' : isRet ? '#DCFCE7' : '#FEF3C7',
                            color: isNotRet ? '#991B1B' : isRet ? '#166534' : '#92400E',
                          }}>
                            {isNotRet ? '✕ Not Returned' : isRet ? '✓ Returned' : '⏳ Pending'}
                          </span>

                          {!isRet && (
                            <button
                              type="button"
                              disabled={updatingId === r.id}
                              onClick={() => updateStatus(r.id, 'returned')}
                              style={{
                                padding: '5px 11px',
                                borderRadius: 8,
                                border: 'none',
                                background: '#16A34A',
                                color: 'white',
                                fontSize: 11.5,
                                fontWeight: 700,
                                cursor: 'pointer',
                              }}
                            >
                              {updatingId === r.id ? 'Saving…' : '✓ Mark Returned'}
                            </button>
                          )}
                          <select
                            value={r.box_return_status}
                            disabled={updatingId === r.id}
                            onChange={(e) => updateStatus(r.id, e.target.value as BoxReturnStatus)}
                            style={{
                              padding: '5px 8px',
                              borderRadius: 8,
                              border: '1px solid var(--color-border)',
                              fontSize: 11.5,
                              fontWeight: 600,
                              background: 'white',
                            }}
                          >
                            <option value="pending">Pending</option>
                            <option value="returned">Returned</option>
                            <option value="not_returned">Not Returned</option>
                          </select>
                          <BoxCount total={r.boxes} collected={r.collected} disabled={!!updatingId}
                            onSave={n => updateStatus(r.id, 'not_returned', n)} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
