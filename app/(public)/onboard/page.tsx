'use client';

import React, { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import DietSchedulePicker, { defaultMixSchedule } from '@/components/ui/DietSchedulePicker';
import NameTitleInput from '@/components/ui/NameTitleInput';
import QuantityStepper from '@/components/ui/QuantityStepper';
import { defaultQuantities, quantityKeys, describeMeals, type MealQuantities } from '@/lib/mealQuantities';
import { formatNameWithTitle, type NameTitle } from '@/lib/nameTitle';
import Button from '@/components/ui/Button';
import type { DietPreference, DietSchedule, MealType } from '@/types';

const LocationMapPicker = dynamic(() => import('@/components/public/LocationMapPicker'), {
  ssr: false,
  loading: () => (
    <div style={{ marginTop: 12, padding: 20, borderRadius: 14, background: '#F9FBF9', border: '1px solid #D5E5D5', fontSize: 12.5, color: '#5C6E5C', textAlign: 'center' }}>
      Loading interactive map…
    </div>
  ),
});

interface FareItem {
  location: string;
  charge: number;
  pincode?: string | null;
}

interface PackageItem {
  id: string;
  name: string;
  days: number;
  meal_type: string;
  diet_type: string;
  price: number;
  whatsapp_number?: string;
}

function mealsForPackage(pkg?: PackageItem) {
  return (['Breakfast', 'Lunch', 'Dinner'] as MealType[]).filter(meal => pkg?.meal_type?.includes(meal));
}

function OnboardFormInner() {
  const searchParams = useSearchParams();
  const initialPkgId = searchParams.get('package') || '';

  const [locations, setLocations] = useState<FareItem[]>([]);
  const [packages, setPackages] = useState<PackageItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [submitted, setSubmitted] = useState<MealQuantities & {
    id: string;
    name: string;
    phone_number: string;
    location: string;
    pincode: string;
    diet_preference: string;
    diet_schedule: DietSchedule;
    meal_types: MealType[];
    delivery_charge: number;
  } | null>(null);

  const [title, setTitle] = useState<NameTitle>('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [pincode, setPincode] = useState('');
  const [location, setLocation] = useState('');
  const [addressLine, setAddressLine] = useState('');
  const [gmapLink, setGmapLink] = useState('');
  const [deliveryNote, setDeliveryNote] = useState('');
  const [dietPref, setDietPref] = useState<DietPreference>('Veg');
  const [dietSchedule, setDietSchedule] = useState<DietSchedule>(defaultMixSchedule());
  const [meals, setMeals] = useState<MealType[]>(['Lunch']);
  const [quantities, setQuantities] = useState(defaultQuantities);
  const [selectedPkgId, setSelectedPkgId] = useState(initialPkgId);
  const [startDate, setStartDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    return d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  });

  useEffect(() => {
    fetch('/api/public/onboard', { cache: 'no-store' })
      .then((r) => r.json())
      .then((json) => {
        if (json.success && json.data) {
          setLocations(json.data.locations ?? []);
          const options: PackageItem[] = json.data.packages ?? [];
          setPackages(options);
          const included = mealsForPackage(options.find(pkg => pkg.id === initialPkgId));
          if (included.length) setMeals(included);
        }
      })
      .finally(() => setLoading(false));
  }, [initialPkgId]);

  const matchedFare = locations.find(
    (l) =>
      (pincode.trim() && l.pincode === pincode.trim()) ||
      (location.trim() && l.location.toLowerCase() === location.trim().toLowerCase())
  );

  const selectedPkg = packages.find((p) => p.id === selectedPkgId);

  function toggleMeal(meal: MealType) {
    setMeals((prev) =>
      prev.includes(meal) ? (prev.length > 1 ? prev.filter((m) => m !== meal) : prev) : [...prev, meal]
    );
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    const trimmedName = name.trim();
    if (!title || !trimmedName || !phone.trim() || !location.trim() || !pincode.trim() || !gmapLink.trim()) {
      setError('Please choose Mr. or Ms. and enter your name, phone number, delivery area, pincode, and Google Maps link.');
      return;
    }
    const fullName = formatNameWithTitle(title, trimmedName);
    setSubmitting(true);
    try {
      const res = await fetch('/api/public/onboard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: fullName,
          phone_number: phone,
          location,
          pincode,
          address_line: addressLine,
          gmap_link: gmapLink,
          delivery_note: deliveryNote,
          diet_preference: dietPref,
          diet_schedule: dietPref === 'Mix & Match' ? dietSchedule : {},
          meal_types: meals,
          ...quantities,
          package_id: selectedPkg?.id || null,
          package_name: selectedPkg?.name || null,
          estimated_amount: selectedPkg?.price ?? null,
          preferred_start_date: startDate,
        }),
      });
      const json = await res.json();
      if (json.success) {
        setSubmitted(json.data);
      } else {
        setError(json.error || 'Could not submit your request.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  if (submitted) {
    const waText = encodeURIComponent(
      `Hi Arusuvai! I submitted my subscription request (${submitted.id}).\nName: ${submitted.name}\nPhone: ${submitted.phone_number}\nLocation: ${submitted.location} (${submitted.pincode})\nMeals: ${describeMeals(submitted)}\nFood Preference: ${submitted.diet_preference}`
    );
    return (
      <div style={{ maxWidth: 620, margin: '48px auto', padding: '0 20px' }}>
        <div style={{ background: 'white', border: '1.5px solid #BBF7D0', borderRadius: 20, padding: 28, textAlign: 'center' }}>
          <div style={{ fontSize: 42, marginBottom: 10 }}>✅</div>
          <h1 style={{ fontSize: 24, fontWeight: 800, color: '#1A2E1A', margin: '0 0 8px' }}>
            Subscription Request Submitted!
          </h1>
          <p style={{ fontSize: 14, color: '#4B5563', margin: '0 0 18px' }}>
            Reference ID: <strong>{submitted.id}</strong>. Our team will verify your delivery location and confirm your subscription via WhatsApp shortly.
          </p>
          <div style={{ background: '#F9FAFB', borderRadius: 12, padding: 14, textAlign: 'left', fontSize: 13, marginBottom: 20 }}>
            <div><strong>Name:</strong> {submitted.name}</div>
            <div><strong>Location:</strong> {submitted.location} ({submitted.pincode})</div>
            <div><strong>Meals:</strong> {describeMeals(submitted)}</div>
            <div><strong>Food Preference:</strong> {submitted.diet_preference}</div>
          </div>
          <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
            <a
              href={`https://wa.me/918667670695?text=${waText}`}
              target="_blank"
              rel="noopener noreferrer"
              style={{
                padding: '11px 20px',
                borderRadius: 10,
                background: '#16A34A',
                color: 'white',
                fontWeight: 700,
                fontSize: 13.5,
                textDecoration: 'none',
              }}
            >
              💬 Confirm on WhatsApp
            </a>
            <Link
              href="/subscription"
              style={{
                padding: '11px 18px',
                borderRadius: 10,
                border: '1.5px solid #C8D8C8',
                color: '#2C5E2E',
                fontWeight: 700,
                fontSize: 13.5,
                textDecoration: 'none',
              }}
            >
              Back to Plans
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div style={{ background: '#FFFDF7', minHeight: '100vh', padding: '40px 20px 72px' }}>
      <div style={{ maxWidth: 720, margin: '0 auto' }}>
        <div style={{ marginBottom: 24 }}>
          <Link href="/subscription" style={{ fontSize: 13, fontWeight: 700, color: '#2C5E2E', textDecoration: 'none' }}>
            ← Back to Subscription Plans
          </Link>
          <h1 style={{ fontSize: 30, fontWeight: 800, color: '#1A2E1A', margin: '10px 0 6px', fontFamily: 'Georgia, serif' }}>
            Start Your Meal Plan
          </h1>
          <p style={{ fontSize: 14, color: '#5C6E5C', margin: 0, lineHeight: 1.6 }}>
            Enter your contact details, pin your delivery doorstep on the map, and pick your Veg / Non-Veg schedule (Mon–Sat). Our kitchen team will confirm on WhatsApp.
          </p>
        </div>

        <form
          onSubmit={handleSubmit}
          style={{
            background: 'white',
            border: '1px solid #E5E7EB',
            borderRadius: 22,
            padding: 28,
            display: 'flex',
            flexDirection: 'column',
            gap: 24,
            boxShadow: '0 8px 30px rgba(0,0,0,0.04)',
          }}
        >
          {error && (
            <div style={{ background: '#FEF2F2', border: '1px solid #FECACA', color: '#991B1B', padding: '10px 14px', borderRadius: 10, fontSize: 13, fontWeight: 600 }}>
              ⚠ {error}
            </div>
          )}

          {/* 1. Basic Details */}
          <div>
            <h2 style={secTitle}>1. Your Contact Details</h2>
            <div style={grid2}>
              <div>
                <label style={lbl}>Full Name *</label>
                <NameTitleInput
                  title={title}
                  name={name}
                  onTitleChange={setTitle}
                  onNameChange={setName}
                  placeholder="Enter your full name"
                  requiredTitle
                  requiredName
                  selectWidth={92}
                  inputStyle={inp}
                />
              </div>
              <div>
                <label style={lbl}>Phone / WhatsApp Number *</label>
                <input required value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="e.g. 90000 00000" style={inp} />
              </div>
            </div>
          </div>

          {/* 2. Delivery Location */}
          <div>
            <h2 style={secTitle}>2. Delivery Location</h2>
            {!loading && locations.length > 0 && (
              <div style={{ marginBottom: 10 }}>
                <label style={lbl}>Quick Select Service Area (Optional)</label>
                <select
                  value=""
                  onChange={(e) => {
                    const found = locations.find((l) => l.location === e.target.value);
                    if (found) {
                      setLocation(found.location);
                      if (found.pincode) setPincode(found.pincode);
                    }
                  }}
                  style={inp}
                >
                  <option value="">— Select from configured areas —</option>
                  {locations.map((l) => (
                    <option key={l.location} value={l.location}>
                      {l.location}{l.pincode ? ` (${l.pincode})` : ''} — {Number(l.charge) === 0 ? 'Free Delivery' : `₹${Number(l.charge)}/month delivery`}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div style={grid2}>
              <div>
                <label style={lbl}>Area / Locality *</label>
                <input required value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Enter your delivery area" style={inp} />
              </div>
              <div>
                <label style={lbl}>Pincode *</label>
                <input required value={pincode} onChange={(e) => setPincode(e.target.value)} placeholder="Enter 6-digit pincode" style={inp} />
              </div>
            </div>

            {matchedFare && (
              <div style={{ marginTop: 8, padding: '8px 12px', borderRadius: 10, background: '#ECFDF5', border: '1px solid #86EFAC', fontSize: 12.5, fontWeight: 700, color: '#166534' }}>
                ✓ Serviceable Area: {matchedFare.location} · {Number(matchedFare.charge) === 0 ? 'Free Delivery' : `Monthly delivery charge: ₹${Number(matchedFare.charge)}/month`}
              </div>
            )}

            <div style={{ marginTop: 12 }}>
              <label style={lbl}>Full Street / Flat Address</label>
              <input value={addressLine} onChange={(e) => setAddressLine(e.target.value)} placeholder="Door no, apartment, street, landmark" style={inp} />
            </div>

            <LocationMapPicker
              gmapLink={gmapLink}
              areaHint={[location, pincode].filter(Boolean).join(' ')}
              onSelectLink={(link) => setGmapLink(link)}
            />

            <div style={{ marginTop: 12 }}>
              <label style={lbl}>Google Maps Location Link *</label>
              <input required value={gmapLink} onChange={(e) => setGmapLink(e.target.value)} placeholder="Drop a pin on the map above or paste a Google Maps link" style={inp} />
              <div style={{ fontSize: 11.5, color: '#6B7280', marginTop: 4 }}>
                Auto-filled when you tap or drag the pin on the map above.
              </div>
            </div>
          </div>

          {/* 3. Food Preference & Veg / Non-Veg Days */}
          <div>
            <h2 style={secTitle}>3. Food Preference &amp; Veg / Non-Veg Days</h2>
            <DietSchedulePicker
              dietPreference={dietPref}
              dietSchedule={dietSchedule}
              onChangePreference={setDietPref}
              onChangeSchedule={setDietSchedule}
            />
          </div>

          {/* 4. Meals & Plan */}
          <div>
            <h2 style={secTitle}>4. Meals &amp; Preferred Start Date</h2>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
              {(['Breakfast', 'Lunch', 'Dinner'] as MealType[]).map((m) => {
                const active = meals.includes(m);
                return (
                  <button
                    key={m}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggleMeal(m)}
                    style={{
                      padding: '8px 14px',
                      borderRadius: 10,
                      border: active ? '1.5px solid #2C5E2E' : '1.5px solid #E5E7EB',
                      background: active ? '#EEF6EE' : 'white',
                      color: active ? '#1E4020' : '#4B5563',
                      fontSize: 13,
                      fontWeight: active ? 800 : 600,
                      cursor: 'pointer',
                    }}
                  >
                    {m === 'Breakfast' ? '☕' : m === 'Lunch' ? '🍱' : '🌙'} {m}
                  </button>
                );
              })}
            </div>

            <div style={{ background: '#F6FAF5', borderRadius: 12, padding: 14, marginBottom: 14 }}>
              <strong style={{ fontSize: 13 }}>Boxes per delivery day</strong>
              {meals.map(meal => {
                const key = quantityKeys[meal];
                return (
                  <div key={meal} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 10, fontSize: 14 }}>
                    {meal}
                    <QuantityStepper
                      ariaLabel={meal + ' boxes'}
                      value={quantities[key]}
                      onChange={value => setQuantities(prev => ({ ...prev, [key]: value }))}
                    />
                  </div>
                );
              })}
              <p style={{ margin: '10px 0 0', fontSize: 12, color: '#50614E' }}>
                Our team will confirm the total price for your quantities on WhatsApp.
              </p>
            </div>

            <div style={grid2}>
              {packages.length > 0 && (
                <div>
                  <label style={lbl}>Package (Optional)</label>
                  <select value={selectedPkgId} onChange={(e) => {
                    setSelectedPkgId(e.target.value);
                    const included = mealsForPackage(packages.find(pkg => pkg.id === e.target.value));
                    if (included.length) setMeals(included);
                  }} style={inp}>
                    <option value="">Custom / Confirm on WhatsApp</option>
                    {packages.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} — ₹{Number(p.price)} / {p.days} days
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div>
                <label style={lbl}>Preferred Start Date</label>
                <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} style={inp} />
              </div>
            </div>

            <div style={{ marginTop: 10 }}>
              <label style={lbl}>Special Food / Delivery Notes</label>
              <input
                value={deliveryNote}
                onChange={(e) => setDeliveryNote(e.target.value)}
                placeholder="e.g. Ring bell twice, less spicy, no onion"
                style={inp}
              />
            </div>
          </div>

          <Button type="submit" loading={submitting}>
            Submit Request →
          </Button>
        </form>
      </div>
    </div>
  );
}

export default function OnboardPage() {
  return (
    <Suspense fallback={<div style={{ padding: 40, textAlign: 'center' }}>Loading form…</div>}>
      <OnboardFormInner />
    </Suspense>
  );
}

const secTitle: React.CSSProperties = {
  fontSize: 15.5,
  fontWeight: 800,
  color: '#1E4020',
  margin: '0 0 12px',
};
const grid2: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
  gap: 14,
};
const lbl: React.CSSProperties = {
  display: 'block',
  fontSize: 13,
  fontWeight: 700,
  color: '#1F2937',
  marginBottom: 6,
};
const inp: React.CSSProperties = {
  width: '100%',
  padding: '11px 14px',
  borderRadius: 12,
  border: '1.5px solid #D1D5DB',
  fontSize: 14,
  background: '#FFFFFF',
  boxSizing: 'border-box',
};
