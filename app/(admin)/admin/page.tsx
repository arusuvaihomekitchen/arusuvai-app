'use client';

import React, { useEffect, useState } from 'react';
import Badge from '@/components/ui/Badge';
import Button from '@/components/ui/Button';
import Modal from '@/components/ui/Modal';
import CustomDropdown from '@/components/ui/CustomDropdown';
import QuantityStepper from '@/components/ui/QuantityStepper';
import CustomConfirmModal from '@/components/ui/CustomConfirmModal';
import type { BoxReturnStatus, DailyDelivery, MealChoice } from '@/types';

type TodayRow = DailyDelivery & {
  skip_req_id?: string;
  skip_status?: string;
  effective_diet?: 'Veg' | 'Non-Veg' | string;
  has_alternative?: boolean;
  alt_title?: string;
  selected_meal_label?: string;
  meal_qty: number;
  plan_qty: number;
  returned_qty?: number | null;
  meal_qty_override: number | null;
};
import { swrFetch, refreshCache, invalidateCache } from '@/lib/clientCache';

function dateStr(d: Date) {
  return d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

function formatDateDisplay(iso: string) {
  const d = new Date(iso);
  const isToday = iso === dateStr(new Date());
  const label = d.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  return isToday ? `Today — ${label}` : label;
}

type BoxAction = 'skip' | 'add' | 'restore';
const boxes = (count: number) => `${count} ${count === 1 ? 'box' : 'boxes'}`;

type MealTab = 'Breakfast' | 'Lunch' | 'Dinner';

export default function AdminTodayPage() {
  const [date, setDate] = useState(dateStr(new Date()));
  const [deliveries, setDeliveries] = useState<TodayRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [bulkMessage, setBulkMessage] = useState('');
  const [mealTab, setMealTab] = useState<MealTab>('Lunch');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [deliveryPersons, setDeliveryPersons] = useState<{ id: string; name: string }[]>([]);
  const [assignPerson, setAssignPerson] = useState('');
  const [showAssignModal, setShowAssignModal] = useState(false);
  const [showSkipSelectedModal, setShowSkipSelectedModal] = useState(false);
  const [skippingAll, setSkippingAll] = useState(false);
  const [skippingSelected, setSkippingSelected] = useState(false);
  const [adjustment, setAdjustment] = useState<{ delivery: TodayRow; action: BoxAction } | null>(null);

  const deliveriesUrl = `/api/admin/today?date=${date}`;
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    setSelected(new Set());
    setLoading(true);
    setLoadError('');
    setDeliveries([]);
    return swrFetch(deliveriesUrl, (json) => {
      setDeliveries(json.data ?? []);
      setLoading(false);
      setLoadError('');
    }, { onError: () => {
      setLoading(false);
      setLoadError('Could not refresh deliveries.');
    } });
  }, [deliveriesUrl]);

  function refreshDeliveries({ skipChanged = false, sync = false } = {}) {
    // Approved skips can change eligibility on other service dates.
    if (skipChanged) invalidateCache('/api/admin/clients');
    invalidateCache(skipChanged ? '/api/admin/today' : deliveriesUrl);
    void refreshCache(deliveriesUrl, sync ? deliveriesUrl : `${deliveriesUrl}&skipSync=1`);
  }

  useEffect(() => {
    const unsub = swrFetch('/api/admin/delivery-persons', (json) => {
      setDeliveryPersons(json.data ?? []);
      if (json.data?.length) setAssignPerson(json.data[0].id);
    });
    return unsub;
  }, []);

  async function skipAll() {
    if (!confirm('Are you sure you want to skip all active deliveries for ' + mealTab + ' on this date? (e.g. for a holiday)')) return;
    setSkippingAll(true);
    setBulkMessage('');
    try {
      const response = await fetch('/api/admin/skip-all', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date, meal_type: mealTab }),
      });
      const json = await response.json();
      if (!response.ok || !json.success) throw new Error();
      setBulkMessage(`${mealTab} · ${date} · ${json.data.skippedCount} deliveries skipped.`);
      refreshDeliveries({ skipChanged: true });
    } catch {
      setBulkMessage('Could not confirm the holiday skip. Refresh the list and try again.');
    } finally {
      setSkippingAll(false);
    }
  }

  async function confirmBulkSkip() {
    if (selected.size === 0) return;
    setSkippingSelected(true);
    try {
      const response = await fetch('/api/admin/skip-selected', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ delivery_ids: Array.from(selected), date, meal_type: mealTab }),
      });
      const json = await response.json();
      if (!response.ok || !json.success) throw new Error();
      const summary = json.data;
      setBulkMessage(`${summary.skipped} skipped · ${summary.alreadySkipped} already skipped · ${summary.unavailable + summary.notFound} unavailable`);
      setSelected(new Set());
      refreshDeliveries({ skipChanged: true });
    } catch {
      setBulkMessage('Could not confirm the selected skips. Refresh and try again.');
    } finally {
      setShowSkipSelectedModal(false);
      setSkippingSelected(false);
    }
  }

  async function approveSkip(skipId: string) {
    const res = await fetch(`/api/admin/skip-requests/${skipId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'approved' }),
    }).catch(() => null);
    if (!res?.ok) alert('Could not approve this skip. Check the latest delivery status.');
    refreshDeliveries({ skipChanged: true });
  }

  async function rejectSkip(skipId: string) {
    const res = await fetch(`/api/admin/skip-requests/${skipId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'rejected' }),
    }).catch(() => null);
    if (!res?.ok) alert('Could not reject this skip. Please retry.');
    refreshDeliveries();
  }

  async function bulkAssign() {
    if (!assignPerson || selected.size === 0) return;
    await fetch('/api/admin/assign', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ delivery_ids: Array.from(selected), delivery_person_id: assignPerson }),
    });
    setShowAssignModal(false);
    setSelected(new Set());
    invalidateCache('/api/admin/delivery-persons');
    refreshDeliveries();
  }

  const [listFilter, setListFilter] = useState<'all' | 'unassigned' | 'assigned' | 'delivered' | 'skipped' | 'pending_skips' | 'unreturned_boxes'>('all');
  const [filterPerson, setFilterPerson] = useState<string>('all');
  const [dietFilter, setDietFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');

  async function overrideMealChoice(deliveryId: string, mealChoice: MealChoice) {
    await fetch(`/api/admin/deliveries/${deliveryId}/meal-choice`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ meal_choice: mealChoice }),
    });
    refreshDeliveries();
  }

  async function updateBoxReturnStatus(deliveryId: string, boxReturnStatus: BoxReturnStatus) {
    await fetch(`/api/admin/deliveries/${deliveryId}/box-return`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ box_return_status: boxReturnStatus }),
    });
    refreshDeliveries();
  }

  const baseFiltered = deliveries.filter((d) => d.meal_type === mealTab);

  const getRowDiet = (d: TodayRow) => d.effective_diet || d.diet_override || (d.diet_preference === 'Non-Veg' ? 'Non-Veg' : 'Veg');

  const dietFiltered = dietFilter === 'all'
    ? baseFiltered
    : baseFiltered.filter(d => getRowDiet(d) === dietFilter);

  const personFiltered = filterPerson === 'all'
    ? dietFiltered 
    : dietFiltered.filter(d => d.delivery_person_id === filterPerson);

  const q = searchQuery.trim().toLowerCase();
  const filtered = !q
    ? personFiltered
    : personFiltered.filter((d) =>
        (d.client_name || '').toLowerCase().includes(q) ||
        (d.phone_number || '').toLowerCase().includes(q) ||
        (d.location || '').toLowerCase().includes(q) ||
        (d.pincode || '').toLowerCase().includes(q) ||
        (d.delivery_person_name || '').toLowerCase().includes(q)
      );

  const toDeliver = filtered.filter((d) => ['pending', 'assigned'].includes(d.status));
  const completedRows = filtered.filter((d) => ['delivered', 'not_available', 'skipped'].includes(d.status));
  const unreturnedBoxes = filtered.filter(d => d.status === 'delivered' && d.box_return_status === 'not_returned')
    .reduce((sum, d) => sum + d.meal_qty - (d.returned_qty ?? 0), 0);
  
  let displayCompletedRows = completedRows;
  if (listFilter === 'delivered') displayCompletedRows = completedRows.filter(d => d.status === 'delivered');
  if (listFilter === 'skipped') displayCompletedRows = completedRows.filter(d => d.status === 'skipped');
  if (listFilter === 'unreturned_boxes') displayCompletedRows = completedRows.filter(d => d.box_return_status === 'not_returned');

  const pendingSkips = filtered.filter((d) => d.skip_req_id && d.skip_status === 'pending').length;

  const pendingDeliveries = filtered.filter((d) => d.status === 'pending');
  const assignedDeliveries = filtered.filter((d) => d.status === 'assigned');

  const groupDeliveries = (arr: TodayRow[]) => arr.reduce((acc, d) => {
    const loc = d.pincode || d.location || 'Unknown Pincode/Location';
    if (!acc[loc]) acc[loc] = [];
    acc[loc].push(d);
    return acc;
  }, {} as Record<string, TodayRow[]>);

  const groupedPending = groupDeliveries(pendingDeliveries);
  const groupedAssigned = groupDeliveries(assignedDeliveries);

  const toggleLocationSelect = (loc: string, isAssigned: boolean) => {
    const group = isAssigned ? groupedAssigned : groupedPending;
    const ids = group[loc].map(d => d.id);
    setSelected(prev => {
      const next = new Set(prev);
      const allSelected = ids.every(id => next.has(id));
      if (allSelected) {
        ids.forEach(id => next.delete(id));
      } else {
        ids.forEach(id => next.add(id));
      }
      return next;
    });
  };

  function navDate(dir: number) {
    const d = new Date(date + 'T00:00:00');
    d.setDate(d.getDate() + dir);
    setDate(dateStr(d));
  }

  const toggleSelect = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div style={{ animation: 'fadeIn 0.3s ease' }}>

      {/* Date picker inline */}
      <div className="today-date" style={{
        background: 'white', border: '1px solid var(--color-border)',
        borderRadius: 16, padding: '14px 20px',
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        marginBottom: 16,
      }}>
        <button onClick={() => navDate(-1)} style={navBtnStyle}>‹</button>
        <div style={{ textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
          <div style={{ fontSize: 10, color: 'var(--color-text-light)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: 4 }}>
            Delivery Date
          </div>
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            style={{
              fontFamily: 'Outfit, sans-serif',
              fontSize: '15px',
              fontWeight: 700,
              color: 'var(--color-primary)',
              border: '1.5px solid var(--color-border)',
              borderRadius: '8px',
              padding: '4px 12px',
              cursor: 'pointer',
              outline: 'none',
              background: 'var(--color-bg)',
              textAlign: 'center',
            }}
          />
          <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--color-text-muted)', marginTop: 4 }}>
            {formatDateDisplay(date)}
          </div>
        </div>
        <button onClick={() => navDate(1)} style={navBtnStyle}>›</button>
      </div>

      <button className="filter-toggle" type="button" aria-expanded={showFilters} aria-controls="today-filters" onClick={() => setShowFilters(v => !v)}>
        Filters &amp; actions {[listFilter, filterPerson, dietFilter].filter(v => v !== 'all').length > 0 && '· Active'} {showFilters ? '▴' : '▾'}
      </button>
      {bulkMessage && <p role="status" className="bulk-message">{bulkMessage}</p>}
      <div id="today-filters" className={showFilters ? 'expanded' : ''} style={{ display: 'flex', gap: 12, marginBottom: 16, alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <div style={{ width: 220, flexShrink: 0, zIndex: 10 }}>
          <CustomDropdown 
            label="Filter List"
            value={listFilter}
            onChange={(v) => setListFilter(v as any)}
            options={[
              { id: 'all', name: `Total (${filtered.length})` },
              { id: 'unassigned', name: `Unassigned (${pendingDeliveries.length})` },
              { id: 'assigned', name: `Assigned (${assignedDeliveries.length})` },
              { id: 'delivered', name: `Delivered (${completedRows.filter((d) => d.status === 'delivered').length})` },
              { id: 'skipped', name: `Skipped (${completedRows.filter((d) => d.status === 'skipped').length})` },
              ...(pendingSkips > 0 ? [{ id: 'pending_skips', name: `Pending Skips (${pendingSkips})` }] : []),
              ...(unreturnedBoxes > 0 ? [{ id: 'unreturned_boxes', name: `Unreturned Boxes (${unreturnedBoxes})` }] : [])
            ]}
          />
        </div>

        <div style={{ width: 220, flexShrink: 0, zIndex: 9 }}>
          <CustomDropdown 
            label="Delivery Person"
            value={filterPerson}
            onChange={setFilterPerson}
            options={[
              { id: 'all', name: `Total (${dietFiltered.length}) - Assigned (${dietFiltered.filter(d => ['assigned', 'delivered'].includes(d.status)).length})` },
              ...deliveryPersons.map(dp => {
                const count = dietFiltered.filter(d => d.delivery_person_id === dp.id && ['assigned', 'delivered'].includes(d.status)).length;
                return { id: dp.id, name: `${dp.name} (${count})` };
              })
            ]}
          />
        </div>

        <div style={{ width: 160, flexShrink: 0, zIndex: 8 }}>
          <CustomDropdown 
            label="Diet"
            value={dietFilter}
            onChange={setDietFilter}
            options={[
              { id: 'all', name: 'All' },
              { id: 'Veg', name: 'Veg 🟢' },
              { id: 'Non-Veg', name: 'Non-Veg 🔴' }
            ]}
          />
        </div>
        
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 19 }}>
          <a
            href={`/api/admin/today/export?date=${date}`}
            download
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '7px 14px',
              borderRadius: 10,
              fontSize: 12,
              fontWeight: 700,
              textDecoration: 'none',
              background: '#EFF6FF',
              color: '#1D4ED8',
              border: '1.5px solid #BFDBFE',
            }}
          >
            📊 Export Excel
          </a>
          <Button size="sm" variant="ghost" onClick={skipAll} loading={skippingAll} style={{ color: '#DC2626', borderColor: '#FECACA', background: '#FEF2F2' }}>
            🚫 Skip All (Holiday)
          </Button>
        </div>
      </div>

      {/* Meal tabs */}
      <div style={{
        display: 'flex', gap: 6,
        background: 'white', border: '1px solid var(--color-border)',
        borderRadius: 14, padding: 5, marginBottom: 12,
      }}>
        {(['Breakfast', 'Lunch', 'Dinner'] as MealTab[]).map((tab) => {
          const count = deliveries.filter((d) => d.meal_type === tab).length;
          return (
            <button key={tab} onClick={() => { setMealTab(tab); setSelected(new Set()); }}
              style={{
                flex: 1, padding: '10px 8px',
                background: mealTab === tab ? 'var(--color-primary)' : 'transparent',
                color: mealTab === tab ? 'white' : 'var(--color-text-muted)',
                border: 'none', borderRadius: 10,
                fontSize: 13, fontWeight: mealTab === tab ? 700 : 600, cursor: 'pointer',
              }}
            >
              {tab === 'Breakfast' ? '☕' : tab === 'Lunch' ? '🍱' : '🌙'} {tab} ({count})
            </button>
          );
        })}
      </div>

      {/* Search bar */}
      <div style={{
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        background: 'white',
        border: '1.5px solid var(--color-border)',
        borderRadius: 12,
        padding: '8px 12px',
        marginBottom: 14,
      }}>
        <span style={{ fontSize: 14, color: 'var(--color-text-light)' }}>🔍</span>
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          aria-label="Search Today's List by name, phone, area, pincode or rider" placeholder="Search Today's List"
          style={{
            flex: 1,
            border: 'none',
            outline: 'none',
            fontSize: 13.5,
            background: 'transparent',
            color: 'var(--color-text)',
          }}
        />
        {searchQuery.trim() && (
          <>
            <span style={{
              fontSize: 11,
              fontWeight: 700,
              color: 'var(--color-primary)',
              background: 'var(--color-primary-light)',
              padding: '3px 8px',
              borderRadius: 999,
              whiteSpace: 'nowrap',
            }}>
              {filtered.length} found
            </span>
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              style={{
                padding: '4px 9px',
                borderRadius: 8,
                border: '1px solid var(--color-border)',
                background: '#F9FAFB',
                color: 'var(--color-text-muted)',
                fontSize: 11.5,
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              ✕ Clear
            </button>
          </>
        )}
      </div>

      {unreturnedBoxes > 0 && (
        <div style={{
          background: '#FEF2F2',
          border: '1px solid #FECACA',
          borderRadius: 12,
          padding: '10px 14px',
          marginBottom: 12,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          flexWrap: 'wrap',
        }}>
          <span style={{ fontSize: 12.5, fontWeight: 700, color: '#991B1B' }}>
            📦 {unreturnedBoxes} unreturned food {unreturnedBoxes === 1 ? 'box' : 'boxes'} in {mealTab}
          </span>
          <button
            type="button"
            onClick={() => setListFilter(listFilter === 'unreturned_boxes' ? 'all' : 'unreturned_boxes')}
            style={{
              padding: '4px 10px',
              borderRadius: 8,
              border: '1px solid #FCA5A5',
              background: 'white',
              color: '#991B1B',
              fontSize: 11.5,
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            {listFilter === 'unreturned_boxes' ? 'Show All' : 'Filter Unreturned'}
          </button>
        </div>
      )}

      {/* Bulk assign bar */}
      {selected.size > 0 && (
        <div className="mobile-floating-bar" style={{
          background: 'var(--color-primary-light)', border: '1px solid #A8D4A8',
          borderRadius: 12, padding: '12px 16px', marginBottom: 12,
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          animation: 'slideUp 0.2s ease',
        }}>
          <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--color-primary)' }}>
            {selected.size} selected
          </span>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            <Button size="sm" variant="ghost" onClick={() => setShowSkipSelectedModal(true)} loading={skippingSelected} style={{ color: '#B91C1C', borderColor: '#FECACA', background: '#FEF2F2' }}>🚫 Skip Selected</Button>
            <Button size="sm" onClick={() => setShowAssignModal(true)}>Assign →</Button>
          </div>
        </div>
      )}

      {loadError && (
        <div role="alert">
          {loadError} <button type="button" onClick={() => refreshDeliveries({ sync: true })}>Retry</button>
        </div>
      )}
      {loading ? (
        <div style={{ textAlign: 'center', padding: 40, color: 'var(--color-text-light)' }}>Loading deliveries…</div>
      ) : (
        <>
          {/* To Be Delivered Sections */}
          {(listFilter === 'all' || listFilter === 'unassigned' || listFilter === 'assigned' || listFilter === 'pending_skips') && (
            <>
              {[
                { title: `⏳ Unassigned — ${pendingDeliveries.length}`, data: groupedPending, count: pendingDeliveries.length, isAssigned: false, filterId: 'unassigned' },
                { title: `🚚 Assigned — ${assignedDeliveries.length}`, data: groupedAssigned, count: assignedDeliveries.length, isAssigned: true, filterId: 'assigned' }
              ].map(section => {
                if (section.count === 0) return null;
                if (listFilter !== 'all' && listFilter !== 'pending_skips' && listFilter !== section.filterId) return null;
                
                return (
                  <div key={section.title} style={{ marginBottom: 24 }}>
                    <h3 style={sectionHeader}>{section.title}</h3>
                    {Object.entries(section.data).map(([loc, rows]) => {
                      const displayRows = listFilter === 'pending_skips' 
                        ? rows.filter(d => d.skip_req_id && d.skip_status === 'pending')
                        : rows;
                      
                      if (displayRows.length === 0) return null;
                      
                      const allSelected = displayRows.length > 0 && displayRows.every(d => selected.has(d.id));

                      return (
                        <div key={loc} style={{ marginBottom: 16 }}>
                          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: 8, padding: '0 4px' }}>
                            <h4 style={{ margin: 0, fontSize: 14, fontWeight: 800, color: 'var(--color-text)', flex: 1, marginRight: 12, lineHeight: 1.4 }}>
                              📍 {loc}
                            </h4>
                            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 700, color: 'var(--color-primary)', cursor: 'pointer', whiteSpace: 'nowrap', flexShrink: 0 }}>
                              <input 
                                type="checkbox" 
                                checked={allSelected} 
                                onChange={() => toggleLocationSelect(loc, section.isAssigned)}
                                style={{ accentColor: 'var(--color-primary)', marginTop: 2 }}
                              />
                              Select All
                            </label>
                          </div>
                          {displayRows.map((d) => (
                            <DeliveryRow
                              key={d.id}
                              delivery={d}
                              selected={selected.has(d.id)}
                              onToggle={() => toggleSelect(d.id)}
                              onApproveSkip={() => d.skip_req_id && approveSkip(d.skip_req_id)}
                              onRejectSkip={() => d.skip_req_id && rejectSkip(d.skip_req_id)}
                              onAdjust={action => setAdjustment({ delivery: d, action })}
                              onOverrideMeal={(choice) => overrideMealChoice(d.id, choice)}
                              onRefresh={() => {
                                refreshDeliveries();
                              }}
                            />
                          ))}
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </>
          )}

          {/* Completed */}
          {['all', 'delivered', 'skipped', 'unreturned_boxes'].includes(listFilter) && displayCompletedRows.length > 0 && (
            <div>
              <h3 style={{ ...sectionHeader, color: 'var(--color-primary)' }}>
                {listFilter === 'skipped' ? '⏭️ Skipped' : listFilter === 'unreturned_boxes' ? '📦 Unreturned Boxes' : '✅ Completed'} — {displayCompletedRows.length}
              </h3>
              {displayCompletedRows.map((d) => (
                <CompletedRow
                  key={d.id}
                  delivery={d}
                  onRestore={() => setAdjustment({ delivery: d, action: 'restore' })}
                  onUpdateBoxReturn={(status) => updateBoxReturnStatus(d.id, status)}
                />
              ))}
            </div>
          )}

          {deliveries.length > 0 && filtered.length === 0 && (
            <div style={{ textAlign: 'center', padding: '60px 0', color: 'var(--color-text-light)' }}>
              <div style={{ fontSize: 40, marginBottom: 12 }}>🔍</div>
              <div style={{ fontSize: 14, fontWeight: 600 }}>No deliveries match the selected filters.</div>
              <div style={{ fontSize: 12, marginTop: 6 }}>Try changing the search text, Diet, or Delivery Person filter.</div>
            </div>
          )}

          {deliveries.length === 0 && (
            <div style={{ textAlign: 'center', padding: '60px 0', color: 'var(--color-text-light)' }}>
              <div style={{ fontSize: 40, marginBottom: 12 }}>📭</div>
              <div style={{ fontSize: 14, fontWeight: 600 }}>No deliveries for this date.</div>
              <div style={{ fontSize: 12, marginTop: 6 }}>Click &quot;Generate List&quot; to create today&apos;s deliveries.</div>
            </div>
          )}
        </>
      )}

      {/* Assign Modal */}
      <Modal open={showAssignModal} onClose={() => setShowAssignModal(false)}>
        <h3 style={{ fontSize: 17, fontWeight: 800, color: 'var(--color-text)', marginBottom: 16 }}>
          Assign {selected.size} Deliveries
        </h3>
        <div style={{ marginBottom: 16 }}>
          <CustomDropdown
            label="Delivery Person"
            options={deliveryPersons}
            value={assignPerson}
            onChange={setAssignPerson}
          />
        </div>
        
        <div style={{ marginBottom: 20 }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--color-text-light)', marginBottom: 8, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
            Selected Deliveries ({selected.size})
          </div>
          <div style={{ maxHeight: 200, overflowY: 'auto', background: 'var(--color-bg)', border: '1px solid var(--color-border)', borderRadius: 8, padding: 8 }}>
            {deliveries.filter(d => selected.has(d.id)).map(d => (
              <div key={d.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '6px 8px', borderBottom: '1px solid var(--color-border)' }}>
                <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text)' }}>{d.client_name}</span>
                <button
                  onClick={async (e) => {
                    e.stopPropagation();
                    const currentDiet = d.diet_override || d.diet_preference || 'Veg';
                    const newDiet = currentDiet === 'Veg' ? 'Non-Veg' : 'Veg';
                    await fetch(`/api/admin/deliveries/${d.id}/diet`, {
                      method: 'PATCH',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ diet_override: newDiet })
                    });
                    refreshDeliveries();
                  }}
                  style={{
                    fontSize: 10, fontWeight: 800, padding: '4px 8px', borderRadius: 6, cursor: 'pointer',
                    border: '1px solid var(--color-border)',
                    background: (d.diet_override || d.diet_preference) === 'Non-Veg' ? '#FEF2F2' : '#F0FDF4',
                    color: (d.diet_override || d.diet_preference) === 'Non-Veg' ? '#991B1B' : '#166534',
                    display: 'flex', alignItems: 'center', gap: 4
                  }}
                  title="Click to toggle diet for this delivery"
                >
                  {(d.diet_override || d.diet_preference) === 'Non-Veg' ? '🔴 Non-Veg' : '🟢 Veg'}
                  <span style={{ fontSize: 9, opacity: 0.6 }}>⇄ Switch</span>
                </button>
              </div>
            ))}
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8 }}>
          <Button variant="ghost" fullWidth onClick={() => setShowAssignModal(false)}>Cancel</Button>
          <Button variant="primary" fullWidth onClick={bulkAssign}>Assign →</Button>
        </div>
      </Modal>

      <Modal open={showSkipSelectedModal} onClose={() => !skippingSelected && setShowSkipSelectedModal(false)} maxWidth={460}>
        <h3 style={{ fontSize: 18, fontWeight: 800, marginBottom: 6, fontFamily: 'Georgia, serif', color: '#B91C1C' }}>
          🚫 Confirm Bulk Skip ({selected.size} Selected)
        </h3>
        <p style={{ fontSize: 12.5, color: 'var(--color-text-muted)', margin: '0 0 12px' }}>
          Selected <strong>{mealTab}</strong> deliveries for {formatDateDisplay(date)}:
        </p>
        <div style={{
          maxHeight: 240, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6,
          marginBottom: 16, padding: 10, background: '#FEF2F2', borderRadius: 10, border: '1px solid #FECACA',
        }}>
          {deliveries.filter(d => selected.has(d.id)).map((d, idx) => (
            <div key={d.id} style={{
              display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8,
              background: 'white', padding: '7px 10px', borderRadius: 8, border: '1px solid #FEE2E2', fontSize: 12.5,
            }}>
              <div>
                <div style={{ fontWeight: 700, color: 'var(--color-text)' }}>
                  {idx + 1}. {d.client_name}
                </div>
                <div style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>
                  {d.location || 'No area'} · {d.phone_number}
                </div>
              </div>
              <Badge variant={d.status === 'assigned' ? 'assigned' : 'pending'}>
                {d.status === 'assigned' ? 'Assigned' : 'Pending'}
              </Badge>
            </div>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <Button variant="ghost" fullWidth disabled={skippingSelected} onClick={() => setShowSkipSelectedModal(false)}>
            Cancel
          </Button>
          <Button
            variant="primary"
            fullWidth
            loading={skippingSelected}
            onClick={confirmBulkSkip}
            style={{ background: '#DC2626', borderColor: '#DC2626' }}
          >
            Skip {selected.size} Selected
          </Button>
        </div>
      </Modal>

      {adjustment && (
        <BoxAdjustmentModal
          {...adjustment}
          onClose={() => setAdjustment(null)}
          onRefresh={(sync) => refreshDeliveries({ skipChanged: sync, sync })}
          onSaved={(fullSkip) => {
            const { delivery } = adjustment;
            setAdjustment(null);
            setSelected(previous => {
              const next = new Set(previous);
              next.delete(delivery.id);
              return next;
            });
            refreshDeliveries({ skipChanged: fullSkip, sync: delivery.status === 'skipped' });
          }}
        />
      )}
    </div>
  );
}

function BoxAdjustmentModal({ delivery, action, onClose, onSaved, onRefresh }: {
  delivery: TodayRow;
  action: BoxAction;
  onClose: () => void;
  onSaved: (fullSkip: boolean) => void;
  onRefresh: (sync: boolean) => void;
}) {
  const [count, setCount] = useState(1);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const current = delivery.meal_qty;
  const restoring = action === 'restore';
  const skipping = action === 'skip';
  const next = restoring ? delivery.plan_qty : skipping ? current - count : current + count;
  const title = restoring ? 'Restore regular quantity' : skipping ? 'Skip for user' : 'Add extra boxes';
  const confirm = restoring ? 'Restore' : `${skipping ? 'Skip' : 'Add'} ${boxes(count)}`;

  async function save() {
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      const res = await fetch(restoring ? '/api/admin/restore-delivery' : '/api/admin/skip-admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          delivery_id: delivery.id, client_id: delivery.client_id, date: delivery.date,
          meal_type: delivery.meal_type, expected_qty: current, expected_plan_qty: delivery.plan_qty,
          skip_qty: skipping ? count : undefined,
          add_qty: action === 'add' ? count : undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setError(json.error || 'Could not update this delivery.');
        if (res.status === 409) onRefresh(true);
        return;
      }
      onSaved(current === 0 || next === 0);
    } catch {
      setError('Could not confirm the change. Check the list before retrying.');
      onRefresh(true);
    } finally {
      setSaving(false);
    }
  }

  return (
    <CustomConfirmModal
      open onClose={onClose} onConfirm={save} loading={saving}
      title={title} confirmText={confirm} variant={skipping ? 'danger' : 'primary'}
      message={`${delivery.client_name} · ${delivery.meal_type} · ${formatDateDisplay(delivery.date)}`}
    >
      <div style={{ borderRadius: 12, background: '#F7F8F6', padding: 14, fontSize: 14 }}>
        <div>Currently scheduled · <strong>{boxes(current)}</strong></div>
        {!restoring && (!skipping || current > 1) && (
          <fieldset disabled={saving} style={{ border: 0, margin: '12px 0 0', padding: 0 }}>
            <legend style={{ fontSize: 12, margin: '0 auto 6px' }}>{skipping ? 'Boxes to skip' : 'Extra boxes'}</legend>
            <QuantityStepper value={count} onChange={setCount} max={skipping ? current : 10}
              ariaLabel={skipping ? 'boxes to skip' : 'extra boxes'} />
          </fieldset>
        )}
        <div aria-live="polite" style={{ fontWeight: 800, marginTop: 10, color: next ? '#166534' : '#B91C1C' }}>
          {next ? `Deliver ${boxes(next)} on this date` : `Skip the entire ${delivery.meal_type.toLowerCase()} delivery`}
        </div>
      </div>
      <p style={{ fontSize: 12, color: 'var(--color-text-muted)', marginBottom: 0 }}>
        {next === 0 ? 'A full skip adds one service day.' : current === 0
          ? 'This reverses the full skip and its service day extension.'
          : 'This date only. No automatic charge, credit or extension.'}
      </p>
      {error && <div role="alert" style={{ marginTop: 12, fontSize: 13, color: '#B91C1C' }}>{error}</div>}
    </CustomConfirmModal>
  );
}

function DeliveryRow({
  delivery: d, selected, onToggle,
  onApproveSkip, onRejectSkip, onAdjust, onOverrideMeal, onRefresh,
}: {
  delivery: TodayRow;
  selected: boolean;
  onToggle: () => void;
  onApproveSkip: () => void;
  onRejectSkip: () => void;
  onAdjust: (action: BoxAction) => void;
  onOverrideMeal: (choice: MealChoice) => void;
  onRefresh: () => void;
}) {
  const [isRevoking, setIsRevoking] = React.useState(false);
  const hasPendingSkip = !!d.skip_req_id && d.skip_status === 'pending';
  const rowDiet = d.effective_diet || d.diet_override || (d.diet_preference === 'Non-Veg' ? 'Non-Veg' : 'Veg');

  return (
    <div style={{
      background: 'white',
      border: `1.5px solid ${hasPendingSkip ? '#FEF3DC' : 'var(--color-border)'}`,
      borderRadius: 14, padding: '13px 16px', marginBottom: 8,
    }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
        <label className="delivery-check">
        <input
          type="checkbox"
          aria-label={`Select ${d.client_name}`}
          checked={selected}
          onChange={onToggle}
          style={{ marginTop: 4, accentColor: 'var(--color-primary)', cursor: 'pointer' }}
        />
        </label>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="mobile-stack" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6, marginBottom: 4 }}>
            <div className="mobile-stack" style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 14, fontWeight: 800, color: 'var(--color-text)', display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                {d.client_name}
                {(d.meal_qty > 1 || d.meal_qty_override != null) && (
                  <span style={{
                    fontSize: 10, fontWeight: 800, padding: '2px 7px', borderRadius: 4,
                    background: '#FEF3C7', color: '#92400E', border: '1px solid #FDE68A',
                  }}>
                    ×{boxes(d.meal_qty)}
                    {d.meal_qty !== d.plan_qty && ` · ${Math.abs(d.plan_qty - d.meal_qty)} ${d.meal_qty < d.plan_qty ? 'skipped' : 'extra'}`}
                  </span>
                )}
                <span style={{
                  fontSize: 10, fontWeight: 800, padding: '2px 6px', borderRadius: 4,
                  border: '1px solid var(--color-border)',
                  background: rowDiet === 'Non-Veg' ? '#FEF2F2' : '#F0FDF4',
                  color: rowDiet === 'Non-Veg' ? '#991B1B' : '#166534'
                }}>
                  {rowDiet === 'Non-Veg' ? '🔴 Non-Veg' : '🟢 Veg'}
                </span>
                <span style={{
                  fontSize: 10, fontWeight: 700, padding: '2px 7px', borderRadius: 4,
                  border: `1px solid ${d.meal_choice === 'alternative' ? '#FDE68A' : '#E5E7EB'}`,
                  background: d.meal_choice === 'alternative' ? '#FFFBEB' : '#F9FAFB',
                  color: d.meal_choice === 'alternative' ? '#92400E' : '#4B5563',
                }}>
                  {d.meal_choice === 'alternative' ? `🔄 ${d.alt_title || 'Alternative'}` : '🍱 Default Meal'}
                  {d.meal_choice_overridden_by_admin ? ' (Override)' : ''}
                </span>
              </span>
              <span style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>📞 {d.phone_number}</span>
              {d.gmap_link && (
                <a href={d.gmap_link} target="_blank" rel="noopener noreferrer" style={{ fontSize: 12, color: 'var(--color-primary)', textDecoration: 'none', display: 'flex', alignItems: 'center', gap: 4, background: 'var(--color-primary-light)', padding: '2px 8px', borderRadius: 12, fontWeight: 600 }}>
                  🗺️ Map
                </a>
              )}
            </div>
            <div className="mobile-stack-full" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              {hasPendingSkip && <Badge variant="pending">⚠ Skip Requested</Badge>}
              {d.status === 'assigned' && d.delivery_person_name && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  <Badge variant="assigned">Assigned — {d.delivery_person_name}</Badge>
                  <button
                    disabled={isRevoking}
                    onClick={async (e) => {
                      e.stopPropagation();
                      if (!confirm(`Are you sure you want to revoke assignment from ${d.delivery_person_name}?`)) return;
                      setIsRevoking(true);
                      await fetch(`/api/admin/deliveries/${d.id}/unassign`, { method: 'POST' });
                      onRefresh();
                      setIsRevoking(false);
                    }}
                    style={{
                      fontSize: 10, fontWeight: 700, padding: '2px 6px', borderRadius: 4, cursor: 'pointer',
                      border: '1px solid #FCA5A5', background: '#FEF2F2', color: '#B91C1C'
                    }}
                  >
                    {isRevoking ? 'Revoking...' : 'Revoke'}
                  </button>
                </div>
              )}
            </div>
          </div>

          {d.delivery_note_client && (
            <div style={{ fontSize: 11, color: 'var(--color-accent-dark)', fontStyle: 'italic', marginBottom: 6 }}>
              📝 &quot;{d.delivery_note_client}&quot;
            </div>
          )}
          <div className="mobile-btn-stack" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {hasPendingSkip && (
              <>
                <button onClick={onApproveSkip} style={approveStyle}>✓ Approve Skip</button>
                <button onClick={onRejectSkip}  style={rejectStyle}>✗ Reject</button>
              </>
            )}
            {!hasPendingSkip && (
              <>
                <button onClick={() => onAdjust('skip')} style={ghostSmStyle}>Skip for user</button>
                <button onClick={() => onAdjust('add')} style={ghostSmStyle}>+ Add boxes</button>
                {d.meal_qty_override != null && (
                  <button onClick={() => onAdjust('restore')} style={restoreBtnStyle}>Restore {boxes(d.plan_qty)}</button>
                )}
              </>
            )}
            {d.has_alternative && (
              <button
                type="button"
                onClick={() => onOverrideMeal(d.meal_choice === 'alternative' ? 'default' : 'alternative')}
                style={{
                  padding: '5px 10px',
                  background: '#FFFBEB',
                  color: '#92400E',
                  border: '1px solid #FDE68A',
                  borderRadius: 8,
                  fontWeight: 700,
                  fontSize: 11,
                  cursor: 'pointer',
                }}
              >
                {d.meal_choice === 'alternative' ? '↺ Switch to Default (Override)' : `⇄ Switch to ${d.alt_title || 'Alternative'} (Override)`}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function CompletedRow({
  delivery: d,
  onRestore,
  onUpdateBoxReturn,
}: {
  delivery: TodayRow;
  onRestore?: () => void;
  onUpdateBoxReturn?: (status: BoxReturnStatus) => void;
}) {
  const isNA = d.status === 'not_available';
  const isSkipped = d.status === 'skipped';
  const rowDiet = d.effective_diet || d.diet_override || (d.diet_preference === 'Non-Veg' ? 'Non-Veg' : 'Veg');
  const boxStatus = d.box_return_status || 'pending';

  return (
    <div style={{
      background: isNA ? '#FFF7ED' : isSkipped ? '#F9FAFB' : '#F0FDF4',
      border: `1px solid ${boxStatus === 'not_returned' ? '#FCA5A5' : isNA ? '#FED7AA' : isSkipped ? '#E5E7EB' : '#BBF7D0'}`,
      borderRadius: 14, padding: '11px 14px', marginBottom: 6,
      display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10,
      opacity: 0.95,
    }}>
      <div>
        <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--color-text)', display: 'inline-flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
          {d.client_name}
          {!isSkipped && <span>×{boxes(d.meal_qty)}</span>}
          <span style={{ fontSize: 9 }}>{rowDiet === 'Non-Veg' ? '🔴' : '🟢'}</span>
          {!isSkipped && (
            <span style={{
              fontSize: 10, fontWeight: 700, padding: '1px 6px', borderRadius: 5,
              background: d.meal_choice === 'alternative' ? '#FFFBEB' : '#F3F4F6',
              color: d.meal_choice === 'alternative' ? '#92400E' : '#4B5563',
              border: '1px solid #E5E7EB',
            }}>
              {d.meal_choice === 'alternative' ? `🔄 ${d.alt_title || 'Alternative'}` : '🍱 Default'}
            </span>
          )}
        </span>
        <span style={{ fontSize: 11, color: 'var(--color-text-muted)', marginLeft: 8 }}>📍 {d.location || ''} {d.pincode ? `(${d.pincode})` : ''}</span>
        {d.gmap_link && (
          <a href={d.gmap_link} target="_blank" rel="noopener noreferrer" style={{ fontSize: 10, color: 'var(--color-primary)', marginLeft: 6, textDecoration: 'underline' }}>
            Map
          </a>
        )}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        {d.status === 'delivered' && d.meal_qty > 1 && <span>{d.returned_qty ?? (boxStatus === 'returned' ? d.meal_qty : 0)} of {d.meal_qty} returned</span>}
        {d.status === 'delivered' && onUpdateBoxReturn && (
          <select
            aria-label={`Box return status for ${d.client_name}`}
            value={boxStatus}
            onChange={(e) => onUpdateBoxReturn(e.target.value as BoxReturnStatus)}
            style={{
              padding: '4px 8px',
              borderRadius: 8,
              fontSize: 11,
              fontWeight: 700,
              cursor: 'pointer',
              border: `1.5px solid ${boxStatus === 'returned' ? '#86EFAC' : boxStatus === 'not_returned' ? '#FCA5A5' : '#D1D5DB'}`,
              background: boxStatus === 'returned' ? '#DCFCE7' : boxStatus === 'not_returned' ? '#FEE2E2' : 'white',
              color: boxStatus === 'returned' ? '#166534' : boxStatus === 'not_returned' ? '#991B1B' : '#374151',
            }}
          >
            <option value="pending">📦 Box: Pending</option>
            <option value="returned">📦 Box: Returned</option>
            <option value="not_returned">⚠️ Box: Not Returned</option>
          </select>
        )}
        <div style={{ textAlign: 'right' }}>
          <Badge variant={d.status === 'delivered' ? 'delivered' : d.status === 'not_available' ? 'not_available' : 'skipped'}>
            {d.status === 'delivered' ? '✓ Delivered' : d.status === 'not_available' ? 'Not Available' : 'Skipped'}
          </Badge>
          {d.delivered_at && (
            <div style={{ fontSize: 10, color: 'var(--color-text-light)', marginTop: 2 }}>
              {new Date(d.delivered_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })}
              {d.delivery_person_name ? ` — ${d.delivery_person_name}` : ''}
            </div>
          )}
        </div>
        {isSkipped && onRestore && (
          <button onClick={onRestore} style={restoreBtnStyle}>Undo Skip</button>
        )}
      </div>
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

const restoreBtnStyle: React.CSSProperties = {
  padding: '6px 12px',
  background: 'white',
  color: 'var(--color-primary)',
  border: '1.5px solid var(--color-primary)',
  borderRadius: 8,
  fontWeight: 700,
  fontSize: 11,
  cursor: 'pointer',
  fontFamily: 'Outfit, sans-serif',
};

const sectionHeader: React.CSSProperties = {
  fontSize: 12, fontWeight: 700, color: 'var(--color-text-muted)',
  textTransform: 'uppercase', letterSpacing: '0.08em',
  marginBottom: 10, paddingLeft: 4,
};

const labelStyle: React.CSSProperties = {
  display: 'block', fontSize: 11, fontWeight: 700,
  color: 'var(--color-text-muted)', textTransform: 'uppercase',
  letterSpacing: '0.08em', marginBottom: 6,
};

const approveStyle: React.CSSProperties = {
  padding: '6px 14px', background: 'var(--color-primary)', color: 'white',
  border: 'none', borderRadius: 8, fontWeight: 700, fontSize: 11, cursor: 'pointer',
};
const rejectStyle: React.CSSProperties = {
  padding: '6px 14px', background: 'white', color: '#DC2626',
  border: '1px solid #FECACA', borderRadius: 8, fontWeight: 700, fontSize: 11, cursor: 'pointer',
};
const ghostSmStyle: React.CSSProperties = {
  padding: '5px 10px', background: 'var(--color-bg)', color: 'var(--color-text-muted)',
  border: '1px solid var(--color-border)', borderRadius: 8, fontWeight: 600, fontSize: 11, cursor: 'pointer',
};
