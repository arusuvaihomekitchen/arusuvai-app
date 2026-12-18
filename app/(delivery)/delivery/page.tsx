'use client';

import React, { useEffect, useState, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import Badge from '@/components/ui/Badge';
import Modal from '@/components/ui/Modal';
import Button from '@/components/ui/Button';
import { buildDeliveredNotificationMessage, buildWhatsAppUrl } from '@/lib/whatsappUtils';
import type { BoxReturnStatus, DailyDelivery } from '@/types';

type PastBoxRow = {
  id: string;
  client_id: string;
  client_name: string;
  phone_number: string | null;
  location: string | null;
  gmap_link: string | null;
  date: string;
  meal_type: string;
  box_return_status: BoxReturnStatus;
};

type RiderDelivery = DailyDelivery & {
  delivery_note_client?: string;
  skip_status?: string;
  skip_req_id?: string;
  selected_meal_label?: string;
  meal_qty?: number;
  meal_qty_override?: number | null;
  route_stop_number?: number | null;
  route_stop_group_size?: number;
  route_coords?: { lat: number; lng: number } | null;
};

function formatShortDate(iso: string) {
  return new Date(`${String(iso).slice(0, 10)}T12:00:00+05:30`).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    timeZone: 'Asia/Kolkata',
  });
}

function extractStopLocation(d: RiderDelivery): string {
  if (d.route_coords) {
    return `${d.route_coords.lat.toFixed(6)},${d.route_coords.lng.toFixed(6)}`;
  }
  if (d.gmap_link) {
    const coordMatch = d.gmap_link.match(/(-?\d+\.\d+),\s*(-?\d+\.\d+)/);
    if (coordMatch) return `${coordMatch[1]},${coordMatch[2]}`;
  }
  return [d.location, d.pincode, 'Chennai'].filter(Boolean).join(', ');
}

function buildMultiStopRouteUrls(stops: RiderDelivery[]): Array<{ label: string; url: string }> {
  if (stops.length === 0) return [];
  const seenKeys = new Set<string>();
  const uniquePoints: Array<{ point: string; fallbackLink?: string | null }> = [];
  for (const s of stops) {
    const pt = extractStopLocation(s);
    if (!pt) continue;
    const key = s.route_coords
      ? `${s.route_coords.lat.toFixed(4)},${s.route_coords.lng.toFixed(4)}`
      : pt.toLowerCase();
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    uniquePoints.push({ point: pt, fallbackLink: s.gmap_link });
  }
  if (uniquePoints.length === 0) return [];
  if (uniquePoints.length === 1) {
    const only = uniquePoints[0];
    return [{
      label: '🗺️ Open Route (1 stop)',
      url: only.fallbackLink || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(only.point)}`,
    }];
  }
  const batches: Array<{ label: string; url: string }> = [];
  for (let start = 0; start < uniquePoints.length; start += 10) {
    const chunk = uniquePoints.slice(start, start + 10);
    const dest = chunk[chunk.length - 1].point;
    const waypoints = chunk.slice(0, -1).map((c) => c.point).join('|');
    const url = chunk.length === 1
      ? (chunk[0].fallbackLink || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(dest)}`)
      : `https://www.google.com/maps/dir/?api=1&waypoints=${encodeURIComponent(waypoints)}&destination=${encodeURIComponent(dest)}&travelmode=two-wheeler`;
    const fromNum = start + 1;
    const toNum = start + chunk.length;
    batches.push({
      label: uniquePoints.length <= 10
        ? `🗺️ Open Full Route (${uniquePoints.length} stops)`
        : `🗺️ Route Stops ${fromNum}–${toNum}`,
      url,
    });
  }
  return batches;
}

type MealTab = 'Breakfast' | 'Lunch' | 'Dinner';

function dateStr(d: Date) {
  return d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

function formatDateDisplay(iso: string) {
  const d = new Date(iso);
  const isToday = iso === dateStr(new Date());
  const label = d.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  return isToday ? `Today — ${label}` : label;
}

export default function DeliveryTodayPage() {
  const router = useRouter();
  const [date, setDate] = useState(dateStr(new Date()));
  const [deliveries, setDeliveries] = useState<RiderDelivery[]>([]);
  const [pastUnreturned, setPastUnreturned] = useState<PastBoxRow[]>([]);
  const [boxDrafts, setBoxDrafts] = useState<Record<string, BoxReturnStatus>>({});
  const [mealTab, setMealTab] = useState<MealTab>('Lunch');
  const [loading, setLoading] = useState(true);
  const [updating, setUpdating] = useState<string | null>(null);
  const [personName, setPersonName] = useState('');
  const [signingOut, setSigningOut] = useState(false);
  const [confirmDeliveryTarget, setConfirmDeliveryTarget] = useState<RiderDelivery | null>(null);
  const [deliveredTpl, setDeliveredTpl] = useState<string | undefined>(undefined);
  const [postDeliveryNotify, setPostDeliveryNotify] = useState<{
    name: string;
    phone?: string | null;
    meal: string;
    message: string;
  } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const res = await fetch(`/api/delivery/today?date=${date}`, { cache: 'no-store' });
    if (res.status === 401) { router.push('/login'); return; }
    const data = await res.json();
    setDeliveries(data.data ?? []);
    setPastUnreturned(data.pastUnreturned ?? []);
    setLoading(false);
  }, [router, date]);

  useEffect(() => { load(); }, [load]);

  function navDate(dir: number) {
    const d = new Date(date + 'T00:00:00');
    d.setDate(d.getDate() + dir);
    setDate(dateStr(d));
  }

  // Get name & delivery WhatsApp template
  useEffect(() => {
    fetch('/api/auth/me').then((r) => {
      if (r.ok) r.json().then((d) => setPersonName(d.data?.name ?? ''));
    }).catch(() => {});
    fetch('/api/whatsapp-templates', { cache: 'no-store' })
      .then((r) => r.json())
      .then((res) => {
        if (res.success && res.data?.whatsapp_delivered_template) {
          setDeliveredTpl(res.data.whatsapp_delivered_template);
        }
      })
      .catch(() => {});
  }, []);

  async function markStatus(
    id: string,
    status: 'delivered' | 'not_available' | 'assigned',
    currentBox?: BoxReturnStatus,
    targetRow?: RiderDelivery
  ) {
    setUpdating(id);
    const boxStatus = boxDrafts[id] || currentBox || 'pending';
    const res = await fetch(`/api/delivery/deliveries/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        status,
        expected_override: targetRow ? targetRow.meal_qty_override ?? null : undefined,
        delivery_note: status === 'not_available' ? 'Client not available at site' : undefined,
        box_return_status: boxStatus,
      }),
    });
    setUpdating(null);
    await load();
    if (!res.ok) {
      alert('Could not save the delivery. Check the latest assignment and box count.');
      return;
    }
    if (status === 'delivered' && targetRow) {
      setPostDeliveryNotify({
        name: targetRow.client_name || 'Customer',
        phone: targetRow.phone_number,
        meal: targetRow.meal_type,
        message: buildDeliveredNotificationMessage(
          targetRow.client_name || 'Customer',
          targetRow.meal_type,
          deliveredTpl
        ),
      });
    }
  }

  async function updateBoxOnly(id: string, box_return_status: BoxReturnStatus) {
    setUpdating(id);
    await fetch(`/api/delivery/deliveries/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ box_return_status }),
    });
    setUpdating(null);
    load();
  }

  async function markBoxesReturned(ids: string[]) {
    if (ids.length === 0) return;
    setUpdating(ids[0]);
    try {
      const responses = await Promise.all(
        ids.map((id) =>
          fetch(`/api/delivery/deliveries/${id}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ box_return_status: 'returned' }),
          })
        )
      );
      if (responses.some((r) => !r.ok)) {
        alert('Could not update one or more box return statuses. Refreshing latest list.');
      }
      await load();
    } finally {
      setUpdating(null);
    }
  }

  async function signOut() {
    setSigningOut(true);
    await fetch('/api/auth/logout', { method: 'POST' });
    router.push('/login');
    router.refresh();
  }

  const filtered   = deliveries.filter((d) => d.meal_type === mealTab);
  const toDeliver  = filtered.filter((d) => d.status === 'assigned');
  const done       = filtered.filter((d) => ['delivered', 'not_available'].includes(d.status));
  const bfastCount = deliveries.filter((d) => d.meal_type === 'Breakfast').length;
  const lunchCount = deliveries.filter((d) => d.meal_type === 'Lunch').length;
  const dinnerCount= deliveries.filter((d) => d.meal_type === 'Dinner').length;
  const doneCount  = filtered.filter((d) => d.status === 'delivered').length;
  const totalCount = filtered.length;
  const progress   = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0;

  const toDeliverClientIds = new Set(toDeliver.map((d) => d.client_id));
  const standalonePastGroups = Array.from(
    pastUnreturned
      .filter((p) => !toDeliverClientIds.has(p.client_id))
      .reduce((acc, row) => {
        const g = acc.get(row.client_id) || {
          client_id: row.client_id,
          client_name: row.client_name,
          phone_number: row.phone_number,
          location: row.location,
          items: [] as PastBoxRow[],
        };
        g.items.push(row);
        acc.set(row.client_id, g);
        return acc;
      }, new Map<string, { client_id: string; client_name: string; phone_number: string | null; location: string | null; items: PastBoxRow[] }>())
      .values()
  );

  return (
    <div style={{ minHeight: '100vh', background: 'var(--color-bg)', display: 'flex', flexDirection: 'column' }}>
      {/* Dark green header */}
      <header style={{
        background: 'linear-gradient(135deg, #2C5E2E, #1E4020)',
        padding: '16px 20px',
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
      }}>
        <div>
          <div style={{ fontSize: 11, color: '#A8D4A8', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em' }}>Delivery</div>
          <div style={{ fontSize: 19, fontWeight: 800, color: 'white', fontFamily: 'Georgia, serif' }}>
            {personName || 'Delivery Person'}
          </div>
        </div>
        <div style={{ textAlign: 'right' }}>
          <div style={{ fontSize: 16, fontWeight: 800, color: 'var(--color-accent)' }}>
            {deliveries.length} assigned
          </div>
          <button
            onClick={signOut}
            disabled={signingOut}
            style={{
              marginTop: 6, background: 'rgba(255,255,255,0.15)',
              border: '1px solid rgba(255,255,255,0.2)', borderRadius: 8,
              padding: '4px 10px', fontSize: 11, fontWeight: 700, color: 'white',
              cursor: 'pointer',
            }}
          >
            Sign Out
          </button>
        </div>
      </header>

      {/* Meal tabs */}
      <div style={{ background: 'white', borderBottom: '1px solid var(--color-border)', display: 'flex', padding: '6px 8px', gap: 4 }}>
        {(['Breakfast', 'Lunch', 'Dinner'] as MealTab[]).map((tab) => {
          const count = tab === 'Breakfast' ? bfastCount : tab === 'Lunch' ? lunchCount : dinnerCount;
          const active = mealTab === tab;
          return (
            <button key={tab} onClick={() => setMealTab(tab)}
              style={{
                flex: 1, padding: '10px 8px',
                background: active ? 'var(--color-primary)' : 'transparent',
                color: active ? 'white' : 'var(--color-text-muted)',
                border: 'none', borderRadius: 10,
                fontSize: 13, fontWeight: active ? 700 : 600, cursor: 'pointer',
              }}
            >
              {tab === 'Breakfast' ? '🍳' : tab === 'Lunch' ? '🍱' : '🌙'} {tab} ({count})
            </button>
          );
        })}
      </div>

      {/* Progress bar */}
      <div style={{ background: 'white', padding: '10px 16px', borderBottom: '1px solid var(--color-border)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, marginBottom: 4 }}>
          <span style={{ color: 'var(--color-text-muted)', fontWeight: 600 }}>
            {mealTab} progress
          </span>
          <span style={{ color: 'var(--color-primary)', fontWeight: 800 }}>
            {doneCount} of {totalCount} delivered
          </span>
        </div>
        <div style={{ background: 'var(--color-primary-light)', borderRadius: 4, height: 8 }}>
          <div style={{
            background: 'var(--color-primary)', height: 8, borderRadius: 4,
            width: `${progress}%`, transition: 'width 0.5s ease',
          }} />
        </div>
      </div>

      {/* List */}
      <main style={{ flex: 1, padding: '14px 16px', maxWidth: 600, width: '100%', margin: '0 auto' }}>
        {/* Date navigator */}
        <div style={{
          background: 'white', border: '1px solid var(--color-border)',
          borderRadius: 16, padding: '14px 20px',
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          marginBottom: 16,
        }}>
          <button onClick={() => navDate(-1)} style={navBtnStyle}>‹</button>
          <div style={{ textAlign: 'center' }}>
            <div style={{ fontSize: 10, color: 'var(--color-text-light)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em' }}>Delivery Date</div>
            <div style={{ fontSize: 16, fontWeight: 800, color: 'var(--color-primary)', fontFamily: 'Georgia, serif' }}>
              {formatDateDisplay(date)}
            </div>
          </div>
          <button onClick={() => navDate(1)} style={navBtnStyle}>›</button>
        </div>

        {loading ? (
          <div style={{ textAlign: 'center', padding: 40, color: 'var(--color-text-light)' }}>Loading your list…</div>
        ) : (
          <>
            {toDeliver.length > 0 && (
              <>
                <div style={{
                  display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap',
                  marginBottom: 10,
                }}>
                  <div style={{
                    fontSize: 11, fontWeight: 700, color: 'var(--color-text-muted)',
                    textTransform: 'uppercase', letterSpacing: '0.08em',
                  }}>
                    To Deliver — {toDeliver.length} remaining (Route Order)
                  </div>
                  {buildMultiStopRouteUrls(toDeliver).length > 0 && (
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {buildMultiStopRouteUrls(toDeliver).map((routeLink) => (
                        <a
                          key={routeLink.label}
                          href={routeLink.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          style={{
                            padding: '5px 10px', borderRadius: 8, background: '#EFF6FF', border: '1px solid #BFDBFE',
                            color: '#1D4ED8', fontSize: 11.5, fontWeight: 700, textDecoration: 'none',
                          }}
                        >
                          {routeLink.label}
                        </a>
                      ))}
                    </div>
                  )}
                </div>
                {toDeliver.map((d, idx) => (
                  <div key={d.id} style={{
                    background: 'white', border: '1.5px solid var(--color-border)',
                    borderRadius: 14, padding: 14, marginBottom: 8,
                  }}>
                    <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: 10 }}>
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          <span style={{ fontSize: 16, fontWeight: 800, color: 'var(--color-text)' }}>{d.client_name}</span>
                          {d.meal_qty != null && (
                            <span style={{
                              fontSize: 10.5, fontWeight: 800, padding: '2px 7px', borderRadius: 4,
                              background: '#FEF3C7', color: '#92400E', border: '1px solid #FDE68A',
                            }}>
                              ×{d.meal_qty} {d.meal_qty === 1 ? 'Box' : 'Boxes'}
                            </span>
                          )}
                          <span style={{
                            fontSize: 10, fontWeight: 800, padding: '2px 6px', borderRadius: 4,
                            background: (d.effective_diet || d.diet_override || d.diet_preference) === 'Non-Veg' ? '#FEF2F2' : '#F0FDF4',
                            color: (d.effective_diet || d.diet_override || d.diet_preference) === 'Non-Veg' ? '#991B1B' : '#166534',
                            border: '1px solid var(--color-border)'
                          }}>
                            {(d.effective_diet || d.diet_override || d.diet_preference) === 'Non-Veg' ? '🔴 Non-Veg' : '🟢 Veg'}
                          </span>
                          <span style={{
                            fontSize: 10, fontWeight: 700, padding: '2px 7px', borderRadius: 4,
                            background: d.meal_choice === 'alternative' ? '#FFFBEB' : '#F9FAFB',
                            color: d.meal_choice === 'alternative' ? '#92400E' : '#4B5563',
                            border: `1px solid ${d.meal_choice === 'alternative' ? '#FDE68A' : '#E5E7EB'}`,
                          }}>
                            {d.meal_choice === 'alternative' ? `🔄 ${d.selected_meal_label || 'Alternative'}` : '🍱 Default Meal'}
                          </span>
                          {d.skip_status === 'pending' && (
                            <Badge variant="pending">Skip Pending</Badge>
                          )}
                        </div>
                        <div style={{ fontSize: 13, color: 'var(--color-text-muted)', marginTop: 2 }}>📞 {d.phone_number}</div>
                        <div style={{ fontSize: 12, color: 'var(--color-text-light)', marginTop: 2, display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                          📍 {d.location}
                          {d.gmap_link && (
                            <a href={d.gmap_link} target="_blank" rel="noopener noreferrer" style={{ background: 'var(--color-primary-light)', color: 'var(--color-primary)', textDecoration: 'none', padding: '2px 8px', borderRadius: 12, fontSize: 11, fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                              🗺️ Open in Maps
                            </a>
                          )}
                        </div>
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4, flexShrink: 0 }}>
                        <div style={{
                          minWidth: 32, height: 32, padding: '0 6px',
                          background: 'var(--color-primary-light)', borderRadius: 8,
                          display: 'flex', alignItems: 'center', justifyContent: 'center',
                          color: 'var(--color-primary)', fontWeight: 900, fontSize: 15,
                        }}>
                          #{d.route_stop_number ?? idx + 1}
                        </div>
                        {(d.route_stop_group_size ?? 1) > 1 && (
                          <span style={{
                            fontSize: 9.5, fontWeight: 800, padding: '2px 6px', borderRadius: 999,
                            background: '#EFF6FF', color: '#1D4ED8', border: '1px solid #BFDBFE', whiteSpace: 'nowrap',
                          }}>
                            {d.route_stop_group_size} at stop
                          </span>
                        )}
                      </div>
                    </div>

                    {d.delivery_note_client && (
                      <div style={{
                        background: 'var(--color-accent-light)', borderRadius: 8,
                        padding: '7px 10px', fontSize: 11, color: '#78350F', marginBottom: 10,
                      }}>
                        📝 &quot;{d.delivery_note_client}&quot;
                      </div>
                    )}

                    {/* Past unreturned boxes owed by this client */}
                    {(() => {
                      const owedBoxes = pastUnreturned.filter((p) => p.client_id === d.client_id);
                      if (owedBoxes.length === 0) return null;
                      return (
                        <div style={{
                          marginBottom: 10,
                          padding: '9px 10px',
                          borderRadius: 10,
                          background: '#FEF2F2',
                          border: '1px solid #FCA5A5',
                        }}>
                          <PastUnreturnedList
                            items={owedBoxes}
                            updating={updating}
                            onMarkReturned={markBoxesReturned}
                          />
                        </div>
                      );
                    })()}

                    {/* Box return status picker */}
                    <div style={{ marginBottom: 10 }}>
                      <div style={{ fontSize: 10, fontWeight: 700, color: 'var(--color-text-muted)', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 5 }}>
                        📦 Food Box Return Status
                      </div>
                      <div style={{ display: 'flex', gap: 6 }}>
                        {([
                          { val: 'returned', label: '✓ Returned', bg: '#DCFCE7', color: '#166534', border: '#86EFAC' },
                          { val: 'not_returned', label: '✕ Not Returned', bg: '#FEE2E2', color: '#991B1B', border: '#FCA5A5' },
                          { val: 'pending', label: '⏳ Pending', bg: '#F3F4F6', color: '#374151', border: '#D1D5DB' },
                        ] as const).map((opt) => {
                          const selected = (boxDrafts[d.id] || d.box_return_status || 'pending') === opt.val;
                          return (
                            <button
                              key={opt.val}
                              type="button"
                              onClick={() => setBoxDrafts((prev) => ({ ...prev, [d.id]: opt.val }))}
                              style={{
                                flex: 1,
                                padding: '6px 8px',
                                borderRadius: 8,
                                fontSize: 11,
                                fontWeight: 700,
                                cursor: 'pointer',
                                border: selected ? `1.5px solid ${opt.border}` : '1px solid var(--color-border)',
                                background: selected ? opt.bg : 'white',
                                color: selected ? opt.color : 'var(--color-text-muted)',
                              }}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div style={{ display: 'flex', gap: 8 }}>
                      <button
                        onClick={() => setConfirmDeliveryTarget(d)}
                        disabled={updating === d.id}
                        style={{
                          flex: 2, padding: '11px',
                          background: updating === d.id ? '#8FA48F' : 'var(--color-primary)',
                          color: 'white', border: 'none', borderRadius: 10,
                          fontWeight: 700, fontSize: 13, cursor: 'pointer',
                        }}
                      >
                        {updating === d.id ? '…' : '✓ Delivered'}
                      </button>
                      <button
                        onClick={() => markStatus(d.id, 'not_available', d.box_return_status)}
                        disabled={updating === d.id}
                        style={{
                          flex: 1, padding: '11px',
                          background: 'white', color: 'var(--color-accent-dark)',
                          border: '1.5px solid var(--color-accent)', borderRadius: 10,
                          fontWeight: 700, fontSize: 12, cursor: 'pointer',
                        }}
                      >
                        Not Available
                      </button>
                    </div>
                  </div>
                ))}
              </>
            )}

            {done.length > 0 && (
              <>
                <div style={{
                  fontSize: 11, fontWeight: 700, color: 'var(--color-primary)',
                  textTransform: 'uppercase', letterSpacing: '0.08em',
                  marginTop: 20, marginBottom: 10,
                }}>
                  Completed — {done.length}
                </div>
                {done.map((d) => (
                  <div key={d.id} style={{
                    background: d.status === 'delivered' ? '#F0FDF4' : '#FFF7ED',
                    border: `1px solid ${d.status === 'delivered' ? '#BBF7D0' : '#FED7AA'}`,
                    borderRadius: 14, padding: '11px 14px', marginBottom: 6,
                    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                    flexWrap: 'wrap', gap: 8,
                  }}>
                    <div style={{ minWidth: 0, paddingRight: 8 }}>
                      <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--color-text)' }}>
                        {d.client_name} · <span style={{ fontSize: 11, fontWeight: 600 }}>{d.meal_choice === 'alternative' ? `🔄 ${d.selected_meal_label || 'Alternative'}` : '🍱 Default'}</span>
                      </div>
                      <div style={{ fontSize: 11.5, color: 'var(--color-text-muted)', marginTop: 3, display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                        {d.phone_number && (
                          <a href={`tel:${d.phone_number}`} style={{ color: '#1D4ED8', fontWeight: 700, textDecoration: 'none' }}>
                            📞 {d.phone_number}
                          </a>
                        )}
                        <span>📍 {d.location}</span>
                        {d.gmap_link && (
                          <a
                            href={d.gmap_link}
                            target="_blank"
                            rel="noopener noreferrer"
                            style={{
                              background: 'var(--color-primary-light)', color: 'var(--color-primary)',
                              textDecoration: 'none', padding: '2px 7px', borderRadius: 10,
                              fontSize: 10.5, fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 3,
                            }}
                          >
                            🗺️ Map
                          </a>
                        )}
                      </div>
                    </div>
                    <div style={{ textAlign: 'right', display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 6 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <select
                          aria-label={`Box status for ${d.client_name}`}
                          value={d.box_return_status || 'pending'}
                          disabled={updating === d.id}
                          onChange={(e) => updateBoxOnly(d.id, e.target.value as BoxReturnStatus)}
                          style={{
                            padding: '3px 7px',
                            borderRadius: 7,
                            fontSize: 10.5,
                            fontWeight: 700,
                            border: `1px solid ${d.box_return_status === 'returned' ? '#86EFAC' : d.box_return_status === 'not_returned' ? '#FCA5A5' : '#D1D5DB'}`,
                            background: d.box_return_status === 'returned' ? '#DCFCE7' : d.box_return_status === 'not_returned' ? '#FEE2E2' : 'white',
                            color: d.box_return_status === 'returned' ? '#166534' : d.box_return_status === 'not_returned' ? '#991B1B' : '#374151',
                          }}
                        >
                          <option value="pending">📦 Pending</option>
                          <option value="returned">📦 Returned</option>
                          <option value="not_returned">⚠️ Not Returned</option>
                        </select>
                        <span style={{
                          background: d.status === 'delivered' ? '#22C55E' : 'var(--color-accent)',
                          color: 'white',
                          borderRadius: 20, padding: '3px 10px',
                          fontSize: 11, fontWeight: 700,
                        }}>
                          {d.status === 'delivered' ? '✓ Done' : 'Not at Site'}
                        </span>
                        {['delivered', 'not_available'].includes(d.status) && (
                          <button
                            onClick={() => markStatus(d.id, 'assigned')}
                            disabled={updating === d.id}
                            style={{
                              background: 'transparent', color: 'var(--color-text-muted)', border: 'none',
                              fontSize: 12, fontWeight: 600, cursor: 'pointer', padding: '4px', textDecoration: 'underline'
                            }}
                          >
                            {updating === d.id ? '…' : 'Undo'}
                          </button>
                        )}
                      </div>
                      {d.delivered_at && (
                        <div style={{ fontSize: 10, color: 'var(--color-text-light)', marginTop: 2 }}>
                          {new Date(d.delivered_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })}
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </>
            )}

            {filtered.length === 0 && (
              <div style={{ textAlign: 'center', padding: '44px 0', color: 'var(--color-text-light)' }}>
                <div style={{ fontSize: 40, marginBottom: 12 }}>🎉</div>
                <div style={{ fontSize: 14, fontWeight: 600 }}>No deliveries assigned for {mealTab}.</div>
              </div>
            )}

            {standalonePastGroups.length > 0 && (
              <div style={{ marginTop: 22 }}>
                <div style={{
                  fontSize: 11, fontWeight: 800, color: '#991B1B',
                  textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: 10,
                }}>
                  📦 Past Unreturned Boxes to Collect ({standalonePastGroups.reduce((s, g) => s + g.items.length, 0)})
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {standalonePastGroups.map((grp) => (
                    <div key={grp.client_id} style={{
                      background: '#FEF2F2', border: '1.5px solid #FCA5A5',
                      borderRadius: 14, padding: 12,
                    }}>
                      <div style={{ marginBottom: 8 }}>
                        <div style={{ fontSize: 14.5, fontWeight: 800, color: 'var(--color-text)' }}>
                          {grp.client_name}
                        </div>
                        <div style={{ fontSize: 11.5, color: 'var(--color-text-muted)', marginTop: 2 }}>
                          {grp.phone_number ? `📞 ${grp.phone_number}` : ''} {grp.location ? `· 📍 ${grp.location}` : ''}
                        </div>
                      </div>
                      <PastUnreturnedList
                        items={grp.items}
                        updating={updating}
                        onMarkReturned={markBoxesReturned}
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </main>

      {/* Delivery Confirmation Warning Modal */}
      <Modal
        open={confirmDeliveryTarget !== null}
        onClose={() => !updating && setConfirmDeliveryTarget(null)}
        maxWidth={420}
      >
        {confirmDeliveryTarget && (
          <div>
            <h3 style={{ fontSize: 18, fontWeight: 800, color: '#92400E', margin: '0 0 8px' }}>
              ⚠️ Confirm Delivery
            </h3>
            <p style={{ fontSize: 13.5, color: 'var(--color-text)', lineHeight: 1.5, margin: '0 0 12px' }}>
              Mark <strong>{confirmDeliveryTarget.meal_type}</strong>
              {` (×${confirmDeliveryTarget.meal_qty ?? 1} ${(confirmDeliveryTarget.meal_qty ?? 1) === 1 ? 'Box' : 'Boxes'})`} for{' '}
              <strong>{confirmDeliveryTarget.client_name}</strong> as <strong>Delivered</strong>?
            </p>
            <div style={{
              background: '#F8FAFC', border: '1px solid var(--color-border)', borderRadius: 10,
              padding: '8px 12px', fontSize: 12, color: 'var(--color-text-muted)', marginBottom: 16,
            }}>
              📦 Box return status:{' '}
              <strong>
                {(boxDrafts[confirmDeliveryTarget.id] || confirmDeliveryTarget.box_return_status || 'pending') === 'returned'
                  ? '✓ Returned'
                  : (boxDrafts[confirmDeliveryTarget.id] || confirmDeliveryTarget.box_return_status || 'pending') === 'not_returned'
                  ? '✕ Not Returned'
                  : '⏳ Pending'}
              </strong>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <Button
                type="button"
                variant="ghost"
                fullWidth
                disabled={updating === confirmDeliveryTarget.id}
                onClick={() => setConfirmDeliveryTarget(null)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="primary"
                fullWidth
                loading={updating === confirmDeliveryTarget.id}
                onClick={async () => {
                  const target = confirmDeliveryTarget;
                  setConfirmDeliveryTarget(null);
                  await markStatus(target.id, 'delivered', target.box_return_status, target);
                }}
              >
                OK, Mark Delivered
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Post-Delivery Customer WhatsApp Notification Modal */}
      <Modal
        open={postDeliveryNotify !== null}
        onClose={() => setPostDeliveryNotify(null)}
        maxWidth={440}
      >
        {postDeliveryNotify && (() => {
          const waHref = buildWhatsAppUrl(postDeliveryNotify.phone, postDeliveryNotify.message);
          return (
            <div>
              <h3 style={{ fontSize: 18, fontWeight: 800, color: '#166534', margin: '0 0 6px' }}>
                ✅ Delivery Marked! Notify Customer
              </h3>
              <p style={{ fontSize: 12.5, color: 'var(--color-text-muted)', margin: '0 0 12px' }}>
                Send WhatsApp delivery update to <strong>{postDeliveryNotify.name}</strong> ({postDeliveryNotify.phone || 'No phone'}):
              </p>
              <textarea
                rows={3}
                value={postDeliveryNotify.message}
                onChange={(e) => setPostDeliveryNotify({ ...postDeliveryNotify, message: e.target.value })}
                style={{
                  width: '100%', padding: '10px 12px', borderRadius: 10,
                  border: '1.5px solid var(--color-border)', fontSize: 13, lineHeight: 1.45,
                  fontFamily: 'inherit', marginBottom: 14, boxSizing: 'border-box', resize: 'vertical',
                }}
              />
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                <Button type="button" variant="ghost" size="sm" onClick={() => setPostDeliveryNotify(null)}>
                  Skip / Done
                </Button>
                {waHref && (
                  <a
                    href={waHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => setPostDeliveryNotify(null)}
                    style={{
                      display: 'inline-flex', alignItems: 'center', gap: 6,
                      padding: '9px 16px', borderRadius: 10,
                      background: '#16A34A', color: 'white',
                      fontSize: 13, fontWeight: 700, textDecoration: 'none',
                    }}
                  >
                    💬 Open WhatsApp &amp; Send →
                  </a>
                )}
              </div>
            </div>
          );
        })()}
      </Modal>
    </div>
  );
}

function PastUnreturnedList({
  items,
  updating,
  onMarkReturned,
}: {
  items: PastBoxRow[];
  updating: string | null;
  onMarkReturned: (ids: string[]) => void;
}) {
  const [expanded, setExpanded] = useState(items.length <= 2);
  const showAll = items.length <= 2 || expanded;
  const notReturnedCount = items.filter((i) => i.box_return_status === 'not_returned').length;
  const pendingCount = items.length - notReturnedCount;

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
        <div>
          <span style={{ fontSize: 11.5, fontWeight: 800, color: '#991B1B' }}>
            ⚠️ {items.length} Past Unreturned Box{items.length > 1 ? 'es' : ''}
          </span>
          {items.length > 2 && (
            <div style={{ fontSize: 10.5, fontWeight: 600, color: '#7F1D1D', marginTop: 1 }}>
              {[
                notReturnedCount > 0 ? `${notReturnedCount} Not Returned` : '',
                pendingCount > 0 ? `${pendingCount} Pending` : '',
              ].filter(Boolean).join(' · ')}
            </div>
          )}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {items.length > 2 && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              style={{
                padding: '4px 8px',
                borderRadius: 7,
                border: '1px solid #FCA5A5',
                background: 'white',
                color: '#991B1B',
                fontSize: 10.5,
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              {expanded ? 'Hide ▴' : `Show Dates (${items.length}) ▾`}
            </button>
          )}
          {items.length > 1 && (
            <button
              type="button"
              disabled={updating !== null}
              onClick={() => onMarkReturned(items.map((b) => b.id))}
              style={{
                padding: '4px 9px',
                borderRadius: 7,
                border: 'none',
                background: '#16A34A',
                color: 'white',
                fontSize: 11,
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              ✓ Mark All Returned ({items.length})
            </button>
          )}
        </div>
      </div>

      {showAll && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 5, marginTop: 6 }}>
          {items.map((b) => (
            <div key={b.id} style={{
              display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8,
              background: 'white', borderRadius: 8, padding: '5px 8px', border: '1px solid #FECACA',
            }}>
              <span style={{ fontSize: 11.5, fontWeight: 700, color: '#374151' }}>
                {formatShortDate(b.date)} · {b.meal_type}
                <span style={{ color: b.box_return_status === 'not_returned' ? '#B91C1C' : '#B45309', marginLeft: 6 }}>
                  ({b.box_return_status === 'not_returned' ? 'Not Returned' : 'Pending'})
                </span>
              </span>
              <button
                type="button"
                disabled={updating === b.id}
                onClick={() => onMarkReturned([b.id])}
                style={{
                  padding: '4px 8px',
                  borderRadius: 6,
                  border: 'none',
                  background: '#16A34A',
                  color: 'white',
                  fontSize: 10.5,
                  fontWeight: 700,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                {updating === b.id ? '…' : '✓ Returned'}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const navBtnStyle: React.CSSProperties = {
  width: 36, height: 36,
  background: 'var(--color-primary-light)', border: 'none',
  borderRadius: 10, fontSize: 18, cursor: 'pointer',
  display: 'flex', alignItems: 'center', justifyContent: 'center',
  color: 'var(--color-primary)', fontWeight: 700,
  transition: 'background 0.15s',
};
