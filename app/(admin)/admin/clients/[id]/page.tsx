'use client';
/* eslint-disable @typescript-eslint/no-explicit-any */

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import Badge from '@/components/ui/Badge';
import Button from '@/components/ui/Button';
import Modal from '@/components/ui/Modal';
import CustomConfirmModal from '@/components/ui/CustomConfirmModal';
import WhatsAppReminderButton from '@/components/ui/WhatsAppReminderButton';
import DietSchedulePicker, { defaultMixSchedule } from '@/components/ui/DietSchedulePicker';
import QuantityStepper from '@/components/ui/QuantityStepper';
import NameTitleInput from '@/components/ui/NameTitleInput';
import MapPickerToggle from '@/components/public/MapPickerToggle';
import { formatNameWithTitle, splitNameTitle, type NameTitle } from '@/lib/nameTitle';
import PaymentProofModal, { type PaymentRecord } from '@/components/admin/PaymentProofModal';
import { countServiceDays, addServiceDays } from '@/lib/dateUtils';
import { swrFetch, refreshCache, invalidateCache } from '@/lib/clientCache';
import type { DietSchedule } from '@/types';

interface ClientDetailProps {
  params: Promise<{ id: string }>;
}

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

export default function ClientDetailPage({ params }: ClientDetailProps) {
  const router = useRouter();
  const { id } = React.use(params);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [data, setData] = useState<any>(null);

  // Modal controls
  const [showRenewModal, setShowRenewModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [showSkipModal, setShowSkipModal] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [subToDelete, setSubToDelete] = useState<any | null>(null);
  const [deletingSub, setDeletingSub] = useState(false);
  const [mealToCancel, setMealToCancel] = useState<{ sub: any; meal: 'Breakfast' | 'Lunch' | 'Dinner'; currentQty: number } | null>(null);
  const [cancellingMeal, setCancellingMeal] = useState(false);
  const [selectedPayment, setSelectedPayment] = useState<PaymentRecord | null>(null);

  // Packages list
  const [packages, setPackages] = useState<{ id: string; name: string; days: number; price: number; meal_type: string; diet_type: string }[]>([]);
  const [selectedRenewPkgId, setSelectedRenewPkgId] = useState<string>('custom');
  const [renewMealFilter, setRenewMealFilter] = useState<'All' | 'Lunch' | 'Dinner' | 'Both' | 'Custom'>('All');

  // Form states
  const [renewForm, setRenewForm] = useState({
    amount: '', start_date: '', end_date: '',
    subscribe_breakfast: false, subscribe_lunch: true, subscribe_dinner: false,
    breakfast_qty: 1, lunch_qty: 1, dinner_qty: 1,
  });

  const [editForm, setEditForm] = useState({
    title: '' as NameTitle,
    name: '', phone_number: '', location: '', pincode: '', gmap_link: '', password: '', delivery_note: '',
    is_active: true,
    subscription_id: '',
    sub_amount: '', start_date: '', end_date: '',
    sub_status: 'active',
    subscribe_breakfast: false, subscribe_lunch: true, subscribe_dinner: true,
    breakfast_qty: 1, lunch_qty: 1, dinner_qty: 1,
    diet_preference: 'Veg',
    rice_quantity: '',
    diet_schedule: defaultMixSchedule() as DietSchedule,
  });

  const [skipForm, setSkipForm] = useState({
    start_date: '', end_date: '',
    subscribe_breakfast: false, subscribe_lunch: true, subscribe_dinner: false,
  });

  useEffect(() => {
    setLoading(true);
    const unsubData = swrFetch(`/api/admin/clients/${id}`, (json) => {
      setData(json.data);
      setLoading(false);
    }, { onError: () => {
      setData(null);
      setError('Failed to load client');
      setLoading(false);
    } });
    const unsubPkgs = swrFetch('/api/admin/packages', (json) => {
      setPackages(json.data ?? []);
    });
    return () => {
      unsubData();
      unsubPkgs();
    };
  }, [id]);

  const todayStr = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

  function getMealRemainingDays(sub: any, meal: string) {
    const summary = data?.meal_summaries?.[meal];
    if (summary) {
      if (!summary.end || !summary.start) return null;
      const from = summary.start > todayStr ? summary.start : todayStr;
      if (summary.end < from) return 0;
      return Math.max(0, countServiceDays(new Date(`${from}T12:00:00`), new Date(`${summary.end}T12:00:00`)) - summary.remainingSkips);
    }
    if (!sub || !sub.end_date) return null;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const start = sub.start_date ? new Date(sub.start_date) : today;
    start.setHours(0, 0, 0, 0);
    const fromDate = start > today ? start : today;
    const skips = parseInt(data?.skipCounts?.find((s: any) => s.meal_type === meal)?.count || '0', 10);
    const adjEnd = addServiceDays(new Date(sub.end_date), skips);
    adjEnd.setHours(0, 0, 0, 0);
    if (adjEnd < today) return 0;
    const calDays = countServiceDays(fromDate, adjEnd);
    const remSkips = parseInt(data?.remainingSkipCounts?.find((s: any) => s.meal_type === meal)?.count || '0', 10);
    return Math.max(0, calDays - remSkips);
  }

  function getMealStatus(sub: any, meal: string) {
    const summary = data?.meal_summaries?.[meal];
    if (summary) return summary.status;
    if (!sub || !sub.end_date || !sub.start_date) return 'none';
    const today = new Date(todayStr);
    today.setHours(0, 0, 0, 0);
    const start = new Date(sub.start_date);
    start.setHours(0, 0, 0, 0);
    if (today < start) return 'not_started';
    const skips = parseInt(data?.skipCounts?.find((s: any) => s.meal_type === meal)?.count || '0', 10);
    const adjEnd = addServiceDays(new Date(sub.end_date), skips);
    adjEnd.setHours(0, 0, 0, 0);
    return today <= adjEnd ? 'active' : 'expired';
  }

  // Action Triggers
  function triggerRenew(preselectedMeal?: 'Lunch' | 'Dinner' | 'Breakfast') {
    if (!data?.client) return;
    setError('');

    let matchingPkg: any = null;
    if (preselectedMeal === 'Lunch') {
      setRenewMealFilter('Lunch');
      matchingPkg = packages.find(p => p.meal_type === 'Lunch' || (p.meal_type?.includes('Lunch') && !p.meal_type?.includes('+')));
    } else if (preselectedMeal === 'Dinner') {
      setRenewMealFilter('Dinner');
      matchingPkg = packages.find(p => p.meal_type === 'Dinner' || (p.meal_type?.includes('Dinner') && !p.meal_type?.includes('+')));
    } else {
      setRenewMealFilter('All');
    }

    if (matchingPkg) {
      setSelectedRenewPkgId(matchingPkg.id);
      const b = matchingPkg.meal_type?.includes('Breakfast') ?? false;
      const l = matchingPkg.meal_type?.includes('Lunch') ?? false;
      const d = matchingPkg.meal_type?.includes('Dinner') ?? false;
      setRenewForm({
        amount: String(matchingPkg.price),
        start_date: todayStr,
        end_date: calculateEndDate(todayStr, matchingPkg.days || 26),
        subscribe_breakfast: b,
        subscribe_lunch: l,
        subscribe_dinner: d,
        breakfast_qty: 1,
        lunch_qty: 1,
        dinner_qty: 1,
      });
    } else if (preselectedMeal === 'Dinner') {
      setSelectedRenewPkgId('custom');
      setRenewForm({
        amount: '',
        start_date: todayStr,
        end_date: calculateEndDate(todayStr, 26),
        subscribe_breakfast: false,
        subscribe_lunch: false,
        subscribe_dinner: true,
        breakfast_qty: 1,
        lunch_qty: 1,
        dinner_qty: 1,
      });
    } else if (preselectedMeal === 'Lunch') {
      setSelectedRenewPkgId('custom');
      setRenewForm({
        amount: '',
        start_date: todayStr,
        end_date: calculateEndDate(todayStr, 26),
        subscribe_breakfast: false,
        subscribe_lunch: true,
        subscribe_dinner: false,
        breakfast_qty: 1,
        lunch_qty: 1,
        dinner_qty: 1,
      });
    } else {
      const firstPkg = packages[0];
      if (firstPkg) {
        handleSelectRenewPackage(firstPkg);
      } else {
        setSelectedRenewPkgId('custom');
        setRenewForm({
          amount: '',
          start_date: todayStr,
          end_date: calculateEndDate(todayStr, 26),
          subscribe_breakfast: false,
          subscribe_lunch: true,
          subscribe_dinner: false,
          breakfast_qty: 1,
          lunch_qty: 1,
          dinner_qty: 1,
        });
      }
    }
    setShowRenewModal(true);
  }

  function triggerSkip() {
    if (!data?.client) return;
    const hasLunch = data?.lunch_sub && getMealStatus(data.lunch_sub, 'Lunch') === 'active';
    const hasDinner = data?.dinner_sub && getMealStatus(data.dinner_sub, 'Dinner') === 'active';
    const hasBfast = data?.breakfast_sub && getMealStatus(data.breakfast_sub, 'Breakfast') === 'active';

    setSkipForm({
      start_date: todayStr,
      end_date: todayStr,
      subscribe_breakfast: !!hasBfast,
      subscribe_lunch: hasLunch !== false && (hasLunch || !hasDinner),
      subscribe_dinner: !!hasDinner,
    });
    setShowSkipModal(true);
  }

  function triggerEdit() {
    if (!data?.client) return;
    const c = data.client;
    const s = data.lunch_sub || data.subscription || data.dinner_sub;
    const parsedName = splitNameTitle(c.name);
    setEditForm({
      title: parsedName.title,
      name: parsedName.name,
      phone_number: c.phone_number || '',
      location: c.location || '',
      pincode: c.pincode || '',
      gmap_link: c.gmap_link || '',
      password: '',
      delivery_note: c.delivery_note || '',
      is_active: c.is_active !== false,
      subscription_id: s?.id || '',
      sub_amount: s?.amount !== undefined ? String(s.amount) : '',
      start_date: s?.start_date ? s.start_date.slice(0, 10) : '',
      end_date: s?.end_date ? s.end_date.slice(0, 10) : '',
      sub_status: s?.status || 'active',
      subscribe_breakfast: s?.subscribe_breakfast === true,
      subscribe_lunch: s?.subscribe_lunch !== false,
      subscribe_dinner: s?.subscribe_dinner !== false,
      breakfast_qty: Number(s?.breakfast_qty ?? 1) || 1,
      lunch_qty: Number(s?.lunch_qty ?? 1) || 1,
      dinner_qty: Number(s?.dinner_qty ?? 1) || 1,
      diet_preference: c.diet_preference || 'Veg',
      rice_quantity: c.rice_quantity == null ? '' : String(c.rice_quantity),
      diet_schedule: (c.diet_schedule && Object.keys(c.diet_schedule).length > 0) ? c.diet_schedule : defaultMixSchedule(),
    });
    setShowEditModal(true);
  }

  function handleSelectSubToEdit(subId: string) {
    const s = (data?.subscriptions || []).find((sub: any) => sub.id === subId);
    if (!s) return;
    setEditForm((f) => ({
      ...f,
      subscription_id: s.id,
      sub_amount: s.amount !== undefined ? String(s.amount) : '',
      start_date: s.start_date ? s.start_date.slice(0, 10) : '',
      end_date: s.end_date ? s.end_date.slice(0, 10) : '',
      sub_status: s.status || 'active',
      subscribe_breakfast: s.subscribe_breakfast === true,
      subscribe_lunch: s.subscribe_lunch === true,
      subscribe_dinner: s.subscribe_dinner === true,
      breakfast_qty: Number(s.breakfast_qty ?? 1) || 1,
      lunch_qty: Number(s.lunch_qty ?? 1) || 1,
      dinner_qty: Number(s.dinner_qty ?? 1) || 1,
    }));
  }

  // Handle Package Selection inside Renew
  function handleSelectRenewPackage(pkg: { id: string; name: string; days: number; price: number | string; meal_type?: string }) {
    setSelectedRenewPkgId(pkg.id);
    if (pkg.id === 'custom') {
      setRenewForm((f) => ({ ...f, amount: '' }));
    } else {
      const b = pkg.meal_type?.includes('Breakfast') ?? false;
      const l = pkg.meal_type?.includes('Lunch') ?? false;
      const d = pkg.meal_type?.includes('Dinner') ?? false;
      setRenewForm((f) => {
        const next = { ...f, amount: String(pkg.price), subscribe_breakfast: b, subscribe_lunch: l, subscribe_dinner: d };
        if (f.start_date) {
          next.end_date = calculateEndDate(f.start_date, pkg.days || 26);
        }
        return next;
      });
    }
  }

  function handleRenewStartDateChange(val: string) {
    setRenewForm((f) => {
      const next = { ...f, start_date: val };
      if (selectedRenewPkgId !== 'custom') {
        const pkg = packages.find((p) => p.id === selectedRenewPkgId);
        if (pkg) {
          next.end_date = calculateEndDate(val, pkg.days || 26);
        }
      }
      return next;
    });
  }

  // Submissions
  async function handleRenew() {
    setSaving(true); setError('');
    try {
      const res = await fetch(`/api/admin/clients/${id}/subscription`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(renewForm),
      });
      const json = await res.json();
      if (json.success) {
        invalidateCache('/api/admin/clients');
        invalidateCache('/api/admin/today');
        setShowRenewModal(false);
        void refreshCache(`/api/admin/clients/${id}`);
      } else {
        setError(json.error ?? 'Failed to renew subscription');
      }
    } finally { setSaving(false); }
  }

  async function handleEdit() {
    setSaving(true); setError('');
    try {
      const { title, ...restEdit } = editForm;
      const res = await fetch(`/api/admin/clients/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...restEdit,
          rice_quantity: editForm.rice_quantity === '' ? null : Number(editForm.rice_quantity),
          name: formatNameWithTitle(title, editForm.name),
          diet_schedule: editForm.diet_preference === 'Mix & Match' ? editForm.diet_schedule : {},
        }),
      });
      const json = await res.json();
      if (json.success) {
        invalidateCache('/api/admin/clients');
        invalidateCache('/api/admin/today');
        setShowEditModal(false);
        void refreshCache(`/api/admin/clients/${id}`);
      } else {
        setError(json.error ?? 'Failed to update details');
      }
    } finally { setSaving(false); }
  }

  async function handleSkip() {
    if (!skipForm.start_date || !skipForm.end_date) {
      setError('Start date and End date are required');
      return;
    }
    if (skipForm.start_date > skipForm.end_date) {
      setError('Start date cannot be after End date');
      return;
    }

    const mealTypes: string[] = [];
    if (skipForm.subscribe_breakfast) mealTypes.push('Breakfast');
    if (skipForm.subscribe_lunch) mealTypes.push('Lunch');
    if (skipForm.subscribe_dinner) mealTypes.push('Dinner');

    if (mealTypes.length === 0) {
      setError('Please select at least one meal to skip');
      return;
    }

    setSaving(true); setError('');
    try {
      const res = await fetch('/api/admin/skip-admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_id: id,
          start_date: skipForm.start_date,
          end_date: skipForm.end_date,
          meal_types: mealTypes,
        }),
      });
      const json = await res.json();
      if (json.success) {
        invalidateCache('/api/admin/clients');
        invalidateCache('/api/admin/today');
        setShowSkipModal(false);
        void refreshCache(`/api/admin/clients/${id}`);
      } else {
        setError(json.error ?? 'Failed to register skips');
      }
    } finally { setSaving(false); }
  }

  async function handleDelete() {
    setSaving(true); setError('');
    try {
      const res = await fetch(`/api/admin/clients/${id}`, { method: 'DELETE' });
      const json = await res.json();
      if (json.success) {
        invalidateCache('/api/admin/clients');
        invalidateCache('/api/admin/today');
        setShowDeleteConfirm(false);
        router.push('/admin/clients');
      } else {
        setError(json.error ?? 'Failed to delete client');
      }
    } finally { setSaving(false); }
  }

  async function handleDeleteSubscription(subId?: string) {
    const idToDelete = subId || subToDelete?.id;
    if (!idToDelete) return;
    setDeletingSub(true);
    setError('');
    try {
      const res = await fetch(`/api/admin/clients/${id}/subscription?subscription_id=${idToDelete}`, {
        method: 'DELETE',
      });
      const json = await res.json();
      if (json.success) {
        invalidateCache('/api/admin/clients');
        invalidateCache('/api/admin/today');
        setSubToDelete(null);
        setShowEditModal(false);
        void refreshCache(`/api/admin/clients/${id}`);
      } else {
        setError(json.error ?? 'Failed to delete subscription');
      }
    } catch {
      setError('An error occurred while deleting subscription');
    } finally {
      setDeletingSub(false);
    }
  }

  async function handleCancelSingleMeal() {
    if (!mealToCancel) return;
    setCancellingMeal(true);
    setError('');
    try {
      const res = await fetch(`/api/admin/clients/${id}/subscription`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subscription_id: mealToCancel.sub.id,
          meal_type: mealToCancel.meal,
          decrement_qty: mealToCancel.currentQty > 1,
        }),
      });
      const json = await res.json();
      if (json.success) {
        invalidateCache('/api/admin/clients');
        invalidateCache('/api/admin/today');
        setMealToCancel(null);
        void refreshCache(`/api/admin/clients/${id}`);
      } else {
        setError(json.error ?? 'Failed to cancel meal');
      }
    } finally {
      setCancellingMeal(false);
    }
  }

  if (loading) {
    return <div style={{ textAlign: 'center', padding: 50, color: 'var(--color-text-light)' }}>Loading details…</div>;
  }

  if (!data?.client) {
    return (
      <div style={{ padding: 20, textAlign: 'center' }}>
        <p style={{ color: 'var(--color-error)', fontWeight: 600 }}>{error || 'Client not found.'}</p>
        <Link href="/admin/clients" style={{ color: 'var(--color-primary)', fontWeight: 700 }}>← Back to Clients</Link>
      </div>
    );
  }

  const client = data.client;
  const lunchSub = data.lunch_sub;
  const dinnerSub = data.dinner_sub;
  const bfastSub = data.breakfast_sub;

  const lunchStatus = getMealStatus(lunchSub, 'Lunch');
  const dinnerStatus = getMealStatus(dinnerSub, 'Dinner');
  const bfastStatus = getMealStatus(bfastSub, 'Breakfast');

  const lunchDays = getMealRemainingDays(lunchSub, 'Lunch');
  const dinnerDays = getMealRemainingDays(dinnerSub, 'Dinner');
  const bfastDays = getMealRemainingDays(bfastSub, 'Breakfast');

  const lunchSkips = data.meal_summaries?.Lunch?.extensionDays ?? parseInt(data.skipCounts?.find((s: any) => s.meal_type === 'Lunch')?.count || '0', 10);
  const dinnerSkips = data.meal_summaries?.Dinner?.extensionDays ?? parseInt(data.skipCounts?.find((s: any) => s.meal_type === 'Dinner')?.count || '0', 10);

  const uniqueActiveMap = new Map();
  if (lunchSub && (lunchStatus === 'active' || lunchStatus === 'not_started') && lunchSub.status === 'active') uniqueActiveMap.set(lunchSub.id, lunchSub);
  if (dinnerSub && (dinnerStatus === 'active' || dinnerStatus === 'not_started') && dinnerSub.status === 'active') uniqueActiveMap.set(dinnerSub.id, dinnerSub);
  if (bfastSub && (bfastStatus === 'active' || bfastStatus === 'not_started') && bfastSub.status === 'active') uniqueActiveMap.set(bfastSub.id, bfastSub);
  const fallbackActiveAmount = Array.from(uniqueActiveMap.values()).reduce((sum: number, s: any) => sum + Number(s.amount || 0), 0);
  const totalActiveAmount = typeof data.total_active_amount === 'number' ? data.total_active_amount : fallbackActiveAmount;

  const isAnyActive = lunchStatus === 'active' || dinnerStatus === 'active' || bfastStatus === 'active';
  const isAnyNotStarted = lunchStatus === 'not_started' || dinnerStatus === 'not_started' || bfastStatus === 'not_started';
  const overallStatus = isAnyActive ? 'active' : isAnyNotStarted ? 'not_started' : (lunchSub || dinnerSub || bfastSub || data.subscription) ? 'expired' : 'none';

  const activeSummaryParts: string[] = [];
  const activeDaysList: number[] = [];
  let latestActiveEndDate: string | null = null;
  if (lunchSub && lunchStatus === 'active') {
    activeSummaryParts.push(`Lunch: ${lunchDays}d left`);
    if (lunchDays !== null) activeDaysList.push(lunchDays);
    if (!latestActiveEndDate || lunchSub.end_date > latestActiveEndDate) latestActiveEndDate = lunchSub.end_date;
  }
  if (dinnerSub && dinnerStatus === 'active') {
    activeSummaryParts.push(`Dinner: ${dinnerDays}d left`);
    if (dinnerDays !== null) activeDaysList.push(dinnerDays);
    if (!latestActiveEndDate || dinnerSub.end_date > latestActiveEndDate) latestActiveEndDate = dinnerSub.end_date;
  }
  if (bfastSub && bfastStatus === 'active') {
    activeSummaryParts.push(`Breakfast: ${bfastDays}d left`);
    if (bfastDays !== null) activeDaysList.push(bfastDays);
    if (!latestActiveEndDate || bfastSub.end_date > latestActiveEndDate) latestActiveEndDate = bfastSub.end_date;
  }
  const overallReminder = {
    name: client.name,
    mealType: activeSummaryParts.length === 1 ? (lunchSub && lunchStatus === 'active' ? 'Lunch' : dinnerSub && dinnerStatus === 'active' ? 'Dinner' : 'Breakfast') : 'All',
    daysLeft: activeDaysList.length > 0 ? Math.min(...activeDaysList) : undefined,
    endDate: latestActiveEndDate || lunchSub?.end_date || dinnerSub?.end_date || bfastSub?.end_date,
    mealsSummary: activeSummaryParts.length > 1 ? activeSummaryParts.join(', ') : undefined,
    isExpired: overallStatus === 'expired',
  };

  const filteredPackages = packages.filter((pkg) => {
    if (renewMealFilter === 'Lunch') return pkg.meal_type === 'Lunch' || (pkg.meal_type?.includes('Lunch') && !pkg.meal_type?.includes('Dinner'));
    if (renewMealFilter === 'Dinner') return pkg.meal_type === 'Dinner' || (pkg.meal_type?.includes('Dinner') && !pkg.meal_type?.includes('Lunch'));
    if (renewMealFilter === 'Both') return pkg.meal_type?.includes('Lunch') && pkg.meal_type?.includes('Dinner');
    return true;
  });

  return (
    <div style={{ animation: 'fadeIn 0.3s ease', display: 'flex', flexDirection: 'column', gap: 20 }}>
      {/* Breadcrumbs & Header */}
      <div>
        <Link href="/admin/clients" style={{ fontSize: 13, fontWeight: 700, color: 'var(--color-primary)', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 4, marginBottom: 8 }}>
          ← Back to Clients List
        </Link>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
          <div>
            <h1 style={{ fontSize: 24, fontWeight: 900, color: 'var(--color-text)', fontFamily: 'Georgia, serif', margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
              {client.name}
              <span style={{ fontSize: 16 }}>
                {client.diet_preference === 'Non-Veg' ? '🔴' : client.diet_preference === 'Mix & Match' ? '🟢🔴' : '🟢'}
              </span>
            </h1>
            <p style={{ fontSize: 12, color: 'var(--color-text-light)', margin: '4px 0 0' }}>
              Registered on {new Date(client.created_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <WhatsAppReminderButton
              phone={client.phone_number}
              reminder={overallReminder}
              label="WhatsApp Reminder"
              size="md"
            />
            <a 
              href={`/api/admin/clients/${id}/export`}
              download
              style={{
                padding: '6px 14px', background: '#F0F9FF', color: '#0284C7',
                border: '1.5px solid #BAE6FD', borderRadius: 8, fontSize: 12, fontWeight: 700, 
                textDecoration: 'none', display: 'flex', alignItems: 'center', gap: 6, transition: 'all 0.15s ease'
              }}
            >
              📥 Export Logs (Excel)
            </a>
            <Badge variant={overallStatus === 'active' ? 'active' : overallStatus === 'not_started' ? 'not_started' : 'expired'}>
              {overallStatus === 'active' ? 'Active' : overallStatus === 'not_started' ? 'Not Started' : overallStatus === 'expired' ? 'Expired' : 'No Sub'}
            </Badge>
          </div>
        </div>
      </div>

      {/* Profile & Subscription Overview */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))', gap: 16 }}>
        {/* Profile Card */}
        <div style={cardStyle}>
          <h3 style={cardTitleStyle}>👤 Client Details</h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13 }}>
            <div style={infoRowStyle}>
              <span style={labelStyle}>Phone Number</span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span style={valueStyle}>📞 {client.phone_number || '—'}</span>
                <WhatsAppReminderButton
                  phone={client.phone_number}
                  reminder={overallReminder}
                  label="Remind"
                />
              </div>
            </div>
            <div style={infoRowStyle}>
              <span style={labelStyle}>Delivery Location</span>
              <span style={valueStyle}>📍 {client.location || '—'} {client.pincode ? `(${client.pincode})` : ''}</span>
            </div>
            {client.gmap_link && (
              <div style={infoRowStyle}>
                <span style={labelStyle}>Google Maps</span>
                <span style={valueStyle}>
                  <a href={client.gmap_link} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--color-primary)', textDecoration: 'underline' }}>
                    🗺️ View on Maps
                  </a>
                </span>
              </div>
            )}
            <div style={infoRowStyle}>
              <span style={labelStyle}>Delivery Note</span>
              <span style={{ ...valueStyle, fontStyle: 'italic', color: 'var(--color-accent-dark)' }}>
                📝 {client.delivery_note ? `"${client.delivery_note}"` : 'None'}
              </span>
            </div>
            <div style={infoRowStyle}>
              <span style={labelStyle}>Rice Quantity</span>
              <span style={valueStyle}>{client.rice_quantity == null ? 'Not set' : client.rice_quantity === 0 ? 'No rice' : `${client.rice_quantity} g`}</span>
            </div>
            <div style={infoRowStyle}>
              <span style={labelStyle}>Diet Preference</span>
              <div style={{ textAlign: 'right' }}>
                <span style={valueStyle}>
                  {client.diet_preference === 'Non-Veg'
                    ? '🔴 Non-Veg'
                    : client.diet_preference === 'Mix & Match'
                    ? '🟢🔴 Both (Select Days)'
                    : '🟢 Veg'}
                </span>
                {client.diet_preference === 'Mix & Match' && client.diet_schedule && (
                  <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 4 }}>
                    {['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
                      .map((d) => `${d.slice(0, 3)}: ${client.diet_schedule?.[d] === 'Non-Veg' ? '🔴 NV' : '🟢 Veg'}`)
                      .join(' · ')}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Subscription Info */}
        <div style={cardStyle}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
            <h3 style={{ ...cardTitleStyle, margin: 0, border: 'none', padding: 0 }}>📅 Subscriptions Status</h3>
            {totalActiveAmount > 0 && (
              <span style={{ fontSize: 12, fontWeight: 800, color: 'var(--color-primary)', background: 'var(--color-primary-light)', padding: '4px 10px', borderRadius: 8 }}>
                Total: ₹{totalActiveAmount.toLocaleString('en-IN')}
              </span>
            )}
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {/* Lunch Subscription Card */}
            <div style={{
              background: lunchSub && lunchStatus === 'active' ? '#F0FDF4' : '#F8FAFC',
              border: `1.5px solid ${lunchSub && lunchStatus === 'active' ? '#BBF7D0' : '#E2E8F0'}`,
              borderRadius: 14, padding: '12px 14px',
            }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <span style={{ fontWeight: 800, fontSize: 13, color: '#166534', display: 'flex', alignItems: 'center', gap: 6 }}>
                  🍱 Lunch Package
                  {lunchSub && Number(lunchSub.lunch_qty || 1) > 1 && (
                    <span style={{ fontSize: 10.5, fontWeight: 800, background: '#FEF3C7', color: '#92400E', border: '1px solid #FDE68A', padding: '1px 7px', borderRadius: 999 }}>
                      ×{lunchSub.lunch_qty} Boxes
                    </span>
                  )}
                </span>
                <div>
                  {lunchSub ? (
                    <Badge variant={lunchStatus === 'active' ? 'active' : lunchStatus === 'not_started' ? 'not_started' : 'expired'}>
                      {lunchStatus === 'active' ? 'Active' : lunchStatus === 'not_started' ? 'Not Started' : 'Expired'}
                    </Badge>
                  ) : (
                    <span style={{ fontSize: 11, color: 'var(--color-text-muted)', fontWeight: 600 }}>Not Subscribed</span>
                  )}
                </div>
              </div>
              
              {lunchSub ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--color-text-muted)' }}>
                    <span>Plan Details:</span>
                    <span style={{ fontWeight: 700, color: 'var(--color-text)' }}>
                      ₹{Number(lunchSub.amount).toLocaleString('en-IN')} • {lunchSub.type || 'Monthly'}
                    </span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--color-text-muted)' }}>
                    <span>Validity Period:</span>
                    <span>
                      {new Date(lunchSub.start_date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })} – {new Date(lunchSub.end_date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
                    </span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 4, paddingTop: 4, borderTop: '1px dashed #CBD5E1' }}>
                    <span style={{ fontWeight: 700, color: '#166534' }}>Days Remaining:</span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <span style={{ fontWeight: 900, fontSize: 14, color: lunchDays === 0 ? 'var(--color-error)' : '#166534' }}>
                        {lunchDays !== null ? `${lunchDays} days left` : '—'}
                      </span>
                      {lunchSkips > 0 && (
                        <span style={{ fontSize: 10, color: '#047857', background: '#D1FAE5', padding: '2px 6px', borderRadius: 6, fontWeight: 700 }}>
                          +{lunchSkips} skips
                        </span>
                      )}
                      <WhatsAppReminderButton
                        phone={client.phone_number}
                        label="Remind"
                        reminder={{
                          name: client.name,
                          mealType: 'Lunch',
                          daysLeft: lunchStatus === 'expired' ? undefined : lunchDays,
                          endDate: lunchSub.end_date,
                          isExpired: lunchStatus === 'expired',
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => triggerRenew('Lunch')}
                        style={{ background: 'white', border: '1px solid #86EFAC', color: '#15803D', borderRadius: 6, padding: '3px 8px', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}
                      >
                        🔄 Renew
                      </button>
                      {lunchStatus === 'active' && (
                        <button
                          type="button"
                          onClick={() => setMealToCancel({ sub: lunchSub, meal: 'Lunch', currentQty: Number(lunchSub.lunch_qty || 1) || 1 })}
                          title={Number(lunchSub.lunch_qty || 1) > 1 ? `Reduce Lunch from ${lunchSub.lunch_qty} to ${Number(lunchSub.lunch_qty) - 1}` : 'Cancel only Lunch (keeps other meals active)'}
                          style={{ background: 'white', border: '1px solid #FDBA74', color: '#C2410C', borderRadius: 6, padding: '3px 8px', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}
                        >
                          {Number(lunchSub.lunch_qty || 1) > 1 ? 'Reduce daily Lunch' : '✕ Cancel Meal'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setSubToDelete(lunchSub)}
                        title="Delete this lunch subscription"
                        style={{ background: 'white', border: '1px solid #FCA5A5', color: '#DC2626', borderRadius: 6, padding: '3px 8px', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}
                      >
                        🗑️ Delete
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 6 }}>
                  <span style={{ fontSize: 12, color: 'var(--color-text-muted)', fontStyle: 'italic' }}>
                    No active lunch subscription
                  </span>
                  <button
                    type="button"
                    onClick={() => triggerRenew('Lunch')}
                    style={{ background: '#DCFCE7', border: '1px solid #86EFAC', color: '#15803D', borderRadius: 8, padding: '4px 10px', fontSize: 11, fontWeight: 800, cursor: 'pointer' }}
                  >
                    + Add Lunch Package
                  </button>
                </div>
              )}
            </div>

            {/* Dinner Subscription Card */}
            <div style={{
              background: dinnerSub && dinnerStatus === 'active' ? '#FAF5FF' : '#F8FAFC',
              border: `1.5px solid ${dinnerSub && dinnerStatus === 'active' ? '#E9D5FF' : '#E2E8F0'}`,
              borderRadius: 14, padding: '12px 14px',
            }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <span style={{ fontWeight: 800, fontSize: 13, color: '#7E22CE', display: 'flex', alignItems: 'center', gap: 6 }}>
                  🌙 Dinner Package
                  {dinnerSub && Number(dinnerSub.dinner_qty || 1) > 1 && (
                    <span style={{ fontSize: 10.5, fontWeight: 800, background: '#FEF3C7', color: '#92400E', border: '1px solid #FDE68A', padding: '1px 7px', borderRadius: 999 }}>
                      ×{dinnerSub.dinner_qty} Boxes
                    </span>
                  )}
                </span>
                <div>
                  {dinnerSub ? (
                    <Badge variant={dinnerStatus === 'active' ? 'active' : dinnerStatus === 'not_started' ? 'not_started' : 'expired'}>
                      {dinnerStatus === 'active' ? 'Active' : dinnerStatus === 'not_started' ? 'Not Started' : 'Expired'}
                    </Badge>
                  ) : (
                    <span style={{ fontSize: 11, color: 'var(--color-text-muted)', fontWeight: 600 }}>Not Subscribed</span>
                  )}
                </div>
              </div>

              {dinnerSub ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--color-text-muted)' }}>
                    <span>Plan Details:</span>
                    <span style={{ fontWeight: 700, color: 'var(--color-text)' }}>
                      ₹{Number(dinnerSub.amount).toLocaleString('en-IN')} • {dinnerSub.type || 'Monthly'}
                    </span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--color-text-muted)' }}>
                    <span>Validity Period:</span>
                    <span>
                      {new Date(dinnerSub.start_date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })} – {new Date(dinnerSub.end_date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
                    </span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 4, paddingTop: 4, borderTop: '1px dashed #CBD5E1' }}>
                    <span style={{ fontWeight: 700, color: '#7E22CE' }}>Days Remaining:</span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <span style={{ fontWeight: 900, fontSize: 14, color: dinnerDays === 0 ? 'var(--color-error)' : '#7E22CE' }}>
                        {dinnerDays !== null ? `${dinnerDays} days left` : '—'}
                      </span>
                      {dinnerSkips > 0 && (
                        <span style={{ fontSize: 10, color: '#6B21A8', background: '#F3E8FF', padding: '2px 6px', borderRadius: 6, fontWeight: 700 }}>
                          +{dinnerSkips} skips
                        </span>
                      )}
                      <WhatsAppReminderButton
                        phone={client.phone_number}
                        label="Remind"
                        reminder={{
                          name: client.name,
                          mealType: 'Dinner',
                          daysLeft: dinnerStatus === 'expired' ? undefined : dinnerDays,
                          endDate: dinnerSub.end_date,
                          isExpired: dinnerStatus === 'expired',
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => triggerRenew('Dinner')}
                        style={{ background: 'white', border: '1px solid #D8B4FE', color: '#7E22CE', borderRadius: 6, padding: '3px 8px', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}
                      >
                        🔄 Renew
                      </button>
                      {dinnerStatus === 'active' && (
                        <button
                          type="button"
                          onClick={() => setMealToCancel({ sub: dinnerSub, meal: 'Dinner', currentQty: Number(dinnerSub.dinner_qty || 1) || 1 })}
                          title={Number(dinnerSub.dinner_qty || 1) > 1 ? `Reduce Dinner from ${dinnerSub.dinner_qty} to ${Number(dinnerSub.dinner_qty) - 1}` : 'Cancel only Dinner (keeps other meals active)'}
                          style={{ background: 'white', border: '1px solid #FDBA74', color: '#C2410C', borderRadius: 6, padding: '3px 8px', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}
                        >
                          {Number(dinnerSub.dinner_qty || 1) > 1 ? 'Reduce daily Dinner' : '✕ Cancel Meal'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setSubToDelete(dinnerSub)}
                        title="Delete this dinner subscription"
                        style={{ background: 'white', border: '1px solid #FCA5A5', color: '#DC2626', borderRadius: 6, padding: '3px 8px', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}
                      >
                        🗑️ Delete
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 6 }}>
                  <span style={{ fontSize: 12, color: 'var(--color-text-muted)', fontStyle: 'italic' }}>
                    No active dinner subscription
                  </span>
                  <button
                    type="button"
                    onClick={() => triggerRenew('Dinner')}
                    style={{ background: '#F3E8FF', border: '1px solid #D8B4FE', color: '#7E22CE', borderRadius: 8, padding: '4px 10px', fontSize: 11, fontWeight: 800, cursor: 'pointer' }}
                  >
                    + Add Dinner Package
                  </button>
                </div>
              )}
            </div>

            {/* Breakfast if subscribed */}
            {bfastSub && (
              <div style={{
                background: bfastStatus === 'active' ? '#FFFBEB' : '#F8FAFC',
                border: `1.5px solid ${bfastStatus === 'active' ? '#FDE68A' : '#E2E8F0'}`,
                borderRadius: 14, padding: '12px 14px',
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <span style={{ fontWeight: 800, fontSize: 13, color: '#B45309', display: 'flex', alignItems: 'center', gap: 6 }}>
                    🍳 Breakfast Package
                    {Number(bfastSub.breakfast_qty || 1) > 1 && (
                      <span style={{ fontSize: 10.5, fontWeight: 800, background: '#FEF3C7', color: '#92400E', border: '1px solid #FDE68A', padding: '1px 7px', borderRadius: 999 }}>
                        ×{bfastSub.breakfast_qty} Boxes
                      </span>
                    )}
                  </span>
                  <Badge variant={bfastStatus === 'active' ? 'active' : bfastStatus === 'not_started' ? 'not_started' : 'expired'}>
                    {bfastStatus === 'active' ? 'Active' : bfastStatus === 'not_started' ? 'Not Started' : 'Expired'}
                  </Badge>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12, color: 'var(--color-text-muted)', marginTop: 4, paddingTop: 4, borderTop: '1px dashed #CBD5E1' }}>
                  <span>Period: {new Date(bfastSub.start_date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })} – {new Date(bfastSub.end_date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}</span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span style={{ fontWeight: 900, color: '#B45309' }}>{bfastDays !== null ? `${bfastDays} days left` : '—'}</span>
                    {bfastStatus === 'active' && (
                      <button
                        type="button"
                        onClick={() => setMealToCancel({ sub: bfastSub, meal: 'Breakfast', currentQty: Number(bfastSub.breakfast_qty || 1) || 1 })}
                        title="Cancel Breakfast box / meal"
                        style={{ background: 'white', border: '1px solid #FDBA74', color: '#C2410C', borderRadius: 6, padding: '3px 8px', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}
                      >
                        {Number(bfastSub.breakfast_qty || 1) > 1 ? 'Reduce daily Breakfast' : '✕ Cancel Meal'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setSubToDelete(bfastSub)}
                      title="Delete this breakfast subscription"
                      style={{ background: 'white', border: '1px solid #FCA5A5', color: '#DC2626', borderRadius: 6, padding: '3px 8px', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}
                    >
                      🗑️ Delete
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Additional parallel active Lunch/Dinner/Breakfast subscriptions (if client has 2-3 separate rows) */}
            {([
              ...(data.active_lunch_subs || []).slice(1).map((s: any) => ({ sub: s, meal: 'Lunch' as const })),
              ...(data.active_dinner_subs || []).slice(1).map((s: any) => ({ sub: s, meal: 'Dinner' as const })),
              ...(data.active_bfast_subs || []).slice(1).map((s: any) => ({ sub: s, meal: 'Breakfast' as const })),
            ]).map(({ sub: extraSub, meal }) => {
              const qtyKey = meal === 'Breakfast' ? 'breakfast_qty' : meal === 'Lunch' ? 'lunch_qty' : 'dinner_qty';
              const q = Number(extraSub[qtyKey] || 1) || 1;
              return (
                <div
                  key={`${extraSub.id}-${meal}`}
                  style={{
                    background: '#F0FDF4', border: '1.5px dashed #86EFAC',
                    borderRadius: 12, padding: '10px 14px',
                    display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, fontSize: 12,
                  }}
                >
                  <div>
                    <strong>Additional {meal} Plan</strong> {q > 1 ? `(×${q} Boxes)` : ''} · ₹{Number(extraSub.amount).toLocaleString('en-IN')} ·{' '}
                    {new Date(extraSub.start_date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })} –{' '}
                    {new Date(extraSub.end_date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      type="button"
                      onClick={() => setMealToCancel({ sub: extraSub, meal, currentQty: q })}
                      style={{ background: 'white', border: '1px solid #FDBA74', color: '#C2410C', borderRadius: 6, padding: '3px 8px', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}
                    >
                      {q > 1 ? `Reduce daily ${meal}` : '✕ Cancel Meal'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setSubToDelete(extraSub)}
                      style={{ background: 'white', border: '1px solid #FCA5A5', color: '#DC2626', borderRadius: 6, padding: '3px 8px', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}
                    >
                      🗑️ Delete
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Labeled Action Cards */}
      <div>
        <h2 style={{ fontSize: 16, fontWeight: 800, color: 'var(--color-text)', margin: '10px 0 14px', borderBottom: '1.5px solid var(--color-border)', paddingBottom: 6 }}>
          Manage Client Actions
        </h2>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14 }}>
          {/* Renew Card */}
          <div style={actionCardStyle}>
            <div style={{ fontSize: 24 }}>🔁</div>
            <h4 style={actionCardTitle}>Add / Renew Package</h4>
            <p style={actionCardDesc}>Add a new lunch or dinner package, or renew an existing plan cycle.</p>
            <Button size="sm" onClick={() => triggerRenew()} style={{ width: '100%' }}>+ Add / Renew Package</Button>
          </div>

          {/* Skip Card */}
          <div style={{ ...actionCardStyle, borderColor: 'var(--color-accent-dark)' }}>
            <div style={{ fontSize: 24 }}>⏭️</div>
            <h4 style={actionCardTitle}>Skip Range</h4>
            <p style={actionCardDesc}>Register meal skips for a range of dates (excluding Sundays).</p>
            <Button size="sm" variant="accent" onClick={triggerSkip} style={{ width: '100%' }}>Skip Meals</Button>
          </div>

          {/* Edit Card */}
          <div style={actionCardStyle}>
            <div style={{ fontSize: 24 }}>✏️</div>
            <h4 style={actionCardTitle}>Edit Profile</h4>
            <p style={actionCardDesc}>Modify name, phone number, address, password, or subscription details.</p>
            <Button size="sm" onClick={triggerEdit} style={{ width: '100%', background: '#EFF6FF', color: '#3B82F6', border: '1px solid #EFF6FF' }}>Edit Info</Button>
          </div>

          {/* Delete Card */}
          <div style={{ ...actionCardStyle, borderColor: '#FECACA' }}>
            <div style={{ fontSize: 24 }}>🗑️</div>
            <h4 style={actionCardTitle}>Delete Client</h4>
            <p style={actionCardDesc}>Deactivate and delete this client permanently from database.</p>
            <Button size="sm" onClick={() => setShowDeleteConfirm(true)} style={{ width: '100%', background: '#FEF2F2', color: '#DC2626', border: '1px solid #FECACA' }}>Deactivate</Button>
          </div>
        </div>
      </div>

      {/* All Subscriptions Added (Full History) */}
      <div style={{ ...cardStyle, marginBottom: 20 }}>
        <h3 style={cardTitleStyle}>📋 All Subscriptions Added ({data.subscriptions?.length || 0})</h3>
        {(!data.subscriptions || data.subscriptions.length === 0) ? (
          <div style={emptyLogStyle}>No subscriptions added for this client yet.</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {data.subscriptions.map((s: any) => {
              const mealsList = [
                s.subscribe_breakfast ? `Breakfast${Number(s.breakfast_qty || 1) > 1 ? ` ×${s.breakfast_qty}` : ''}` : null,
                s.subscribe_lunch ? `Lunch${Number(s.lunch_qty || 1) > 1 ? ` ×${s.lunch_qty}` : ''}` : null,
                s.subscribe_dinner ? `Dinner${Number(s.dinner_qty || 1) > 1 ? ` ×${s.dinner_qty}` : ''}` : null,
              ].filter(Boolean).join(', ');
              const upcoming = s.status === 'active' && String(s.start_date).slice(0, 10) > todayStr;
              const isAct = !upcoming && s.status === 'active' && s.is_current === true;
              const isExp = s.status === 'expired' || (s.status === 'active' && !upcoming && !isAct);
              const badgeLabel = upcoming ? 'Upcoming' : s.status === 'cancelled' ? 'Cancelled' : isAct ? 'Active' : isExp ? 'Expired' : s.status;
              const badgeBg = upcoming ? '#EFF6FF' : s.status === 'cancelled' ? '#F3F4F6' : isAct ? '#DCFCE7' : '#FEE2E2';
              const badgeColor = upcoming ? '#1D4ED8' : s.status === 'cancelled' ? '#4B5563' : isAct ? '#166534' : '#991B1B';
              return (
                <div key={s.id} style={{ ...logItemStyle, flexWrap: 'wrap', gap: 10 }}>
                  <div>
                    <div style={{ fontWeight: 800, fontSize: 13.5, color: 'var(--color-text)', display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <span>{mealsList || 'Meal Plan'}</span>
                      <span style={{ fontSize: 11, fontWeight: 700, color: '#4B5563' }}>({s.type || 'Monthly'})</span>
                      <span style={{ padding: '2px 8px', borderRadius: 999, fontSize: 10.5, fontWeight: 800, background: badgeBg, color: badgeColor }}>
                        {badgeLabel}
                      </span>
                    </div>
                    <div style={{ fontSize: 11.5, color: 'var(--color-text-muted)', marginTop: 3 }}>
                      ₹{Number(s.amount || 0).toLocaleString('en-IN')} ·{' '}
                      {new Date(s.start_date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })} –{' '}
                      {new Date(s.end_date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
                      {s.created_at ? ` · Added ${new Date(s.created_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}` : ''}
                    </div>
                    {s.notes && (
                      <div style={{ fontSize: 11, color: 'var(--color-text-light)', marginTop: 2 }}>
                        📝 {s.notes}
                      </div>
                    )}
                  </div>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    <button
                      type="button"
                      onClick={() => {
                        triggerEdit();
                        handleSelectSubToEdit(s.id);
                      }}
                      style={{ background: 'white', border: '1px solid #CBD5E1', color: '#334155', borderRadius: 7, padding: '4px 9px', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}
                    >
                      ✏️ Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => setSubToDelete(s)}
                      style={{ background: 'white', border: '1px solid #FCA5A5', color: '#DC2626', borderRadius: 7, padding: '4px 9px', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}
                    >
                      🗑️ Delete
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Payments & Admin Proof Section */}
      <div style={cardStyle}>
        <h3 style={cardTitleStyle}>💳 Payments &amp; Proof (Admin Only)</h3>
        {(!data.payments || data.payments.length === 0) ? (
          <div style={emptyLogStyle}>No payment records generated yet.</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {data.payments.map((p: PaymentRecord) => {
              const mLabel = new Date(p.year, p.month - 1, 1).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
              const isPaid = p.status === 'paid';
              return (
                <div key={p.id} style={{ ...logItemStyle, flexWrap: 'wrap', gap: 10 }}>
                  <div>
                    <div style={{ fontWeight: 800, fontSize: 13.5, color: 'var(--color-text)' }}>
                      {mLabel} · ₹{Number(p.amount || 0).toLocaleString('en-IN')}
                    </div>
                    <div style={{ fontSize: 12 }}>Paid ₹{Number(p.paid_amount || 0).toLocaleString('en-IN')} · Remaining ₹{Math.max(0, Number(p.amount || 0) - Number(p.paid_amount || 0)).toLocaleString('en-IN')}{Number(p.paid_amount || 0) > Number(p.amount || 0) && ` · Credit ₹${(Number(p.paid_amount) - Number(p.amount || 0)).toLocaleString('en-IN')}`}</div>
                    {p.paid_amount_unverified && <div role="alert" style={{ fontSize: 12, color: '#92400E' }}>Review this earlier paid amount against the receipt.</div>}
                    <div style={{ fontSize: 11.5, color: 'var(--color-text-muted)', marginTop: 2 }}>
                      {isPaid ? (
                        <>
                          Payment complete{p.payment_method ? ` · ${p.payment_method}` : ''}
                          {p.payment_reference ? ` · Ref: ${p.payment_reference}` : ''}
                          {p.settled_at ? ` · On ${new Date(p.settled_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}` : ''}
                        </>
                      ) : (
                        Number(p.paid_amount || 0) > 0 ? 'Partial payment received' : 'Awaiting payment confirmation from Admin'
                      )}
                    </div>
                    {p.payment_notes && (
                      <div style={{ fontSize: 11, color: 'var(--color-text-light)', fontStyle: 'italic' }}>
                        📝 {p.payment_notes}
                      </div>
                    )}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span
                      style={{
                        padding: '4px 10px',
                        borderRadius: 999,
                        fontSize: 11.5,
                        fontWeight: 700,
                        background: isPaid ? '#DCFCE7' : '#FEE2E2',
                        color: isPaid ? '#166534' : '#991B1B',
                      }}
                    >
                      {isPaid ? 'Paid ✓' : Number(p.paid_amount || 0) > 0 ? 'Part paid' : 'Unpaid ✕'}
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant={isPaid ? 'ghost' : 'primary'}
                      onClick={() => setSelectedPayment(p)}
                    >
                      {isPaid ? (p.has_proof ? '📎 View / Edit Proof' : 'Payment Details') : 'Record Payment'}
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* History Log Panels */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 280px), 1fr))', gap: 20, marginTop: 10 }}>
        {/* Deliveries Log */}
        <div style={cardStyle}>
          <h3 style={cardTitleStyle}>🍱 Recent Deliveries</h3>
          {data.deliveries.length === 0 ? (
            <div style={emptyLogStyle}>No delivery entries logged yet.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 300, overflowY: 'auto' }}>
              {data.deliveries.map((d: any) => (
                <div key={d.id} style={logItemStyle}>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 13 }}>
                      {d.meal_type}{d.delivered_qty ? ` ×${d.delivered_qty}` : ''} — {new Date(d.date).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}
                    </div>
                    {d.delivery_person_name && (
                      <div style={{ fontSize: 11, color: 'var(--color-text-light)', marginTop: 2 }}>
                        {d.status === 'delivered' ? 'Delivered by' : 'Assigned to'} {d.delivery_person_name}
                      </div>
                    )}
                  </div>
                  <Badge variant={d.status === 'delivered' ? 'delivered' : d.status === 'not_available' ? 'not_available' : d.status === 'skipped' ? 'skipped' : 'pending'}>
                    {d.status === 'delivered' ? '✓ Delivered' : d.status === 'not_available' ? 'Not Available' : d.status === 'skipped' ? 'Skipped' : 'Pending'}
                  </Badge>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Skips Log */}
        <div style={cardStyle}>
          <h3 style={cardTitleStyle}>⏭️ Recent Skip Requests</h3>
          {data.skips.length === 0 ? (
            <div style={emptyLogStyle}>No skip requests found.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 300, overflowY: 'auto' }}>
              {data.skips.map((r: any) => (
                <div key={r.id} style={logItemStyle}>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 13 }}>
                      {r.meal_type} — {new Date(r.date).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}
                    </div>
                    <div style={{ fontSize: 10, color: 'var(--color-text-light)', marginTop: 2 }}>
                      Requested {new Date(r.requested_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}
                    </div>
                  </div>
                  <Badge variant={r.status === 'approved' ? 'skipped' : r.status}>
                    {r.status === 'approved' ? 'Skipped' : r.status}
                  </Badge>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Renew Modal */}
      <Modal open={showRenewModal} onClose={() => { setShowRenewModal(false); setError(''); }} maxWidth={520}>
        <h3 style={{ fontSize: 17, fontWeight: 800, color: 'var(--color-text)', marginBottom: 4 }}>
          Add or Renew Subscription
        </h3>
        <p style={{ fontSize: 13, color: 'var(--color-text-muted)', marginBottom: 16 }}>For {client.name}</p>
        {error && <div style={errorStyle}>{error}</div>}

        {/* Co-existing package advisory notice */}
        {renewForm.subscribe_dinner && !renewForm.subscribe_lunch && lunchSub && lunchStatus === 'active' && (
          <div style={{ background: '#FAF5FF', border: '1.5px solid #E9D5FF', borderRadius: 10, padding: '10px 12px', fontSize: 12, color: '#7E22CE', marginBottom: 12 }}>
            💡 <strong>Co-existing Package:</strong> Client currently has an active <strong>Lunch Package</strong> ({lunchDays} days left). Adding this Dinner package will run simultaneously alongside Lunch.
          </div>
        )}
        {renewForm.subscribe_lunch && !renewForm.subscribe_dinner && dinnerSub && dinnerStatus === 'active' && (
          <div style={{ background: '#F0FDF4', border: '1.5px solid #BBF7D0', borderRadius: 10, padding: '10px 12px', fontSize: 12, color: '#166534', marginBottom: 12 }}>
            💡 <strong>Co-existing Package:</strong> Client currently has an active <strong>Dinner Package</strong> ({dinnerDays} days left). Adding this Lunch package will run simultaneously alongside Dinner.
          </div>
        )}

        {/* Meal Category Filter Tabs */}
        <div style={{ marginBottom: 12 }}>
          <label style={fieldLabel}>Meal Category</label>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
            {[
              { id: 'All', label: 'All Packages' },
              { id: 'Lunch', label: '🍱 Lunch Only' },
              { id: 'Dinner', label: '🌙 Dinner Only' },
              { id: 'Both', label: '🍱+🌙 Both' },
              { id: 'Custom', label: '⚙️ Custom Plan' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setRenewMealFilter(tab.id as any);
                  if (tab.id === 'Custom') {
                    handleSelectRenewPackage({ id: 'custom', name: 'Custom Plan', days: 26, price: '' });
                  } else {
                    const match = packages.find((p) => {
                      if (tab.id === 'Lunch') return p.meal_type === 'Lunch' || (p.meal_type?.includes('Lunch') && !p.meal_type?.includes('Dinner'));
                      if (tab.id === 'Dinner') return p.meal_type === 'Dinner' || (p.meal_type?.includes('Dinner') && !p.meal_type?.includes('Lunch'));
                      if (tab.id === 'Both') return p.meal_type?.includes('Lunch') && p.meal_type?.includes('Dinner');
                      return true;
                    });
                    if (match) handleSelectRenewPackage(match);
                  }
                }}
                style={{
                  padding: '5px 10px',
                  background: renewMealFilter === tab.id ? 'var(--color-primary)' : '#F1F5F9',
                  color: renewMealFilter === tab.id ? 'white' : 'var(--color-text)',
                  border: 'none', borderRadius: 8, fontSize: 11, fontWeight: 700, cursor: 'pointer',
                  fontFamily: 'Outfit, sans-serif',
                }}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Package Selector */}
          <div style={{ display: 'flex', gap: 8, overflowX: 'auto', paddingBottom: 6 }}>
            <button
              type="button"
              onClick={() => handleSelectRenewPackage({ id: 'custom', name: 'Custom Plan', days: 26, price: '' })}
              style={{
                padding: '8px 12px', background: selectedRenewPkgId === 'custom' ? 'var(--color-primary)' : 'white',
                color: selectedRenewPkgId === 'custom' ? 'white' : 'var(--color-text-muted)',
                border: `1.5px solid ${selectedRenewPkgId === 'custom' ? 'var(--color-primary)' : 'var(--color-border)'}`,
                borderRadius: 10, fontSize: 11, fontWeight: 700, cursor: 'pointer', whiteSpace: 'nowrap',
                fontFamily: 'Outfit, sans-serif',
              }}
            >
              ⚙️ Custom Plan
            </button>
            {filteredPackages.map((pkg) => {
              const isSel = selectedRenewPkgId === pkg.id;
              const mealIcon = pkg.meal_type?.includes('Lunch') && pkg.meal_type?.includes('Dinner') ? '🍱🌙' : pkg.meal_type?.includes('Dinner') ? '🌙' : '🍱';
              return (
                <button
                  key={pkg.id}
                  type="button"
                  onClick={() => handleSelectRenewPackage(pkg)}
                  style={{
                    padding: '8px 12px', background: isSel ? 'var(--color-primary)' : 'white',
                    color: isSel ? 'white' : 'var(--color-text-muted)',
                    border: `1.5px solid ${isSel ? 'var(--color-primary)' : 'var(--color-border)'}`,
                    borderRadius: 10, fontSize: 11, fontWeight: 700, cursor: 'pointer', whiteSpace: 'nowrap',
                    fontFamily: 'Outfit, sans-serif',
                  }}
                >
                  {mealIcon} {pkg.name} ({pkg.days}d • ₹{pkg.price})
                </button>
              );
            })}
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 10, marginBottom: 12 }}>
          <div>
            <label style={fieldLabel}>Amount (₹)</label>
            <input
              type="number"
              disabled={selectedRenewPkgId !== 'custom'}
              value={renewForm.amount}
              onChange={(e) => setRenewForm((f) => ({ ...f, amount: e.target.value }))}
              style={inputSm}
            />
          </div>
          <div>
            <label style={fieldLabel}>Start Date</label>
            <input
              type="date"
              value={renewForm.start_date}
              onChange={(e) => handleRenewStartDateChange(e.target.value)}
              style={inputSm}
            />
          </div>
          <div>
            <label style={fieldLabel}>End Date</label>
            <input
              type="date"
              disabled={selectedRenewPkgId !== 'custom'}
              value={renewForm.end_date}
              onChange={(e) => setRenewForm((f) => ({ ...f, end_date: e.target.value }))}
              style={inputSm}
            />
          </div>
        </div>
        
        {/* Checkboxes */}
        {selectedRenewPkgId === 'custom' && (
          <div style={{ display: 'flex', gap: 16, marginTop: 12, marginBottom: 12, flexWrap: 'wrap' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600, color: 'var(--color-text)', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={renewForm.subscribe_breakfast}
                onChange={(e) => setRenewForm((f) => ({ ...f, subscribe_breakfast: e.target.checked }))}
              />
              Breakfast 🍳
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600, color: 'var(--color-text)', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={renewForm.subscribe_lunch}
                onChange={(e) => setRenewForm((f) => ({ ...f, subscribe_lunch: e.target.checked }))}
              />
              Lunch 🍱
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600, color: 'var(--color-text)', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={renewForm.subscribe_dinner}
                onChange={(e) => setRenewForm((f) => ({ ...f, subscribe_dinner: e.target.checked }))}
              />
              Dinner 🌙
            </label>
          </div>
        )}
        {/* Box Quantities */}
        <div style={{ display: 'flex', gap: 14, marginTop: 10, marginBottom: 12, flexWrap: 'wrap', alignItems: 'center' }}>
          {renewForm.subscribe_breakfast && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, fontWeight: 700 }}>
              <span>Breakfast Qty:</span>
              <QuantityStepper
                ariaLabel="Breakfast quantity"
                value={renewForm.breakfast_qty}
                onChange={(v) => setRenewForm((f) => ({ ...f, breakfast_qty: v }))}
              />
            </div>
          )}
          {renewForm.subscribe_lunch && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, fontWeight: 700 }}>
              <span>Lunch Qty:</span>
              <QuantityStepper
                ariaLabel="Lunch quantity"
                value={renewForm.lunch_qty}
                onChange={(v) => setRenewForm((f) => ({ ...f, lunch_qty: v }))}
              />
            </div>
          )}
          {renewForm.subscribe_dinner && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, fontWeight: 700 }}>
              <span>Dinner Qty:</span>
              <QuantityStepper
                ariaLabel="Dinner quantity"
                value={renewForm.dinner_qty}
                onChange={(v) => setRenewForm((f) => ({ ...f, dinner_qty: v }))}
              />
            </div>
          )}
        </div>
        {renewForm.start_date && renewForm.end_date && (
          <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--color-primary)', marginBottom: 12 }}>
            {countServiceDays(new Date(renewForm.start_date), new Date(renewForm.end_date))} service days
          </div>
        )}
        <div style={{ display: 'flex', gap: 8 }}>
          <Button variant="ghost" fullWidth onClick={() => setShowRenewModal(false)}>Cancel</Button>
          <Button loading={saving} fullWidth onClick={handleRenew}>Confirm & Save Package</Button>
        </div>
      </Modal>

      {/* Edit Client Modal */}
      <Modal open={showEditModal} onClose={() => { setShowEditModal(false); setError(''); }} maxWidth={560}>
        <h3 style={{ fontSize: 17, fontWeight: 800, color: 'var(--color-text)', marginBottom: 4 }}>Edit Client Details</h3>
        <p style={{ fontSize: 13, color: 'var(--color-text-muted)', marginBottom: 16 }}>For {client.name}</p>
        {error && <div style={errorStyle}>{error}</div>}
        
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12, marginBottom: 12 }}>
          {[
            { label: 'Full Name *', key: 'name', type: 'text' },
            { label: 'Phone Number *', key: 'phone_number', type: 'text' },
            { label: 'Location / Area', key: 'location', type: 'text' },
            { label: 'Pincode *', key: 'pincode', type: 'text' },
            { label: 'Reset Password (leave blank to keep current)', key: 'password', type: 'password', placeholder: 'Enter new password to reset' },
            { label: 'Delivery Note', key: 'delivery_note', type: 'text' },
            { label: 'Google Maps Link', key: 'gmap_link', type: 'text', placeholder: 'https://maps.app.goo.gl/...' },
          ].map(({ label, key, type, placeholder }) => (
            <div key={key} style={key === 'delivery_note' || key === 'gmap_link' ? { gridColumn: '1 / -1' } : undefined}>
              <label style={fieldLabel}>{label}</label>
              {key === 'name' ? (
                <NameTitleInput
                  title={editForm.title}
                  name={editForm.name}
                  onTitleChange={(title) => setEditForm((f) => ({ ...f, title }))}
                  onNameChange={(name) => setEditForm((f) => ({ ...f, name }))}
                  inputStyle={inputSm}
                />
              ) : (
                <input
                  type={type}
                  placeholder={placeholder}
                  value={(editForm as any)[key]}
                  onChange={(e) => setEditForm((f) => ({ ...f, [key]: e.target.value }))}
                  style={inputSm}
                  autoComplete="new-password"
                />
              )}
              {key === 'gmap_link' && (
                <MapPickerToggle
                  gmapLink={editForm.gmap_link}
                  areaHint={[editForm.location, editForm.pincode].filter(Boolean).join(' ')}
                  onSelectLink={(link) => setEditForm((f) => ({ ...f, gmap_link: link }))}
                />
              )}
            </div>
          ))}
        </div>

        <div style={{ marginBottom: 16 }}>
          <label htmlFor="rice-quantity" style={fieldLabel}>Rice Quantity</label>
          <select id="rice-quantity" value={editForm.rice_quantity} onChange={e => setEditForm(f => ({ ...f, rice_quantity: e.target.value }))} style={inputSm}>
            <option value="">Not set</option><option value="300">300 g</option><option value="500">500 g</option><option value="0">No rice</option>
          </select>
        </div>
        <div style={{ marginBottom: 16 }}>
          <label style={fieldLabel}>Diet Preference</label>
          <DietSchedulePicker
            dietPreference={editForm.diet_preference}
            dietSchedule={editForm.diet_schedule}
            onChangePreference={(pref) => setEditForm((f) => ({ ...f, diet_preference: pref }))}
            onChangeSchedule={(sched) => setEditForm((f) => ({ ...f, diet_schedule: sched }))}
          />
        </div>

        {/* Client Profile Status Checkbox */}
        <div style={{ marginBottom: 16 }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 700, color: 'var(--color-text)', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={editForm.is_active}
              onChange={(e) => setEditForm((f) => ({ ...f, is_active: e.target.checked }))}
            />
            Active Client Profile (uncheck to deactivate client)
          </label>
        </div>

        {/* Subscription section */}
        <div style={{ background: 'var(--color-primary-light)', borderRadius: 14, padding: 14, marginTop: 14, marginBottom: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--color-primary)', textTransform: 'uppercase' }}>Subscription Details</div>
            {editForm.subscription_id && (
              <button
                type="button"
                onClick={() => {
                  const targetSub = (data?.subscriptions || []).find((s: any) => s.id === editForm.subscription_id);
                  setSubToDelete(targetSub || { id: editForm.subscription_id, amount: editForm.sub_amount });
                }}
                style={{
                  background: '#FEE2E2',
                  border: '1px solid #FCA5A5',
                  color: '#DC2626',
                  borderRadius: 6,
                  padding: '4px 10px',
                  fontSize: 11,
                  fontWeight: 700,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 4
                }}
              >
                🗑️ Delete This Plan
              </button>
            )}
          </div>

          {data?.subscriptions && data.subscriptions.length > 0 && (
            <div style={{ marginBottom: 12 }}>
              <label style={fieldLabel}>Select Subscription Plan to Edit</label>
              <select
                value={editForm.subscription_id}
                onChange={(e) => handleSelectSubToEdit(e.target.value)}
                style={{ ...inputSm, background: 'white' }}
              >
                {data.subscriptions.map((s: any) => {
                  const label = s.subscribe_lunch && s.subscribe_dinner ? '🍱+🌙 Lunch & Dinner' : s.subscribe_lunch ? '🍱 Lunch' : s.subscribe_dinner ? '🌙 Dinner' : '🍳 Breakfast';
                  return (
                    <option key={s.id} value={s.id}>
                      {label} — ₹{s.amount} ({s.start_date?.slice(0, 10)} to {s.end_date?.slice(0, 10)}) [{s.status}]
                    </option>
                  );
                })}
              </select>
            </div>
          )}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 10 }}>
            {[
              { label: 'Amount (₹)', key: 'sub_amount', type: 'number', placeholder: 'e.g. 2500' },
              { label: 'Start Date', key: 'start_date', type: 'date' },
              { label: 'End Date', key: 'end_date', type: 'date' },
            ].map(({ label, key, type, placeholder }) => (
              <div key={key}>
                <label style={fieldLabel}>{label}</label>
                <input
                  type={type}
                  placeholder={placeholder}
                  value={(editForm as any)[key]}
                  onChange={(e) => setEditForm((f) => ({ ...f, [key]: e.target.value }))}
                  style={inputSm}
                />
              </div>
            ))}
            <div>
              <label style={fieldLabel}>Plan Status</label>
              <select
                value={editForm.sub_status || 'active'}
                onChange={(e) => setEditForm((f) => ({ ...f, sub_status: e.target.value }))}
                style={{ ...inputSm, background: 'white' }}
              >
                <option value="active">Active</option>
                <option value="expired">Expired</option>
                <option value="cancelled">Cancelled</option>
              </select>
            </div>
          </div>
          {editForm.start_date && editForm.end_date && (
            <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--color-primary)', marginTop: 8 }}>
              {countServiceDays(new Date(editForm.start_date), new Date(editForm.end_date))} service days
            </div>
          )}

          {/* Checkboxes & Box Quantities */}
          <div style={{ display: 'flex', gap: 16, marginTop: 12, flexWrap: 'wrap', alignItems: 'center' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600, color: 'var(--color-text)', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={editForm.subscribe_breakfast}
                  onChange={(e) => setEditForm((f) => ({ ...f, subscribe_breakfast: e.target.checked }))}
                />
                Breakfast ☕
              </label>
              {editForm.subscribe_breakfast && (
                <QuantityStepper
                  ariaLabel="Edit breakfast quantity"
                  value={editForm.breakfast_qty}
                  onChange={(v) => setEditForm((f) => ({ ...f, breakfast_qty: v }))}
                />
              )}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600, color: 'var(--color-text)', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={editForm.subscribe_lunch}
                  onChange={(e) => setEditForm((f) => ({ ...f, subscribe_lunch: e.target.checked }))}
                />
                Lunch 🍱
              </label>
              {editForm.subscribe_lunch && (
                <QuantityStepper
                  ariaLabel="Edit lunch quantity"
                  value={editForm.lunch_qty}
                  onChange={(v) => setEditForm((f) => ({ ...f, lunch_qty: v }))}
                />
              )}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600, color: 'var(--color-text)', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={editForm.subscribe_dinner}
                  onChange={(e) => setEditForm((f) => ({ ...f, subscribe_dinner: e.target.checked }))}
                />
                Dinner 🌙
              </label>
              {editForm.subscribe_dinner && (
                <QuantityStepper
                  ariaLabel="Edit dinner quantity"
                  value={editForm.dinner_qty}
                  onChange={(v) => setEditForm((f) => ({ ...f, dinner_qty: v }))}
                />
              )}
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
          <Button variant="ghost" fullWidth onClick={() => setShowEditModal(false)}>Cancel</Button>
          <Button loading={saving} fullWidth onClick={handleEdit}>Save Changes</Button>
        </div>
      </Modal>

      {/* Bulk Skip Modal */}
      <Modal open={showSkipModal} onClose={() => { setShowSkipModal(false); setError(''); }} maxWidth={480}>
        <h3 style={{ fontSize: 17, fontWeight: 800, color: 'var(--color-text)', marginBottom: 4 }}>Skip Meals for Client</h3>
        <p style={{ fontSize: 13, color: 'var(--color-text-muted)', marginBottom: 16 }}>For {client.name}</p>
        {error && <div style={errorStyle}>{error}</div>}
        
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 10, marginBottom: 12 }}>
          <div>
            <label style={fieldLabel}>Start Date</label>
            <input
              type="date"
              value={skipForm.start_date}
              onChange={(e) => setSkipForm((f) => ({ ...f, start_date: e.target.value }))}
              style={inputSm}
            />
          </div>
          <div>
            <label style={fieldLabel}>End Date</label>
            <input
              type="date"
              value={skipForm.end_date}
              onChange={(e) => setSkipForm((f) => ({ ...f, end_date: e.target.value }))}
              style={inputSm}
            />
          </div>
        </div>

        {skipForm.start_date && skipForm.end_date && (
          <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--color-primary)', marginBottom: 12 }}>
            {countServiceDays(new Date(skipForm.start_date), new Date(skipForm.end_date))} service days will be skipped (excluding Sundays)
          </div>
        )}

        <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--color-text-light)', textTransform: 'uppercase', marginBottom: 10 }}>Select Meals to Skip</div>
        <div style={{ display: 'flex', gap: 16, marginBottom: 16, flexWrap: 'wrap' }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600, color: 'var(--color-text)', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={skipForm.subscribe_breakfast}
              onChange={(e) => setSkipForm((f) => ({ ...f, subscribe_breakfast: e.target.checked }))}
            />
            Breakfast 🍳
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600, color: 'var(--color-text)', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={skipForm.subscribe_lunch}
              onChange={(e) => setSkipForm((f) => ({ ...f, subscribe_lunch: e.target.checked }))}
            />
            Lunch 🍱
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600, color: 'var(--color-text)', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={skipForm.subscribe_dinner}
              onChange={(e) => setSkipForm((f) => ({ ...f, subscribe_dinner: e.target.checked }))}
            />
            Dinner 🌙
          </label>
        </div>

        <div style={{ display: 'flex', gap: 8 }}>
          <Button variant="ghost" fullWidth onClick={() => setShowSkipModal(false)}>Cancel</Button>
          <Button loading={saving} fullWidth onClick={handleSkip}>Save Skips</Button>
        </div>
      </Modal>

      {/* Delete/Deactivate Confirmation Modal */}
      <CustomConfirmModal
        open={showDeleteConfirm}
        onClose={() => setShowDeleteConfirm(false)}
        onConfirm={handleDelete}
        title="Deactivate & Delete Client"
        message={`Are you sure you want to permanently delete client ${client.name}? This will delete all their historical invoices, delivery logs, and profile records from the database.`}
        confirmText="Permanently Delete"
        cancelText="Cancel"
        variant="danger"
        loading={saving}
      />

      {/* Delete Subscription Confirmation Modal */}
      <CustomConfirmModal
        open={!!subToDelete}
        onClose={() => setSubToDelete(null)}
        onConfirm={() => handleDeleteSubscription(subToDelete?.id)}
        title="Delete Subscription Plan"
        message={subToDelete ? `Are you sure you want to permanently delete this ${subToDelete.subscribe_lunch && subToDelete.subscribe_dinner ? 'Lunch & Dinner' : subToDelete.subscribe_lunch ? 'Lunch' : subToDelete.subscribe_dinner ? 'Dinner' : subToDelete.subscribe_breakfast ? 'Breakfast' : 'meal'} subscription plan (₹${subToDelete.amount || ''})? This will remove the subscription and stop daily deliveries for this plan.` : ''}
        confirmText="Delete Plan"
        cancelText="Cancel"
        variant="danger"
        loading={deletingSub}
      />

      {/* Cancel Single Meal Confirmation Modal */}
      <CustomConfirmModal
        open={!!mealToCancel}
        onClose={() => setMealToCancel(null)}
        onConfirm={handleCancelSingleMeal}
        title={mealToCancel && mealToCancel.currentQty > 1 ? `Reduce daily ${mealToCancel.meal} boxes` : `Cancel Only ${mealToCancel?.meal || ''}`}
        message={
          mealToCancel
            ? mealToCancel.currentQty > 1
              ? `Reduce ${mealToCancel.meal} boxes from ${mealToCancel.currentQty} to ${mealToCancel.currentQty - 1} for ${client.name}? This changes the regular plan from today onward. Completed deliveries stay unchanged. Use Today to change one date only.`
              : `Cancel only ${mealToCancel.meal} from this subscription for ${client.name}? Other active meals in the plan will keep running normally, and pending ${mealToCancel.meal} deliveries from today onward will be removed.`
            : ''
        }
        confirmText={mealToCancel && mealToCancel.currentQty > 1 ? `Reduce daily ${mealToCancel.meal}` : `Cancel ${mealToCancel?.meal || 'Meal'}`}
        cancelText="Keep Meal"
        variant="danger"
        loading={cancellingMeal}
      />

      {/* Admin Payment Proof Upload Modal */}
      <PaymentProofModal
        open={!!selectedPayment}
        payment={selectedPayment}
        clientName={client.name}
        onClose={() => setSelectedPayment(null)}
        onSaved={() => {
          invalidateCache('/api/admin/clients');
          void refreshCache(`/api/admin/clients/${id}`);
        }}
      />
    </div>
  );
}

// Styling Constants
const cardStyle: React.CSSProperties = {
  background: 'white',
  border: '1.5px solid var(--color-border)',
  borderRadius: 20,
  padding: 20,
};

const cardTitleStyle: React.CSSProperties = {
  fontSize: 14,
  fontWeight: 800,
  color: 'var(--color-primary)',
  margin: '0 0 16px',
  borderBottom: '1px solid var(--color-border)',
  paddingBottom: 10,
};

const actionCardStyle: React.CSSProperties = {
  background: 'white',
  border: '1.5px solid var(--color-border)',
  borderRadius: 16,
  padding: 16,
  display: 'flex',
  flexDirection: 'column',
  gap: 10,
  alignItems: 'flex-start',
  justifyContent: 'space-between',
};

const actionCardTitle: React.CSSProperties = {
  fontSize: 14,
  fontWeight: 850,
  color: 'var(--color-text)',
  margin: 0,
};

const actionCardDesc: React.CSSProperties = {
  fontSize: 12,
  color: 'var(--color-text-muted)',
  margin: 0,
  lineHeight: 1.5,
};

const infoRowStyle: React.CSSProperties = {
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  paddingBottom: 8,
  borderBottom: '1px dashed var(--color-border)',
};

const labelStyle: React.CSSProperties = {
  color: 'var(--color-text-light)',
  fontWeight: 600,
};

const valueStyle: React.CSSProperties = {
  fontWeight: 700,
  color: 'var(--color-text)',
};

const emptyLogStyle: React.CSSProperties = {
  color: 'var(--color-text-muted)',
  fontSize: 12,
  fontStyle: 'italic',
  textAlign: 'center',
  padding: '24px 0',
};

const logItemStyle: React.CSSProperties = {
  background: 'var(--color-bg)',
  border: '1px solid var(--color-border)',
  borderRadius: 12,
  padding: '10px 14px',
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
};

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
