'use client';

import React, { useEffect, useState } from 'react';
import Button from '@/components/ui/Button';
import MapPickerToggle from '@/components/public/MapPickerToggle';
import { swrFetch, invalidateCache } from '@/lib/clientCache';

interface Fare { location: string; charge: number; pincode?: string | null; }

export default function AdminPricingPage() {
  const [fares, setFares] = useState<Fare[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<string | null>(null);
  const [editVal, setEditVal] = useState('');
  const [editPin, setEditPin] = useState('');
  const [editLocation, setEditLocation] = useState('');
  const [error, setError] = useState('');
  const [newLoc, setNewLoc] = useState('');
  const [newPin, setNewPin] = useState('');
  const [newCharge, setNewCharge] = useState('');
  const [saving, setSaving] = useState(false);
  const [kitchenLink, setKitchenLink] = useState('https://www.google.com/maps?q=13.060429,80.275070');
  const [savingKitchen, setSavingKitchen] = useState(false);
  const [kitchenSaved, setKitchenSaved] = useState(false);
  const [pinError, setPinError] = useState('');

  const load = (bypassCache = false) => {
    setLoading(true);
    const unsub = swrFetch('/api/admin/pricing', (json) => {
      setFares(json.data ?? []);
      setLoading(false);
    }, { bypassCache, onError: () => { setLoading(false); setError('Could not load delivery pricing. Please retry.'); } });
    return unsub;
  };

  useEffect(() => {
    const unsub = load();
    fetch('/api/admin/settings')
      .then((r) => r.json())
      .then((res) => {
        if (res.success && res.data?.kitchen_gmap_link) {
          setKitchenLink(res.data.kitchen_gmap_link);
        }
      })
      .catch(() => {});
    return unsub;
  }, []);

  async function saveKitchenLocation() {
    setSavingKitchen(true);
    setKitchenSaved(false);
    try {
      setPinError('');
      const settings = { kitchen_gmap_link: kitchenLink.trim() };
      const res = await fetch('/api/admin/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ settings }),
      });
      const json = await res.json();
      if (json.success) setKitchenSaved(true);
      else setPinError(json.error || 'Could not save this pin.');
    } catch {
      setPinError('Could not confirm the pin. Check your connection and retry.');
    } finally {
      setSavingKitchen(false);
    }
  }

  async function save(location: string, charge: string, pincode: string) {
    setSaving(true);
    setError('');
    try {
    const response = await fetch('/api/admin/pricing', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ originalLocation: location, location: editLocation.trim(), charge: charge.trim() === '' ? null : Number(charge), pincode }),
    });
    const result = await response.json();
    if (!response.ok || !result.success) throw new Error(result.error || 'Could not save the area.');
    invalidateCache('/api/admin/pricing');
    setEditing(null);
    load(true);
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not save the area.'); }
    finally { setSaving(false); }
  }

  async function addNew() {
    if (!newLoc.trim() || !newCharge.trim()) { setError('Enter an area name and a monthly charge.'); return; }
    setSaving(true);
    setError('');
    try {
    const response = await fetch('/api/admin/pricing', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ location: newLoc.trim(), charge: Number(newCharge), pincode: newPin.trim() || null }),
    });
    const result = await response.json();
    if (!response.ok || !result.success) throw new Error(result.error || 'Could not add the area.');
    invalidateCache('/api/admin/pricing');
    setNewLoc(''); setNewPin(''); setNewCharge('');
    load(true);
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not add the area.'); }
    finally { setSaving(false); }
  }

  async function remove(location: string) {
    if (!confirm(`Remove ${location} from delivery areas? Existing customer records will remain.`)) return;
    setSaving(true); setError('');
    try {
      const response = await fetch('/api/admin/pricing', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ location }) });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.error || 'Could not remove the area.');
      invalidateCache('/api/admin/pricing'); load(true);
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not remove the area.'); }
    finally { setSaving(false); }
  }

  return (
    <div style={{ animation: 'fadeIn 0.3s ease', maxWidth: 600, margin: '0 auto' }}>
      <h1 style={{ fontSize: 22, fontWeight: 900, color: 'var(--color-text)', fontFamily: 'Georgia, serif', marginBottom: 20 }}>
        Delivery Pricing
      </h1>

      <div style={{ background: 'white', border: '1.5px solid var(--color-border)', borderRadius: 20, padding: 20 }}>
        <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--color-text-light)', textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: 4 }}>
          Monthly Delivery Charges per Location
        </div>
        <div style={{ fontSize: 12, color: 'var(--color-text-muted)', marginBottom: 14 }}>
          Monthly delivery fee shown per area (enter 0 for Free Delivery).
        </div>
        {error && <p role="alert" style={{ color: '#991b1b' }}>{error} <button type="button" onClick={() => { setError(''); load(true); }}>Retry</button></p>}

        {loading ? (
          <div style={{ textAlign: 'center', padding: 24, color: 'var(--color-text-light)' }}>Loading…</div>
        ) : (
          <>
            {fares.map((f) => (
              <div key={f.location} style={{
                display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8,
                padding: '11px 14px',
                background: editing === f.location ? 'var(--color-primary-light)' : 'var(--color-bg)',
                border: editing === f.location ? '1px solid #A8D4A8' : '1px solid transparent',
                borderRadius: 10, marginBottom: 6,
                transition: 'all 0.15s ease',
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontSize: 16 }}>📍</span>
                  <div>
                    {editing === f.location ? <input aria-label="Area name" value={editLocation} onChange={e => setEditLocation(e.target.value)} style={{ width: 150, padding: 6 }} /> : <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--color-text)' }}>{f.location}</span>}
                    {f.pincode && (
                      <span style={{ fontSize: 11, color: 'var(--color-text-muted)', marginLeft: 6, whiteSpace: 'nowrap' }}>({f.pincode})</span>
                    )}
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  {editing === f.location ? (
                    <>
                      <input
                        placeholder="PIN"
                        value={editPin}
                        onChange={(e) => setEditPin(e.target.value)}
                        style={{
                          width: 85, padding: '6px 8px',
                          border: '1.5px solid #A8D4A8', borderRadius: 8,
                          fontSize: 12, fontWeight: 600, textAlign: 'center',
                        }}
                      />
                      <span style={{ fontSize: 12, color: 'var(--color-text-muted)', fontWeight: 600 }}>₹</span>
                      <input
                        type="number"
                        value={editVal}
                        onChange={(e) => setEditVal(e.target.value)}
                        style={{
                          width: 80, padding: '6px 10px',
                          border: '1.5px solid #A8D4A8', borderRadius: 8,
                          fontSize: 13, fontWeight: 700, textAlign: 'center',
                        }}
                        autoFocus
                      />
                      <button
                        onClick={() => save(f.location, editVal, editPin)}
                        style={saveBtnStyle}
                        disabled={saving}
                      >
                        Save
                      </button>
                      <button onClick={() => setEditing(null)} style={cancelBtnStyle}>×</button>
                    </>
                  ) : (
                    <>
                      {Number(f.charge) === 0 ? (
                        <span style={{
                          fontSize: 12,
                          fontWeight: 800,
                          color: '#166534',
                          background: '#DCFCE7',
                          border: '1px solid #86EFAC',
                          padding: '3px 9px',
                          borderRadius: 999,
                        }}>
                          Free Delivery
                        </span>
                      ) : (
                        <span style={{ fontSize: 14, fontWeight: 800, color: 'var(--color-text)' }}>
                          ₹{Number(f.charge).toFixed(2)} <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--color-text-muted)' }}>/ month</span>
                        </span>
                      )}
                      <button
                        onClick={() => { setEditing(f.location); setEditLocation(f.location); setEditVal(String(f.charge)); setEditPin(f.pincode || ''); }}
                        style={editBtnStyle}
                      >
                        Edit
                      </button>
                      <button type="button" disabled={saving} onClick={() => void remove(f.location)} style={cancelBtnStyle}>Delete</button>
                    </>
                  )}
                </div>
              </div>
            ))}

            {fares.length === 0 && (
              <div style={{ textAlign: 'center', padding: '24px 0', color: 'var(--color-text-light)', fontSize: 13 }}>
                No locations configured yet.
              </div>
            )}

            {/* Add new */}
            <div style={{ marginTop: 16, paddingTop: 16, borderTop: '1px solid var(--color-border)' }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--color-text-light)', textTransform: 'uppercase', marginBottom: 8 }}>
                Add New Location
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <input
                  placeholder="Area name"
                  value={newLoc}
                  onChange={(e) => setNewLoc(e.target.value)}
                  style={{ flex: 2, minWidth: 140, padding: '9px 12px', border: '1.5px solid var(--color-border)', borderRadius: 10, fontSize: 12 }}
                />
                <input
                  placeholder="Pincode (e.g. 600093)"
                  value={newPin}
                  onChange={(e) => setNewPin(e.target.value)}
                  style={{ flex: 1, minWidth: 110, padding: '9px 12px', border: '1.5px solid var(--color-border)', borderRadius: 10, fontSize: 12 }}
                />
                <input
                  type="number"
                  placeholder="₹ monthly charge"
                  value={newCharge}
                  onChange={(e) => setNewCharge(e.target.value)}
                  style={{ flex: 1, minWidth: 85, padding: '9px 12px', border: '1.5px solid var(--color-border)', borderRadius: 10, fontSize: 12 }}
                />
                <Button size="sm" loading={saving} onClick={addNew}>Add</Button>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Kitchen HQ Start Point for Route Optimization */}
      <div style={{ background: 'white', border: '1.5px solid var(--color-border)', borderRadius: 20, padding: 20, marginTop: 18 }}>
        <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--color-text-light)', textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: 4 }}>
          Kitchen HQ Start Point (Route Optimization)
        </div>
        <div style={{ fontSize: 12, color: 'var(--color-text-muted)', marginBottom: 12 }}>
          Riders&apos; optimized routes start from here (Triplicane Kitchen HQ). Drop a pin if you ever move.
        </div>
        <input
          aria-label="Kitchen map link" disabled={savingKitchen}
          value={kitchenLink}
          onChange={(e) => { setKitchenLink(e.target.value); setKitchenSaved(false); setPinError(''); }}
          placeholder="https://www.google.com/maps?q=13.060429,80.275070"
          style={{ width: '100%', padding: '9px 12px', border: '1.5px solid var(--color-border)', borderRadius: 10, fontSize: 12, boxSizing: 'border-box' }}
        />
        <MapPickerToggle
          gmapLink={kitchenLink}
          areaHint="MJB St, Triplicane, Chennai 600005"
          onSelectLink={(link) => { setKitchenLink(link); setKitchenSaved(false); setPinError(''); }}
        />
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginTop: 12 }}>
          {pinError && <p role="alert" style={{ color: '#991b1b', fontSize: 13 }}>{pinError}</p>}
          <Button size="sm" loading={savingKitchen} onClick={saveKitchenLocation}>
            Save Kitchen Location
          </Button>
          {kitchenSaved && (
            <span style={{ fontSize: 12, fontWeight: 700, color: '#166534' }}>✓ Kitchen pin saved</span>
          )}
        </div>
      </div>
    </div>
  );
}

const saveBtnStyle: React.CSSProperties = {
  padding: '6px 12px', background: 'var(--color-primary)', color: 'white',
  border: 'none', borderRadius: 8, fontWeight: 700, fontSize: 11, cursor: 'pointer',
};
const cancelBtnStyle: React.CSSProperties = {
  padding: '6px 10px', background: 'white', color: '#6B7280',
  border: '1px solid var(--color-border)', borderRadius: 8, fontWeight: 600, fontSize: 11, cursor: 'pointer',
};
const editBtnStyle: React.CSSProperties = {
  padding: '5px 10px', background: 'white', color: 'var(--color-primary)',
  border: '1px solid #A8D4A8', borderRadius: 8, fontWeight: 700, fontSize: 11, cursor: 'pointer',
};
