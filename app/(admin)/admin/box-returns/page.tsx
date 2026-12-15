'use client';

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

  async function updateStatus(id: string, box_return_status: BoxReturnStatus) {
    setUpdatingId(id);
    try {
      const res = await fetch(`/api/admin/deliveries/${id}/box-return`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ box_return_status }),
      });
      if (res.ok) {
        invalidateCache('/api/admin/today');
        await loadData();
      }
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
      ) : filtered.length === 0 ? (
        <div style={{ textAlign: 'center', padding: 40, background: 'white', borderRadius: 16, border: '1px solid var(--color-border)' }}>
          <div style={{ fontSize: 32, marginBottom: 8 }}>📦</div>
          <div style={{ fontWeight: 700, color: 'var(--color-text)' }}>No matching box records found</div>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {filtered.map((r) => {
            const isNotRet = r.box_return_status === 'not_returned';
            const isRet = r.box_return_status === 'returned';
            return (
              <div
                key={r.id}
                style={{
                  background: isNotRet ? '#FEF2F2' : 'white',
                  border: `1.5px solid ${isNotRet ? '#FCA5A5' : isRet ? '#BBF7D0' : '#FDE68A'}`,
                  borderRadius: 14,
                  padding: '12px 16px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: 10,
                }}
              >
                <div style={{ minWidth: 220 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <Link
                      href={`/admin/clients/${r.client_id}`}
                      style={{ fontWeight: 800, fontSize: 14.5, color: 'var(--color-text)', textDecoration: 'none' }}
                    >
                      {r.client_name}
                    </Link>
                    <span style={{
                      fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 999,
                      background: '#F3F4F6', color: '#374151',
                    }}>
                      {r.meal_type} · {new Date(`${String(r.date).slice(0, 10)}T12:00:00+05:30`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' })}
                    </span>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--color-text-muted)', marginTop: 3 }}>
                    📞 {r.phone_number} · 📍 {r.location || '—'} {r.delivery_person_name ? `· 🛵 ${r.delivery_person_name}` : ''}
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span style={{
                    padding: '4px 10px',
                    borderRadius: 999,
                    fontSize: 11.5,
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
                        padding: '6px 12px',
                        borderRadius: 8,
                        border: 'none',
                        background: '#16A34A',
                        color: 'white',
                        fontSize: 12,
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
                      padding: '6px 8px',
                      borderRadius: 8,
                      border: '1px solid var(--color-border)',
                      fontSize: 12,
                      fontWeight: 600,
                      background: 'white',
                    }}
                  >
                    <option value="pending">Pending</option>
                    <option value="returned">Returned</option>
                    <option value="not_returned">Not Returned</option>
                  </select>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
