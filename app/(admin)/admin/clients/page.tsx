'use client';
/* eslint-disable @typescript-eslint/no-explicit-any */

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import Badge from '@/components/ui/Badge';
import Button from '@/components/ui/Button';
import Modal from '@/components/ui/Modal';
import WhatsAppReminderButton from '@/components/ui/WhatsAppReminderButton';
import DietSchedulePicker, { defaultMixSchedule } from '@/components/ui/DietSchedulePicker';
import { isClientExpiringSoon, EXPIRING_SOON_DAYS } from '@/lib/expiringSoon';
import { describeMeals } from '@/lib/mealQuantities';
import { extractCoordsFromLink } from '@/lib/routeOptimizer';
import QuantityStepper from '@/components/ui/QuantityStepper';
import NameTitleInput from '@/components/ui/NameTitleInput';
import MapPickerToggle from '@/components/public/MapPickerToggle';
import { formatNameWithTitle, splitNameTitle, type NameTitle } from '@/lib/nameTitle';
import PaymentProofModal, { type PaymentRecord } from '@/components/admin/PaymentProofModal';
import WhatsAppTemplatesModal from '@/components/admin/WhatsAppTemplatesModal';
import { countServiceDays, addServiceDays, type MealPlanSummary, type SubscriptionMeal } from '@/lib/dateUtils';
import { swrFetch, refreshCache, invalidateCache } from '@/lib/clientCache';
import type { DietSchedule, OnboardingRequest } from '@/types';

function calculateEndDate(startDateStr: string, serviceDays: number): string {
  if (serviceDays <= 0) return startDateStr;
  const d = new Date(startDateStr + 'T00:00:00');
  const current = new Date(d);
  let serviceCount = 0;
  while (serviceCount < serviceDays) {
    if (current.getDay() !== 0) { // Not Sunday
      serviceCount++;
    }
    if (serviceCount < serviceDays) {
      current.setDate(current.getDate() + 1);
    }
  }
  return current.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

interface ClientRow {
  id: string; name: string; phone_number: string; location: string; pincode?: string;
  username: string; delivery_note: string; is_active: boolean;
  sub_id?: string; sub_amount?: number; start_date?: string;
  end_date?: string; sub_status?: string; sub_type?: string;
  payment_id?: string;
  payment_status?: string;
  payment_amount?: number;
  payment_paid_amount?: number;
  payment_paid_amount_unverified?: boolean;
  payment_month?: number;
  payment_year?: number;
  payment_method?: string;
  payment_reference?: string;
  payment_notes?: string;
  has_proof?: boolean;
  subscribe_lunch?: boolean;
  subscribe_dinner?: boolean;
  subscribe_breakfast?: boolean;
  breakfast_skips?: string;
  lunch_skips?: string;
  dinner_skips?: string;
  breakfast_rem_skips?: string;
  lunch_rem_skips?: string;
  dinner_rem_skips?: string;
  diet_preference?: string;
  diet_schedule?: DietSchedule;
  lunch_start?: string;
  lunch_end?: string;
  lunch_status?: string;
  dinner_start?: string;
  dinner_end?: string;
  dinner_status?: string;
  bfast_start?: string;
  bfast_end?: string;
  bfast_status?: string;
  meal_summaries?: Record<SubscriptionMeal, MealPlanSummary>;
}

export default function AdminClientsPage() {
  const [clients, setClients] = useState<ClientRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAddForm, setShowAddForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');

  const [packages, setPackages] = useState<any[]>([]);
  const [selectedPkgIds, setSelectedPkgIds] = useState<string[]>([]);
  const [onboardingReqs, setOnboardingReqs] = useState<OnboardingRequest[]>([]);
  const [reviewingOnb, setReviewingOnb] = useState<string | null>(null);
  const [selectedOnb, setSelectedOnb] = useState<OnboardingRequest | null>(null);
  const [onbEdit, setOnbEdit] = useState({
    title: '' as NameTitle,
    name: '',
    phone_number: '',
    location: '',
    pincode: '',
    gmap_link: '',
    delivery_note: '',
    diet_preference: 'Veg',
    diet_schedule: defaultMixSchedule() as DietSchedule,
    meal_types: ['Lunch'] as string[],
    breakfast_qty: 1,
    lunch_qty: 1,
    dinner_qty: 1,
    package_name: '',
    amount: '',
    start_date: '',
    end_date: '',
    password: '',
  });
  const [activePaymentModal, setActivePaymentModal] = useState<{ payment: PaymentRecord; clientName: string } | null>(null);

  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('clients_view_mode') as 'grid' | 'list';
      if (saved) setViewMode(saved);
    }
  }, []);

  const handleSetViewMode = (mode: 'grid' | 'list') => {
    setViewMode(mode);
    localStorage.setItem('clients_view_mode', mode);
  };

  const [form, setForm] = useState({
    title: '' as NameTitle,
    name: '', phone_number: '', location: '', pincode: '', gmap_link: '',
    password: '', delivery_note: '',
    sub_amount: '', sub_start: '', sub_end: '',
    subscribe_breakfast: false,
    subscribe_lunch: true, subscribe_dinner: true,
    diet_preference: 'Veg',
    diet_schedule: defaultMixSchedule() as DietSchedule,
  });

  useEffect(() => {
    const unsub = swrFetch('/api/admin/packages', (json) => {
      setPackages(json.data ?? []);
    });
    return unsub;
  }, []);

  function handleSelectCustom() {
    setSelectedPkgIds([]);
    setForm((f) => ({
      ...f,
      sub_amount: '',
    }));
  }

  function handleTogglePackage(pkg: any) {
    if (pkg.id === 'custom') {
      handleSelectCustom();
      return;
    }

    const isAlreadySel = selectedPkgIds.includes(pkg.id);
    let nextIds: string[];

    if (isAlreadySel) {
      nextIds = selectedPkgIds.filter((id) => id !== pkg.id);
    } else {
      const meals = pkg.meal_type || '';
      const isLunchOnly = meals.includes('Lunch') && !meals.includes('Dinner');
      const isDinnerOnly = meals.includes('Dinner') && !meals.includes('Lunch');

      if (isLunchOnly) {
        // Replace existing lunch-only package, retain dinner package if selected
        const withoutOtherLunch = selectedPkgIds.filter((id) => {
          const p = packages.find((x) => x.id === id);
          return !p || !p.meal_type.includes('Lunch') || p.meal_type.includes('Dinner');
        });
        nextIds = [...withoutOtherLunch, pkg.id];
      } else if (isDinnerOnly) {
        // Replace existing dinner-only package, retain lunch package if selected
        const withoutOtherDinner = selectedPkgIds.filter((id) => {
          const p = packages.find((x) => x.id === id);
          return !p || !p.meal_type.includes('Dinner') || p.meal_type.includes('Lunch');
        });
        nextIds = [...withoutOtherDinner, pkg.id];
      } else {
        // Combined package (e.g. Lunch & Dinner): select only this package
        nextIds = [pkg.id];
      }
    }

    setSelectedPkgIds(nextIds);

    if (nextIds.length === 0) {
      setForm((f) => ({
        ...f,
        sub_amount: '',
      }));
      return;
    }

    const selectedPkgs = packages.filter((p) => nextIds.includes(p.id));
    const totalPrice = selectedPkgs.reduce((sum, p) => sum + Number(p.price || 0), 0);
    const maxDays = Math.max(...selectedPkgs.map((p) => Number(p.days || 26)));

    const b = selectedPkgs.some((p) => p.meal_type?.includes('Breakfast'));
    const l = selectedPkgs.some((p) => p.meal_type?.includes('Lunch'));
    const d = selectedPkgs.some((p) => p.meal_type?.includes('Dinner'));

    setForm((f) => {
      const next = {
        ...f,
        sub_amount: String(totalPrice),
        subscribe_breakfast: b,
        subscribe_lunch: l,
        subscribe_dinner: d,
      };
      if (f.sub_start) {
        next.sub_end = calculateEndDate(f.sub_start, maxDays);
      }
      return next;
    });
  }

  function handleStartDateChange(val: string) {
    setForm((f) => {
      const next = { ...f, sub_start: val };
      if (selectedPkgIds.length > 0) {
        const selectedPkgs = packages.filter((p) => selectedPkgIds.includes(p.id));
        const maxDays = Math.max(...selectedPkgs.map((p) => Number(p.days || 26)));
        if (maxDays > 0) {
          next.sub_end = calculateEndDate(val, maxDays);
        }
      }
      return next;
    });
  }

  const [loadError, setLoadError] = useState('');
  useEffect(() => {
    const unsubOnboarding = swrFetch('/api/admin/onboarding', (json) => {
      setOnboardingReqs(json.data ?? []);
    });
    const unsubClients = swrFetch('/api/admin/clients', (json) => {
      setClients(json.data ?? []);
      setLoadError('');
      setLoading(false);
    }, { onError: () => {
      setLoadError('Could not refresh clients.');
      setLoading(false);
    } });
    return () => {
      unsubOnboarding();
      unsubClients();
    };
  }, []);

  function openReviewOnboarding(req: OnboardingRequest) {
    const startDefault = (req.preferred_start_date ? String(req.preferred_start_date).slice(0, 10) : todayStr);
    const matchingPkg = packages.find((p) => p.id === req.package_id || p.name === req.package_name);
    const pkgDays = Number(matchingPkg?.days || 26);
    const parsedName = splitNameTitle(req.name);
    setSelectedOnb(req);
    setOnbEdit({
      title: parsedName.title,
      name: parsedName.name,
      phone_number: req.phone_number || '',
      location: [req.address_line, req.location].filter(Boolean).join(', '),
      pincode: req.pincode || '',
      gmap_link: req.gmap_link || '',
      delivery_note: req.delivery_note || '',
      diet_preference: req.diet_preference || 'Veg',
      diet_schedule: (req.diet_schedule && Object.keys(req.diet_schedule).length > 0 ? req.diet_schedule : defaultMixSchedule()) as DietSchedule,
      meal_types: Array.isArray(req.meal_types) && req.meal_types.length > 0 ? req.meal_types : ['Lunch'],
      breakfast_qty: req.breakfast_qty ?? 1,
      lunch_qty: req.lunch_qty ?? 1,
      dinner_qty: req.dinner_qty ?? 1,
      package_name: req.package_name || matchingPkg?.name || 'Monthly',
      amount: String(req.estimated_amount ?? matchingPkg?.price ?? ''),
      start_date: startDefault,
      end_date: calculateEndDate(startDefault, pkgDays),
      password: '',
    });
  }

  async function handleOnboardingAction(reqId: string, action: 'approve' | 'reject', overrides?: Record<string, unknown>) {
    setReviewingOnb(reqId);
    try {
      const res = await fetch(`/api/admin/onboarding/${reqId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ...(overrides || {}) }),
      });
      const json = await res.json();
      if (!json.success) {
        alert(json.error || `Failed to ${action} onboarding request`);
      } else {
        setSelectedOnb(null);
      }
      invalidateCache('/api/admin/onboarding');
      void refreshCache('/api/admin/onboarding');
      invalidateCache('/api/admin/today');
      invalidateCache('/api/admin/clients');
      void refreshCache('/api/admin/clients');
    } finally {
      setReviewingOnb(null);
    }
  }

  const todayStr = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

  function getAdjustedEndDates(c: ClientRow) {
    const dates: Record<string, Date> = {};
    if (c.meal_summaries) {
      for (const [meal, summary] of Object.entries(c.meal_summaries)) {
        if (summary.end) dates[meal] = new Date(`${summary.end}T12:00:00`);
      }
      return dates;
    }
    const baseLunchEnd = c.lunch_end || c.end_date;
    const baseDinnerEnd = c.dinner_end || c.end_date;
    const baseBfastEnd = c.bfast_end || c.end_date;

    if (c.subscribe_breakfast === true && baseBfastEnd) {
      const skips = parseInt(c.breakfast_skips || '0', 10);
      dates['Breakfast'] = addServiceDays(new Date(baseBfastEnd), skips);
    }
    if (c.subscribe_lunch !== false && baseLunchEnd) {
      const skips = parseInt(c.lunch_skips || '0', 10);
      dates['Lunch'] = addServiceDays(new Date(baseLunchEnd), skips);
    }
    if (c.subscribe_dinner !== false && baseDinnerEnd) {
      const skips = parseInt(c.dinner_skips || '0', 10);
      dates['Dinner'] = addServiceDays(new Date(baseDinnerEnd), skips);
    }
    return dates;
  }

  function remainingDaysPerMeal(c: ClientRow) {
    if (c.meal_summaries) {
      const rem: Record<SubscriptionMeal, number | null> = { Lunch: null, Dinner: null, Breakfast: null };
      for (const meal of ['Breakfast', 'Lunch', 'Dinner'] as const) {
        const summary = c.meal_summaries[meal];
        if (!summary.start || !summary.end) continue;
        const from = summary.start > todayStr ? summary.start : todayStr;
        rem[meal] = summary.end < from ? 0 : Math.max(0, countServiceDays(new Date(`${from}T12:00:00`), new Date(`${summary.end}T12:00:00`)) - summary.remainingSkips);
      }
      return rem;
    }
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const adjustedDates = getAdjustedEndDates(c);
    const rem: { Lunch: number | null; Dinner: number | null; Breakfast: number | null } = {
      Lunch: null,
      Dinner: null,
      Breakfast: null,
    };

    if (c.subscribe_lunch !== false && adjustedDates['Lunch']) {
      const start = c.lunch_start ? new Date(c.lunch_start) : (c.start_date ? new Date(c.start_date) : today);
      const fromDate = start > today ? start : today;
      const end = adjustedDates['Lunch'];
      const calDays = end < today ? 0 : countServiceDays(fromDate, end);
      const remSkips = parseInt(c.lunch_rem_skips || '0', 10);
      rem.Lunch = Math.max(0, calDays - remSkips);
    }

    if (c.subscribe_dinner !== false && adjustedDates['Dinner']) {
      const start = c.dinner_start ? new Date(c.dinner_start) : (c.start_date ? new Date(c.start_date) : today);
      const fromDate = start > today ? start : today;
      const end = adjustedDates['Dinner'];
      const calDays = end < today ? 0 : countServiceDays(fromDate, end);
      const remSkips = parseInt(c.dinner_rem_skips || '0', 10);
      rem.Dinner = Math.max(0, calDays - remSkips);
    }

    if (c.subscribe_breakfast === true && adjustedDates['Breakfast']) {
      const start = c.bfast_start ? new Date(c.bfast_start) : (c.start_date ? new Date(c.start_date) : today);
      const fromDate = start > today ? start : today;
      const end = adjustedDates['Breakfast'];
      const calDays = end < today ? 0 : countServiceDays(fromDate, end);
      const remSkips = parseInt(c.breakfast_rem_skips || '0', 10);
      rem.Breakfast = Math.max(0, calDays - remSkips);
    }

    return rem;
  }

  function getSubStatus(c: ClientRow) {
    if (c.meal_summaries) {
      const statuses = Object.values(c.meal_summaries).map(s => s.status);
      return statuses.includes('active') ? 'active' : statuses.includes('not_started') ? 'not_started' : 'expired';
    }
    if (!c.end_date && !c.lunch_end && !c.dinner_end) return 'expired';
    const today = new Date(todayStr);
    today.setHours(0,0,0,0);
    const start = new Date(c.start_date || c.lunch_start || c.dinner_start || todayStr);
    start.setHours(0,0,0,0);
    if (today < start) return 'not_started';
    
    const adjustedDates = getAdjustedEndDates(c);
    const hasActiveMeal = Object.values(adjustedDates).some(d => {
      d.setHours(0,0,0,0);
      return today <= d;
    });
    
    return hasActiveMeal ? 'active' : 'expired';
  }

  function remainingDays(c: ClientRow) {
    const perMeal = remainingDaysPerMeal(c);
    const activeValues = [perMeal.Lunch, perMeal.Dinner, perMeal.Breakfast].filter((v): v is number => v !== null);
    if (activeValues.length === 0) return 0;
    return Math.max(...activeValues);
  }

  function isExpiringSoon(c: ClientRow) {
    return isClientExpiringSoon(c, todayStr);
  }

  async function addClient() {
    setSaving(true); setError('');
    try {
      const selectedPkgs = packages.filter((p) => selectedPkgIds.includes(p.id));
      let subPayload: any = undefined;

      if (selectedPkgs.length > 1 && form.sub_start) {
        subPayload = {
          subscriptions: selectedPkgs.map((pkg) => ({
            type: pkg.name,
            amount: parseFloat(pkg.price),
            start_date: form.sub_start,
            end_date: calculateEndDate(form.sub_start, pkg.days || 26),
            subscribe_breakfast: pkg.meal_type?.includes('Breakfast') ?? false,
            subscribe_lunch: pkg.meal_type?.includes('Lunch') ?? false,
            subscribe_dinner: pkg.meal_type?.includes('Dinner') ?? false,
          })),
        };
      } else if (form.sub_amount && form.sub_start && form.sub_end) {
        subPayload = {
          subscription: {
            type: selectedPkgs[0]?.name || 'Monthly',
            amount: parseFloat(form.sub_amount),
            start_date: form.sub_start,
            end_date: form.sub_end,
            subscribe_breakfast: form.subscribe_breakfast,
            subscribe_lunch: form.subscribe_lunch,
            subscribe_dinner: form.subscribe_dinner,
          },
        };
      }

      const fullName = formatNameWithTitle(form.title, form.name);

      const res = await fetch('/api/admin/clients', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: fullName,
          phone_number: form.phone_number,
          location: form.location,
          pincode: form.pincode,
          gmap_link: form.gmap_link,
          password: form.password,
          delivery_note: form.delivery_note,
          ...subPayload,
          diet_preference: form.diet_preference,
          diet_schedule: form.diet_preference === 'Mix & Match' ? form.diet_schedule : {},
        }),
      });
      const data = await res.json();
      if (data.success) {
        setShowAddForm(false);
        setForm({
          title: '',
          name:'', phone_number:'', location:'', pincode:'', gmap_link:'', password:'', delivery_note:'',
          sub_amount:'', sub_start:'', sub_end:'',
          subscribe_breakfast: false,
          subscribe_lunch: true, subscribe_dinner: true,
          diet_preference: 'Veg',
          diet_schedule: defaultMixSchedule(),
        });
        invalidateCache('/api/admin/clients');
        invalidateCache('/api/admin/today');
        setSelectedPkgIds([]);
        void refreshCache('/api/admin/clients');
      } else {
        setError(data.error ?? 'Failed to add client');
      }
    } finally { setSaving(false); }
  }

  const [statusFilter, setStatusFilter] = useState<'all' | 'active_sub' | 'expired_sub' | 'expiring_soon' | 'deactivated'>('all');
  const [sortMode, setSortMode] = useState<'name' | 'validityAsc' | 'validityDesc'>('name');
  const [mealFilter, setMealFilter] = useState<'all' | 'breakfast' | 'lunch' | 'dinner'>('all');
  const [showTemplatesModal, setShowTemplatesModal] = useState(false);

  const filtered = clients.filter((c) => {
    const matchesSearch =
      c.name.toLowerCase().includes(search.toLowerCase()) ||
      c.location?.toLowerCase().includes(search.toLowerCase()) ||
      c.pincode?.toLowerCase().includes(search.toLowerCase());

    if (!matchesSearch) return false;

    if (mealFilter === 'breakfast' && c.subscribe_breakfast !== true) return false;
    if (mealFilter === 'lunch' && c.subscribe_lunch === false) return false;
    if (mealFilter === 'dinner' && c.subscribe_dinner === false) return false;

    const subStatus = getSubStatus(c);

    if (statusFilter === 'active_sub') {
      return c.is_active && subStatus === 'active';
    } else if (statusFilter === 'expired_sub') {
      return c.is_active && (subStatus === 'expired' || subStatus === 'not_started');
    } else if (statusFilter === 'expiring_soon') {
      return isExpiringSoon(c);
    } else if (statusFilter === 'deactivated') {
      return !c.is_active;
    } else {
      // 'all' - Show all active profiles
      return c.is_active;
    }
  });
  
  const sorted = [...filtered].sort((a, b) => {
    if (sortMode === 'name') {
      return a.name.localeCompare(b.name);
    } else {
      const remA = remainingDays(a);
      const remB = remainingDays(b);
      return sortMode === 'validityAsc' ? remA - remB : remB - remA;
    }
  });

  const allActiveCount = clients.filter((c) => c.is_active).length;
  const activeSubCount = clients.filter((c) => c.is_active && getSubStatus(c) === 'active').length;
  const expiredSubCount = clients.filter((c) => c.is_active && (getSubStatus(c) === 'expired' || getSubStatus(c) === 'not_started')).length;
  const deactivatedCount = clients.filter((c) => !c.is_active).length;
  const pendingOnboarding = onboardingReqs.filter((r) => r.status === 'pending');

  return (
    <div style={{ animation: 'fadeIn 0.3s ease' }}>
      {pendingOnboarding.length > 0 && (
        <div style={{
          background: '#FFFBEB',
          border: '1.5px solid #FCD34D',
          borderRadius: 16,
          padding: 16,
          marginBottom: 18,
        }}>
          <div style={{ fontSize: 13, fontWeight: 800, color: '#92400E', marginBottom: 10 }}>
            📋 Pending Customer Onboarding Requests ({pendingOnboarding.length})
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {pendingOnboarding.map((req) => (
              <div
                key={req.id}
                style={{
                  background: 'white',
                  border: '1px solid #FDE68A',
                  borderRadius: 12,
                  padding: '12px 14px',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 12,
                }}
              >
                <div style={{ fontSize: 12.5, lineHeight: 1.55, flex: '1 1 300px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span style={{ fontWeight: 800, fontSize: 14.5, color: 'var(--color-text)' }}>
                      {req.name} · 📞 {req.phone_number}
                    </span>
                    {req.gmap_link ? (
                      <a
                        href={req.gmap_link}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{
                          padding: '2px 8px', borderRadius: 999, background: extractCoordsFromLink(req.gmap_link) ? '#DCFCE7' : '#FFFBEB', color: extractCoordsFromLink(req.gmap_link) ? '#166534' : '#92400E',
                          border: '1px solid #D1D5DB', fontSize: 11, fontWeight: 700, textDecoration: 'none',
                        }}
                      >
                        {extractCoordsFromLink(req.gmap_link) ? '🗺️ Map pin (Open)' : '🗺️ Map link · check pin'}
                      </a>
                    ) : (
                      <span style={{
                        padding: '2px 8px', borderRadius: 999, background: '#FEE2E2', color: '#991B1B',
                        border: '1px solid #FCA5A5', fontSize: 11, fontWeight: 700,
                      }}>
                        ✕ No Map Link
                      </span>
                    )}
                  </div>
                  <div style={{ color: 'var(--color-text-muted)', marginTop: 2 }}>
                    📍 {[req.address_line, req.location].filter(Boolean).join(', ')} ({req.pincode})
                  </div>
                  <div style={{ marginTop: 2, display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    <span>
                      <strong>Package:</strong> {req.package_name || 'Custom Plan'}
                      {req.estimated_amount != null ? ` (₹${Number(req.estimated_amount).toLocaleString('en-IN')})` : ''}
                      {Number(req.delivery_charge || 0) > 0 ? ` + ₹${Number(req.delivery_charge)} del.` : ''}
                    </span>
                    {req.preferred_start_date && (
                      <span>· <strong>Start:</strong> {new Date(req.preferred_start_date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</span>
                    )}
                  </div>
                  <div>
                    <strong>Meals:</strong> {describeMeals(req)} · <strong>Diet:</strong> {req.diet_preference}
                    {req.diet_preference === 'Mix & Match' && req.diet_schedule && (
                      <span style={{ color: 'var(--color-text-muted)', marginLeft: 6 }}>
                        ({['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
                          .map((d) => `${d.slice(0, 3)}: ${(req.diet_schedule as Record<string, string>)[d] === 'Non-Veg' ? 'NV' : 'Veg'}`)
                          .join(', ')})
                      </span>
                    )}
                  </div>
                  {req.delivery_note && (
                    <div style={{ fontStyle: 'italic', color: '#92400E' }}>📝 &quot;{req.delivery_note}&quot;</div>
                  )}
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <Button
                    size="sm"
                    loading={reviewingOnb === req.id}
                    onClick={() => openReviewOnboarding(req)}
                  >
                    👁️ View, Edit &amp; Activate
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={reviewingOnb === req.id}
                    onClick={() => handleOnboardingAction(req.id, 'reject')}
                    style={{ color: '#B91C1C', borderColor: '#FECACA' }}
                  >
                    ✕ Reject
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 20, flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h1 style={{ fontSize: 22, fontWeight: 900, color: 'var(--color-text)', fontFamily: 'Georgia, serif', margin: 0 }}>Clients</h1>
          <p style={{ fontSize: 12, color: 'var(--color-text-light)', margin: '2px 0 0' }}>{activeSubCount} active / {allActiveCount} total active</p>
        </div>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <Button size="sm" variant="ghost" onClick={() => setShowTemplatesModal(true)}>
            💬 WhatsApp Templates
          </Button>
          <a
            href={`/api/admin/clients/export?status=${statusFilter}&meal=${mealFilter}&search=${encodeURIComponent(search)}`}
            download
            style={{
              padding: '9px 16px',
              background: '#F0FDF4',
              color: '#166534',
              border: '1.5px solid #BBF7D0',
              borderRadius: 10,
              fontSize: 12,
              fontWeight: 700,
              textDecoration: 'none',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              fontFamily: 'Outfit, sans-serif',
              cursor: 'pointer',
              transition: 'all 0.15s ease',
            }}
          >
            📥 Export Excel
          </a>
          <Button onClick={() => setShowAddForm((p) => !p)}>
            {showAddForm ? '✕ Cancel' : '+ Add Client'}
          </Button>
        </div>
      </div>

      {/* Add Client Form */}
      {showAddForm && (
        <div style={{
          background: 'white', border: '1.5px solid #A8D4A8',
          borderRadius: 20, padding: 20, marginBottom: 20,
          animation: 'slideUp 0.25s ease',
        }}>
          <h3 style={{ fontSize: 14, fontWeight: 800, color: 'var(--color-primary)', margin: '0 0 16px' }}>Register New Client</h3>
          {error && <div style={errorStyle}>{error}</div>}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
            {[
              { label: 'Full Name *', key: 'name', placeholder: 'Enter full name' },
              { label: 'Phone Number *', key: 'phone_number', placeholder: 'e.g. 90000 00000' },
              { label: 'Location / Area', key: 'location', placeholder: 'e.g. Anna Nagar' },
              { label: 'Password *', key: 'password', placeholder: 'Initial password' },
              { label: 'Delivery Note', key: 'delivery_note', placeholder: 'e.g. Gate 2, ring bell' },
            ].map(({ label, key, placeholder }) => (
              <div key={key} style={key === 'delivery_note' ? { gridColumn: '1 / -1' } : undefined}>
                <label style={fieldLabel}>{label}</label>
                {key === 'name' ? (
                  <NameTitleInput
                    title={form.title}
                    name={form.name}
                    onTitleChange={(title) => setForm((f) => ({ ...f, title }))}
                    onNameChange={(name) => setForm((f) => ({ ...f, name }))}
                    placeholder={placeholder}
                    inputStyle={inputSm}
                  />
                ) : (
                  <input
                    placeholder={placeholder}
                    value={(form as any)[key]}
                    onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))}
                    style={inputSm}
                  />
                )}
              </div>
            ))}
            <div style={{ gridColumn: '1 / -1' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <div>
                  <label style={fieldLabel}>Location / Area *</label>
                  <input placeholder="e.g. Anna Nagar" value={form.location} onChange={(e) => setForm(f => ({ ...f, location: e.target.value }))} style={inputSm} />
                </div>
                <div>
                  <label style={fieldLabel}>Pincode *</label>
                  <input placeholder="e.g. 600040" value={form.pincode} onChange={(e) => setForm(f => ({ ...f, pincode: e.target.value }))} style={inputSm} required />
                </div>
              </div>
              <div style={{ marginTop: 12 }}>
                <label style={fieldLabel}>Google Maps Pin *</label>
                <input placeholder="e.g. https://maps.app.goo.gl/..." value={form.gmap_link} onChange={(e) => setForm(f => ({ ...f, gmap_link: e.target.value }))} style={inputSm} />
                <MapPickerToggle
                  gmapLink={form.gmap_link}
                  areaHint={[form.location, form.pincode].filter(Boolean).join(' ')}
                  onSelectLink={(link) => setForm((f) => ({ ...f, gmap_link: link }))}
                />
              </div>
            </div>
            <div style={{ gridColumn: '1 / -1', marginTop: 8 }}>
              <label style={fieldLabel}>Diet Preference</label>
              <DietSchedulePicker
                dietPreference={form.diet_preference}
                dietSchedule={form.diet_schedule}
                onChangePreference={(pref) => setForm((f) => ({ ...f, diet_preference: pref }))}
                onChangeSchedule={(sched) => setForm((f) => ({ ...f, diet_schedule: sched }))}
              />
            </div>
          </div>

          {/* Subscription */}
          <div style={{ background: 'var(--color-primary-light)', borderRadius: 14, padding: 14, marginTop: 14 }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--color-primary)', textTransform: 'uppercase', marginBottom: 10 }}>Subscription Details</div>
            
            {/* Package Selector */}
            <div style={{ marginBottom: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <label style={fieldLabel}>Select Predefined Package (Lunch & Dinner can both be selected)</label>
                {selectedPkgIds.length > 0 && (
                  <button
                    type="button"
                    onClick={handleSelectCustom}
                    style={{ background: 'none', border: 'none', color: 'var(--color-text-light)', fontSize: 11, cursor: 'pointer', textDecoration: 'underline' }}
                  >
                    Clear Selection
                  </button>
                )}
              </div>
              <div style={{ display: 'flex', gap: 8, overflowX: 'auto', paddingBottom: 6 }}>
                <button
                  type="button"
                  onClick={handleSelectCustom}
                  style={{
                    padding: '8px 12px', background: selectedPkgIds.length === 0 ? 'var(--color-primary)' : 'white',
                    color: selectedPkgIds.length === 0 ? 'white' : 'var(--color-text-muted)',
                    border: `1.5px solid ${selectedPkgIds.length === 0 ? 'var(--color-primary)' : 'var(--color-border)'}`,
                    borderRadius: 10, fontSize: 11, fontWeight: 700, cursor: 'pointer', whiteSpace: 'nowrap',
                    fontFamily: 'Outfit, sans-serif',
                  }}
                >
                  ⚙️ Custom Plan
                </button>
                {packages.map((pkg) => {
                  const isSel = selectedPkgIds.includes(pkg.id);
                  return (
                    <button
                      key={pkg.id}
                      type="button"
                      onClick={() => handleTogglePackage(pkg)}
                      style={{
                        padding: '8px 12px', background: isSel ? 'var(--color-primary)' : 'white',
                        color: isSel ? 'white' : 'var(--color-text-muted)',
                        border: `1.5px solid ${isSel ? 'var(--color-primary)' : 'var(--color-border)'}`,
                        borderRadius: 10, fontSize: 11, fontWeight: 700, cursor: 'pointer', whiteSpace: 'nowrap',
                        fontFamily: 'Outfit, sans-serif',
                        display: 'inline-flex', alignItems: 'center', gap: 4,
                      }}
                    >
                      {isSel && <span>✓</span>}
                      {pkg.name} ({pkg.days}d • ₹{pkg.price})
                    </button>
                  );
                })}
              </div>
              {selectedPkgIds.length > 0 && (
                <div style={{ fontSize: 11, color: 'var(--color-primary)', fontWeight: 700, marginTop: 4 }}>
                  Selected: {packages.filter(p => selectedPkgIds.includes(p.id)).map(p => `${p.name} (₹${p.price})`).join(' + ')}
                </div>
              )}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 10 }}>
              <div>
                <label style={fieldLabel}>Amount (₹)</label>
                <input
                  type="number"
                  placeholder="2500"
                  disabled={selectedPkgIds.length > 0}
                  value={form.sub_amount}
                  onChange={(e) => setForm((f) => ({ ...f, sub_amount: e.target.value }))}
                  style={inputSm}
                />
              </div>
              <div>
                <label style={fieldLabel}>Start Date</label>
                <input
                  type="date"
                  value={form.sub_start}
                  onChange={(e) => handleStartDateChange(e.target.value)}
                  style={inputSm}
                />
              </div>
              <div>
                <label style={fieldLabel}>End Date</label>
                <input
                  type="date"
                  disabled={selectedPkgIds.length > 0}
                  value={form.sub_end}
                  onChange={(e) => setForm((f) => ({ ...f, sub_end: e.target.value }))}
                  style={inputSm}
                />
              </div>
            </div>
            {form.sub_start && form.sub_end && (
              <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--color-primary)', marginTop: 8 }}>
                {countServiceDays(new Date(form.sub_start), new Date(form.sub_end))} service days
              </div>
            )}

            {/* Checkboxes for meal subscription */}
            {selectedPkgIds.length === 0 && (
              <div style={{ display: 'flex', gap: 16, marginTop: 12, flexWrap: 'wrap' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600, color: 'var(--color-text)', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={form.subscribe_breakfast}
                  onChange={(e) => setForm((f) => ({ ...f, subscribe_breakfast: e.target.checked }))}
                />
                Subscribe Breakfast 🍳
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600, color: 'var(--color-text)', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={form.subscribe_lunch}
                  onChange={(e) => setForm((f) => ({ ...f, subscribe_lunch: e.target.checked }))}
                />
                Subscribe Lunch 🍱
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600, color: 'var(--color-text)', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={form.subscribe_dinner}
                  onChange={(e) => setForm((f) => ({ ...f, subscribe_dinner: e.target.checked }))}
                />
                Subscribe Dinner 🌙
              </label>
            </div>
            )}
          </div>

          <div className="mobile-sticky-actions" style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
            <Button variant="ghost" onClick={() => setShowAddForm(false)}>Cancel</Button>
            <Button loading={saving} onClick={addClient}>Register Client</Button>
          </div>
        </div>
      )}

      <div style={{ display: 'flex', gap: 12, marginBottom: 16, flexWrap: 'wrap', alignItems: 'center' }}>
        <input
          placeholder="🔍 Search by name, location or pincode…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{ ...inputSm, flex: '1 1 200px' }}
        />
        <select 
          value={mealFilter}
          onChange={(e) => setMealFilter(e.target.value as any)}
          style={{ ...inputSm, cursor: 'pointer', background: 'white', flexShrink: 0 }}
        >
            <option value="all">All Meals</option>
            <option value="breakfast">Breakfast</option>
            <option value="lunch">Lunch</option>
            <option value="dinner">Dinner</option>
          </select>
        <select 
          value={sortMode}
          onChange={(e) => setSortMode(e.target.value as any)}
          style={{ ...inputSm, cursor: 'pointer', background: 'white', flexShrink: 0 }}
        >
            <option value="name">Sort: Name</option>
            <option value="validityAsc">Sort: Expiring First</option>
            <option value="validityDesc">Sort: Most Days Left</option>
          </select>
        <div style={{ display: 'flex', border: '1.5px solid var(--color-border)', borderRadius: 10, overflow: 'hidden', background: 'white', flexShrink: 0 }}>
            <button
              onClick={() => handleSetViewMode('grid')}
            style={{
              padding: '0 14px',
              border: 'none',
              background: viewMode === 'grid' ? 'var(--color-primary-light)' : 'white',
              color: viewMode === 'grid' ? 'var(--color-primary)' : 'var(--color-text-muted)',
              fontWeight: 700,
              fontSize: 12,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              fontFamily: 'Outfit, sans-serif',
              transition: 'all 0.15s ease',
            }}
          >
            🎴 Cards
          </button>
          <button
            onClick={() => handleSetViewMode('list')}
            style={{
              padding: '0 14px',
              border: 'none',
              background: viewMode === 'list' ? 'var(--color-primary-light)' : 'white',
              color: viewMode === 'list' ? 'var(--color-primary)' : 'var(--color-text-muted)',
              fontWeight: 700,
              fontSize: 12,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              borderLeft: '1.5px solid var(--color-border)',
              gap: 6,
              fontFamily: 'Outfit, sans-serif',
              transition: 'all 0.15s ease',
            }}
          >
            📝 List
          </button>
        </div>
      </div>

      {/* Filter Tabs */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 16, overflowX: 'auto', paddingBottom: 6 }}>
        {[
          { id: 'all', label: 'All Active Profiles', count: allActiveCount, icon: '👥' },
          { id: 'active_sub', label: 'Active Subscriptions', count: activeSubCount, icon: '🟢' },
          { id: 'expired_sub', label: 'Expired/No Sub', count: expiredSubCount, icon: '🔴' },
          { id: 'expiring_soon', label: `Expiring Soon (≤${EXPIRING_SOON_DAYS} days)`, count: clients.filter(isExpiringSoon).length, icon: '⏳' },
          { id: 'deactivated', label: 'Deactivated', count: deactivatedCount, icon: '🚫' },
        ].map((tab) => {
          const isSel = statusFilter === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setStatusFilter(tab.id as any)}
              style={{
                padding: '8px 14px',
                background: isSel ? 'var(--color-primary)' : 'white',
                color: isSel ? 'white' : 'var(--color-text-muted)',
                border: `1.5px solid ${isSel ? 'var(--color-primary)' : 'var(--color-border)'}`,
                borderRadius: 10,
                fontSize: 11,
                fontWeight: 700,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                fontFamily: 'Outfit, sans-serif',
                whiteSpace: 'nowrap',
                transition: 'all 0.15s ease',
              }}
            >
              <span>{tab.icon}</span>
              {tab.label} ({tab.count})
            </button>
          );
        })}
      </div>

      {/* Client cards / List view */}
      {loadError && (
        <div role="alert">
          {loadError} <button type="button" onClick={() => void refreshCache('/api/admin/clients')}>Retry</button>
        </div>
      )}
      {loading ? (
        <div style={{ textAlign: 'center', padding: 40, color: 'var(--color-text-light)' }}>Loading…</div>
      ) : viewMode === 'list' ? (
        <div style={{ background: 'white', border: '1.5px solid var(--color-border)', borderRadius: 16, overflow: 'hidden' }}>
          <style>{`
            .table-row-hover:hover {
              background-color: var(--color-bg) !important;
            }
          `}</style>
          <div role="region" aria-label="Clients list" tabIndex={0} style={{ overflowX: 'auto' }}>
            <table className="clients-table" style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
              <thead>
                <tr style={{ background: 'var(--color-bg)', borderBottom: '1.5px solid var(--color-border)' }}>
                  <th style={{ ...thStyle, width: 50 }}>S.No</th>
                  <th style={thStyle}>Client Details</th>
                  <th style={thStyle}>Location</th>
                  <th style={thStyle}>Pincode</th>
                  <th style={thStyle}>Plan & Meals</th>
                  <th style={thStyle}>Payment</th>
                  <th style={thStyle}>Status</th>
                  <th style={thStyle}>Validity</th>
                  <th style={{ ...thStyle, textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {sorted.map((c, index) => {
                  const status = getSubStatus(c);
                  const rem = remainingDays(c);
                  const mealRem = remainingDaysPerMeal(c);
                  const isExpired = status === 'expired';
                  const adjustedDates = getAdjustedEndDates(c);
                  let maxEndDate: Date | null = null;
                  for (const d of Object.values(adjustedDates)) {
                    if (!maxEndDate || d > maxEndDate) maxEndDate = d;
                  }
                  
                  const meals = [
                    c.subscribe_breakfast === true ? 'Breakfast 🍳' : null,
                    c.subscribe_lunch !== false ? 'Lunch 🍱' : null,
                    c.subscribe_dinner !== false ? 'Dinner 🌙' : null,
                  ].filter(Boolean);

                  return (
                    <tr key={c.id} style={{ borderBottom: '1px solid var(--color-border)', transition: 'background 0.15s ease' }} className="table-row-hover">
                      <td style={{ ...tdStyle, fontWeight: 700, color: 'var(--color-text-muted)', fontSize: 13, width: 50 }}>
                        {index + 1}
                      </td>
                      <td style={tdStyle}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <div style={{ fontWeight: 800, color: 'var(--color-text)', fontSize: 14 }}>{c.name}</div>
                          <span style={{ fontSize: 10 }} title={c.diet_preference || 'Veg'}>
                            {c.diet_preference === 'Non-Veg' ? '🔴' : c.diet_preference === 'Mix & Match' ? '🟢🔴' : '🟢'}
                          </span>
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--color-text-muted)', marginTop: 2, whiteSpace: 'nowrap' }}>📞 {c.phone_number || '—'}</div>
                      </td>
                      <td style={{ ...tdStyle, color: 'var(--color-text-muted)', fontSize: 13 }}>
                        {c.location || '—'}
                      </td>
                      <td style={{ ...tdStyle, color: 'var(--color-text-muted)', fontSize: 13 }}>
                        {c.pincode || '—'}
                      </td>
                      <td style={tdStyle}>
                        <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--color-text)' }}>
                          {c.sub_amount ? `₹${Number(c.sub_amount).toLocaleString('en-IN')}` : '—'}
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--color-text-light)', marginTop: 2 }}>
                          {meals.length ? meals.map(meal => <div key={meal}>{meal}</div>) : 'None'}
                        </div>
                      </td>
                      <td style={tdStyle}>
                        {c.payment_id ? (
                          <button
                            type="button"
                            onClick={() =>
                              setActivePaymentModal({
                                clientName: c.name,
                                payment: {
                                  id: c.payment_id!,
                                  month: c.payment_month || new Date().getMonth() + 1,
                                  year: c.payment_year || new Date().getFullYear(),
                                  amount: c.payment_amount ?? c.sub_amount ?? 0,
                                  paid_amount: c.payment_paid_amount ?? 0,
                                  paid_amount_unverified: c.payment_paid_amount_unverified,
                                  status: (c.payment_status === 'paid' ? 'paid' : 'unpaid'),
                                  payment_method: c.payment_method,
                                  payment_reference: c.payment_reference,
                                  payment_notes: c.payment_notes,
                                  has_proof: c.has_proof,
                                },
                              })
                            }
                            style={{
                              padding: '4px 8px',
                              borderRadius: 6,
                              fontSize: 11,
                              fontWeight: 700,
                              cursor: 'pointer',
                              border: 'none',
                              background: c.payment_paid_amount_unverified ? '#FEF3C7' : c.payment_status === 'paid' ? '#DCFCE7' : '#FEE2E2',
                              color: c.payment_paid_amount_unverified ? '#92400E' : c.payment_status === 'paid' ? '#166534' : '#991B1B',
                              display: 'flex',
                              alignItems: 'center',
                              gap: 4,
                            }}
                          >
                            {c.payment_paid_amount_unverified ? 'Review payment' : c.payment_status === 'paid' ? (c.has_proof ? 'Paid ✓ 📎' : 'Paid ✓') : Number(c.payment_paid_amount || 0) > 0 ? 'Part paid' : 'Unpaid ✕'}
                          </button>
                        ) : (
                          <span style={{ fontSize: 11, color: 'var(--color-text-light)' }}>—</span>
                        )}
                      </td>
                      <td style={tdStyle}>
                        <Badge variant={status === 'active' ? 'active' : status === 'not_started' ? 'not_started' : 'expired'}>
                          {status === 'active' ? 'Active' : status === 'not_started' ? 'Not Started' : 'Expired'}
                        </Badge>
                      </td>
                      <td style={tdStyle}>
                        {isExpired ? (
                          <div style={{ fontSize: 11, color: 'var(--color-error)', fontWeight: 600 }}>
                            {maxEndDate ? `Ended ${maxEndDate.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}` : 'No sub'}
                          </div>
                        ) : (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                            {mealRem.Lunch !== null && (
                              <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--color-primary)', display: 'flex', alignItems: 'center', gap: 4 }}>
                                <span>🍱 Lunch:</span>
                                <span style={{ color: mealRem.Lunch <= EXPIRING_SOON_DAYS ? '#DC2626' : 'var(--color-primary)' }}>
                                  {mealRem.Lunch} {mealRem.Lunch === 1 ? 'day' : 'days'} left
                                </span>
                              </div>
                            )}
                            {mealRem.Dinner !== null && (
                              <div style={{ fontSize: 12, fontWeight: 700, color: '#7C3AED', display: 'flex', alignItems: 'center', gap: 4 }}>
                                <span>🌙 Dinner:</span>
                                <span style={{ color: mealRem.Dinner <= EXPIRING_SOON_DAYS ? '#DC2626' : '#7C3AED' }}>
                                  {mealRem.Dinner} {mealRem.Dinner === 1 ? 'day' : 'days'} left
                                </span>
                              </div>
                            )}
                            {mealRem.Breakfast !== null && (
                              <div style={{ fontSize: 12, fontWeight: 700, color: '#D97706', display: 'flex', alignItems: 'center', gap: 4 }}>
                                <span>🍳 Breakfast:</span>
                                <span style={{ color: mealRem.Breakfast <= EXPIRING_SOON_DAYS ? '#DC2626' : '#D97706' }}>
                                  {mealRem.Breakfast} {mealRem.Breakfast === 1 ? 'day' : 'days'} left
                                </span>
                              </div>
                            )}
                            <div style={{ fontSize: 10, color: 'var(--color-text-light)', marginTop: 2 }}>
                              Ends {maxEndDate ? maxEndDate.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'}
                            </div>
                          </div>
                        )}
                      </td>
                      <td style={{ ...tdStyle, textAlign: 'right' }}>
                        <div style={{ display: 'inline-flex', flexDirection: 'column', gap: 6, alignItems: 'flex-end' }}>
                          <WhatsAppReminderButton
                            phone={c.phone_number}
                            label="Remind"
                            reminder={{
                              name: c.name,
                              mealType: 'All',
                              daysLeft: isExpired ? undefined : rem,
                              endDate: maxEndDate ? maxEndDate.toISOString().slice(0, 10) : c.end_date,
                              isExpired,
                            }}
                          />
                          <Link
                            href={`/admin/clients/${c.id}`}
                            style={{
                              padding: '6px 12px',
                              background: 'var(--color-primary-light)',
                              color: 'var(--color-primary)',
                              borderRadius: 8,
                              fontWeight: 700,
                              fontSize: 11,
                              textDecoration: 'none',
                              display: 'inline-block',
                              fontFamily: 'Outfit, sans-serif',
                              transition: 'all 0.15s ease',
                            }}
                          >
                            Manage Client →
                          </Link>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 12 }}>
          {sorted.map((c) => {
            const status = getSubStatus(c);
            const rem = remainingDays(c);
            const mealRem = remainingDaysPerMeal(c);
            const isExpired = status === 'expired';
            const adjustedDates = getAdjustedEndDates(c);
            let maxEndDate: Date | null = null;
            for (const d of Object.values(adjustedDates)) {
              if (!maxEndDate || d > maxEndDate) maxEndDate = d;
            }

            const meals = [
              c.subscribe_breakfast === true ? 'Breakfast 🍳' : null,
              c.subscribe_lunch !== false ? 'Lunch 🍱' : null,
              c.subscribe_dinner !== false ? 'Dinner 🌙' : null,
            ].filter(Boolean).join(' + ') || 'None';

            return (
              <div key={c.id} style={{
                background: 'white',
                border: `1.5px solid ${isExpired ? '#FECACA' : 'var(--color-border)'}`,
                borderRadius: 16, padding: 16, position: 'relative',
                overflow: 'hidden',
              }}>
                {/* Top stripe */}
                <div style={{
                  position: 'absolute', top: 0, left: 0, right: 0,
                  height: 3,
                  background: isExpired ? 'var(--color-error)' : 'var(--color-primary)',
                  borderRadius: '16px 16px 0 0',
                }} />
                <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: 10 }}>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <div style={{ fontSize: 15, fontWeight: 800, color: 'var(--color-text)' }}>{c.name}</div>
                      <span style={{ fontSize: 10 }} title={c.diet_preference || 'Veg'}>
                        {c.diet_preference === 'Non-Veg' ? '🔴' : c.diet_preference === 'Mix & Match' ? '🟢🔴' : '🟢'}
                      </span>
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--color-text-light)' }}>📞 {c.phone_number || '—'}</div>
                    <div style={{ fontSize: 11, color: 'var(--color-text-light)', marginTop: 2 }}>📍 {c.location || '—'}</div>
                  </div>
                  <Badge variant={status === 'active' ? 'active' : status === 'not_started' ? 'not_started' : 'expired'}>
                    {status === 'active' ? 'Active' : status === 'not_started' ? 'Not Started' : 'Expired'}
                  </Badge>
                </div>

                {isExpired ? (
                  <div style={{ background: '#FEF2F2', borderRadius: 10, padding: '8px 12px', fontSize: 11, color: '#DC2626', fontWeight: 600 }}>
                    {maxEndDate ? `Subscription ended ${maxEndDate.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}` : 'No active subscription'}
                  </div>
                ) : (
                  <div style={{ background: 'var(--color-bg)', borderRadius: 10, padding: '8px 12px', fontSize: 11 }}>
                    {[
                      { label: 'Subscription', value: c.sub_amount ? `₹${Number(c.sub_amount).toLocaleString('en-IN')} / month` : '—' },
                      { label: 'Subscribed Meals', value: meals },
                      { label: 'Expires',       value: maxEndDate ? maxEndDate.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—' },
                    ].map(({ label, value }) => (
                      <div key={label} style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 3 }}>
                        <span style={{ color: 'var(--color-text-light)' }}>{label}</span>
                        <span style={{ fontWeight: 700, color: 'var(--color-text)' }}>{value}</span>
                      </div>
                    ))}
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginTop: 4, paddingTop: 4, borderTop: '1px dashed var(--color-border)' }}>
                      <span style={{ color: 'var(--color-text-light)' }}>Days left</span>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 2, alignItems: 'flex-end' }}>
                        {mealRem.Lunch !== null && (
                          <span style={{ fontWeight: 700, color: mealRem.Lunch <= EXPIRING_SOON_DAYS ? '#DC2626' : 'var(--color-primary)', fontSize: 11 }}>
                            🍱 Lunch: {mealRem.Lunch}d left
                          </span>
                        )}
                        {mealRem.Dinner !== null && (
                          <span style={{ fontWeight: 700, color: mealRem.Dinner <= EXPIRING_SOON_DAYS ? '#DC2626' : '#7C3AED', fontSize: 11 }}>
                            🌙 Dinner: {mealRem.Dinner}d left
                          </span>
                        )}
                        {mealRem.Breakfast !== null && (
                          <span style={{ fontWeight: 700, color: mealRem.Breakfast <= EXPIRING_SOON_DAYS ? '#DC2626' : '#D97706', fontSize: 11 }}>
                            🍳 Breakfast: {mealRem.Breakfast}d left
                          </span>
                        )}
                        {mealRem.Lunch === null && mealRem.Dinner === null && mealRem.Breakfast === null && (
                          <span style={{ fontWeight: 700, color: 'var(--color-primary)', fontSize: 11 }}>
                            {rem} days
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                <div style={{ marginTop: 12, display: 'flex', gap: 8, alignItems: 'center' }}>
                  <WhatsAppReminderButton
                    phone={c.phone_number}
                    label="Remind"
                    reminder={{
                      name: c.name,
                      mealType: 'All',
                      daysLeft: isExpired ? undefined : rem,
                      endDate: maxEndDate ? maxEndDate.toISOString().slice(0, 10) : c.end_date,
                      isExpired,
                    }}
                  />
                  <Link
                    href={`/admin/clients/${c.id}`}
                    style={{
                      flex: 1,
                      display: 'block',
                      textAlign: 'center',
                      padding: '8px 10px',
                      background: 'var(--color-primary-light)',
                      color: 'var(--color-primary)',
                      borderRadius: 8,
                      fontWeight: 700,
                      fontSize: 11,
                      textDecoration: 'none',
                      fontFamily: 'Outfit, sans-serif',
                      transition: 'all 0.15s ease',
                    }}
                  >
                    Manage Client →
                  </Link>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {filtered.length === 0 && !loading && (
        <div style={{ textAlign: 'center', padding: '40px 0', color: 'var(--color-text-light)', fontSize: 14 }}>
          No clients found.
        </div>
      )}

      <PaymentProofModal
        open={!!activePaymentModal}
        payment={activePaymentModal?.payment || null}
        clientName={activePaymentModal?.clientName || ''}
        onClose={() => setActivePaymentModal(null)}
        onSaved={() => {
          invalidateCache('/api/admin/clients');
          void refreshCache('/api/admin/clients');
        }}
      />

      <WhatsAppTemplatesModal
        open={showTemplatesModal}
        onClose={() => setShowTemplatesModal(false)}
      />

      {/* View, Edit & Activate Onboarding Request Modal */}
      <Modal
        open={selectedOnb !== null}
        onClose={() => !reviewingOnb && setSelectedOnb(null)}
        maxWidth={600}
      >
        {selectedOnb && (
          <div style={{ maxHeight: '80vh', overflowY: 'auto', paddingRight: 4 }}>
            <h3 style={{ fontSize: 18, fontWeight: 800, margin: '0 0 4px', color: 'var(--color-text)' }}>
              👁️ View, Edit &amp; Activate — {selectedOnb.name}
            </h3>
            <p style={{ fontSize: 12, color: 'var(--color-text-muted)', margin: '0 0 14px' }}>
              Review submitted package, map location, and dates before activating subscription.
            </p>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 10, marginBottom: 12 }}>
              <div>
                <label style={fieldLabel}>Name</label>
                <NameTitleInput
                  title={onbEdit.title}
                  name={onbEdit.name}
                  onTitleChange={(title) => setOnbEdit((f) => ({ ...f, title }))}
                  onNameChange={(name) => setOnbEdit((f) => ({ ...f, name }))}
                  inputStyle={inputSm}
                />
              </div>
              <div>
                <label style={fieldLabel}>Phone / Username</label>
                <input value={onbEdit.phone_number} onChange={(e) => setOnbEdit(f => ({ ...f, phone_number: e.target.value }))} style={inputSm} />
              </div>
              <div>
                <label style={fieldLabel}>Address / Area</label>
                <input value={onbEdit.location} onChange={(e) => setOnbEdit(f => ({ ...f, location: e.target.value }))} style={inputSm} />
              </div>
              <div>
                <label style={fieldLabel}>Pincode</label>
                <input value={onbEdit.pincode} onChange={(e) => setOnbEdit(f => ({ ...f, pincode: e.target.value }))} style={inputSm} />
              </div>
              <div>
                <label style={fieldLabel}>Portal Password (Default: last 6 digits)</label>
                <input value={onbEdit.password} placeholder={onbEdit.phone_number.slice(-6) || '123456'} onChange={(e) => setOnbEdit(f => ({ ...f, password: e.target.value }))} style={inputSm} />
              </div>
              <div style={{ gridColumn: '1 / -1' }}>
                <label style={fieldLabel}>
                  Google Maps Pin * {onbEdit.gmap_link ? '· check location' : '(Missing)'}
                </label>
                <input value={onbEdit.gmap_link} onChange={(e) => setOnbEdit(f => ({ ...f, gmap_link: e.target.value }))} style={inputSm} />
                <MapPickerToggle
                  gmapLink={onbEdit.gmap_link}
                  areaHint={[onbEdit.location, onbEdit.pincode].filter(Boolean).join(' ')}
                  onSelectLink={(link) => setOnbEdit((f) => ({ ...f, gmap_link: link }))}
                />
              </div>
            </div>

            <div style={{ marginBottom: 12 }}>
              <label style={fieldLabel}>Delivery Note</label>
              <input value={onbEdit.delivery_note} onChange={(e) => setOnbEdit(f => ({ ...f, delivery_note: e.target.value }))} style={inputSm} />
            </div>

            <div style={{ marginBottom: 12 }}>
              <label style={fieldLabel}>Food Preference &amp; Weekday Schedule</label>
              <DietSchedulePicker
                dietPreference={onbEdit.diet_preference}
                dietSchedule={onbEdit.diet_schedule}
                onChangePreference={(pref) => setOnbEdit(f => ({ ...f, diet_preference: pref }))}
                onChangeSchedule={(sched) => setOnbEdit(f => ({ ...f, diet_schedule: sched }))}
              />
            </div>

            <div style={{ marginBottom: 12 }}>
              <label style={fieldLabel}>Meals &amp; Box Quantities</label>
              <p style={{ fontSize: 12, margin: '4px 0 10px' }}>Check the total price manually. Quantities do not change it automatically.</p>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                {(['Breakfast', 'Lunch', 'Dinner'] as const).map((m) => {
                  const checked = onbEdit.meal_types.includes(m);
                  const qtyKey = m === 'Breakfast' ? 'breakfast_qty' : m === 'Lunch' ? 'lunch_qty' : 'dinner_qty';
                  return (
                    <div key={m} style={{
                      display: 'flex', alignItems: 'center', gap: 6, padding: '6px 10px',
                      borderRadius: 10, border: '1px solid var(--color-border)',
                      background: checked ? '#F0FDF4' : '#F8FAFC', fontSize: 12.5, fontWeight: 700,
                    }}>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          setOnbEdit(f => ({
                            ...f,
                            meal_types: e.target.checked ? [...f.meal_types, m] : f.meal_types.filter(x => x !== m),
                          }));
                        }}
                      />
                      <span>{m}</span>
                      {checked && (
                        <QuantityStepper
                          ariaLabel={`${m} boxes`}
                          value={onbEdit[qtyKey]}
                          onChange={(v) => setOnbEdit((f) => ({ ...f, [qtyKey]: v }))}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 10, marginBottom: 16 }}>
              <div>
                <label style={fieldLabel}>Package Name</label>
                <input value={onbEdit.package_name} onChange={(e) => setOnbEdit(f => ({ ...f, package_name: e.target.value }))} style={inputSm} />
              </div>
              <div>
                <label style={fieldLabel}>Total for all boxes (₹)</label>
                <input type="number" value={onbEdit.amount} onChange={(e) => setOnbEdit(f => ({ ...f, amount: e.target.value }))} style={inputSm} />
              </div>
              <div>
                <label style={fieldLabel}>Start Date</label>
                <input type="date" value={onbEdit.start_date} onChange={(e) => setOnbEdit(f => ({ ...f, start_date: e.target.value }))} style={inputSm} />
              </div>
              <div>
                <label style={fieldLabel}>End Date</label>
                <input type="date" value={onbEdit.end_date} onChange={(e) => setOnbEdit(f => ({ ...f, end_date: e.target.value }))} style={inputSm} />
              </div>
            </div>

            <div className="price-review">
              <strong>{onbEdit.meal_types.map(meal => `${meal} ×${meal === 'Breakfast' ? onbEdit.breakfast_qty : meal === 'Lunch' ? onbEdit.lunch_qty : onbEdit.dinner_qty}`).join(' · ')}</strong>
              <div>Entered total ₹{Number(onbEdit.amount || 0).toLocaleString('en-IN')} · {onbEdit.location !== [selectedOnb.address_line, selectedOnb.location].filter(Boolean).join(', ') || onbEdit.pincode !== (selectedOnb.pincode || '') ? 'Delivery fee needs review after address change' : selectedOnb.delivery_charge == null ? 'Delivery fee needs review' : Number(selectedOnb.delivery_charge) > 0 ? `Delivery ₹${selectedOnb.delivery_charge}/month` : 'Free delivery'}</div>
              Only the entered total will be recorded. Check the delivery fee before activating.
            </div>
            {clients.some(c => c.phone_number && c.phone_number.trim() === onbEdit.phone_number.trim()) && (
              <p role="alert" style={{ color: '#92400E', background: '#FFFBEB', padding: 10, borderRadius: 8 }}>
                This phone number already belongs to a customer. Activating will update that profile and add another subscription. Check for overlapping plans first.
              </p>
            )}
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
              <Button type="button" variant="ghost" disabled={reviewingOnb === selectedOnb.id} onClick={() => setSelectedOnb(null)}>
                Cancel
              </Button>
              <Button
                type="button"
                variant="primary"
                loading={reviewingOnb === selectedOnb.id}
                onClick={() => {
                  if (clients.some(c => c.phone_number && c.phone_number.trim() === onbEdit.phone_number.trim()) &&
                      !confirm('This phone number already has a customer profile. Activating will update the profile and add a subscription. Continue?')) return;
                  const { title, ...restOnb } = onbEdit;
                  void handleOnboardingAction(selectedOnb.id, 'approve', {
                    ...restOnb,
                    name: formatNameWithTitle(title, onbEdit.name),
                    amount: onbEdit.amount ? Number(onbEdit.amount) : 0,
                  });
                }}
              >
                ✓ Save &amp; Activate Subscription
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

// Styling Constants
const fieldLabel: React.CSSProperties = {
  display: 'block', fontSize: 10, fontWeight: 700,
  color: 'var(--color-text-light)', textTransform: 'uppercase',
  letterSpacing: '0.06em', marginBottom: 4,
};
const inputSm: React.CSSProperties = {
  width: '100%', padding: '9px 12px',
  border: '1.5px solid var(--color-border)', borderRadius: 10,
  fontSize: 13, fontWeight: 500, color: 'var(--color-text)',
  background: 'var(--color-bg)', boxSizing: 'border-box',
};
const errorStyle: React.CSSProperties = {
  background: '#FEF2F2', border: '1px solid #FECACA',
  borderRadius: 10, padding: '8px 12px', fontSize: 12,
  fontWeight: 600, color: '#DC2626', marginBottom: 12,
};
const thStyle: React.CSSProperties = {
  padding: '12px 9px',
  fontSize: 11,
  fontWeight: 700,
  color: 'var(--color-text-light)',
  textTransform: 'uppercase',
  letterSpacing: '0.06em',
};
const tdStyle: React.CSSProperties = {
  padding: '12px 9px',
  verticalAlign: 'middle',
};
