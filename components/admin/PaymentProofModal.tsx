'use client';

import React, { useEffect, useState } from 'react';
import Modal from '@/components/ui/Modal';
import Button from '@/components/ui/Button';

export interface PaymentRecord {
  id: string;
  month: number;
  year: number;
  amount: number | string | null;
  status: 'paid' | 'unpaid';
  settled_at?: string | null;
  payment_method?: string | null;
  payment_reference?: string | null;
  payment_notes?: string | null;
  has_proof?: boolean;
}

interface PaymentProofModalProps {
  open: boolean;
  payment: PaymentRecord | null;
  clientName: string;
  onClose: () => void;
  onSaved: () => void;
}

function compressImageToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read file'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file'));
      img.onload = () => {
        const maxDim = 1200;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(String(reader.result));
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.8));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export default function PaymentProofModal(props: PaymentProofModalProps) {
  if (!props.open || !props.payment) return null;
  return <PaymentForm key={props.payment.id} {...props} payment={props.payment} />;
}

function PaymentForm({
  open,
  payment,
  clientName,
  onClose,
  onSaved,
}: PaymentProofModalProps & { payment: PaymentRecord }) {
  const [method, setMethod] = useState(payment.payment_method || 'UPI');
  const [reference, setReference] = useState(payment.payment_reference || '');
  const [notes, setNotes] = useState(payment.payment_notes || '');
  const [proofImage, setProofImage] = useState<string | null>(null);
  const [proofChanged, setProofChanged] = useState(false);
  const [loadingProof, setLoadingProof] = useState(Boolean(payment.has_proof));
  const [processing, setProcessing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!payment.has_proof) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function loadProof() {
      try {
        const res = await fetch(`/api/admin/payments/${encodeURIComponent(payment.id)}`, { signal, cache: 'no-store' });
        const json = await res.json();
        if (!res.ok || !json.success) throw new Error();
        if (!signal.aborted) setProofImage(json.data.proof_image);
      } catch {
        if (!signal.aborted) setErr('Could not load the receipt. Reopen to retry or upload a replacement.');
      } finally {
        if (!signal.aborted) setLoadingProof(false);
      }
    }
    void loadProof();
    return () => controller.abort();
  }, [payment.id, payment.has_proof]);

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setProcessing(true);
    setErr('');
    try {
      const dataUrl = await compressImageToDataUrl(file);
      setProofImage(dataUrl);
      setProofChanged(true);
    } catch {
      setErr('Could not process the selected image.');
    } finally {
      setProcessing(false);
    }
  }

  async function submitStatus(nextStatus: 'paid' | 'unpaid') {
    if (processing || saving) return;
    setSaving(true);
    setErr('');
    try {
      const res = await fetch(`/api/admin/payments/${encodeURIComponent(payment.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: nextStatus,
          payment_method: method,
          payment_reference: reference.trim() || null,
          payment_notes: notes.trim() || null,
          proof_image: proofChanged ? proofImage : undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setErr(json.error || 'Could not update payment.');
        return;
      }
      onSaved();
      onClose();
    } catch {
      setErr('Could not update payment. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  const monthName = new Date(payment.year, payment.month - 1, 1).toLocaleDateString('en-IN', {
    month: 'short',
    year: 'numeric',
  });

  return (
    <Modal open={open} onClose={onClose} maxWidth={480}>
      <div>
        <h3 style={{ margin: '0 0 4px', fontSize: 17, fontWeight: 800, color: 'var(--color-text)' }}>
          💳 Payment Details &amp; Proof
        </h3>
        <p style={{ margin: '0 0 14px', fontSize: 12.5, color: 'var(--color-text-muted)' }}>
          {clientName} · {monthName} · <strong>₹{Number(payment.amount || 0).toLocaleString('en-IN')}</strong>
        </p>

        {err && (
          <div style={{ background: '#FEF2F2', border: '1px solid #FECACA', color: '#991B1B', padding: '8px 10px', borderRadius: 8, fontSize: 12, marginBottom: 12 }}>
            {err}
          </div>
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 14 }}>
          <div>
            <label style={lbl}>Payment Mode</label>
            <select value={method} onChange={(e) => setMethod(e.target.value)} style={inp}>
              <option value="UPI">UPI (GPay / PhonePe / Paytm)</option>
              <option value="Bank Transfer">Bank Transfer (IMPS / NEFT)</option>
              <option value="Cash">Cash</option>
            </select>
          </div>

          <div>
            <label style={lbl}>Transaction / UTR Reference (Optional)</label>
            <input
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              placeholder="e.g. UTR 412345678901"
              style={inp}
            />
          </div>

          <div>
            <label style={lbl}>Upload Payment Screenshot (Admin Only)</label>
            {loadingProof && <div role="status">Loading receipt…</div>}
            <input disabled={loadingProof || processing || saving} type="file" accept="image/*" onChange={handleFileChange} style={{ fontSize: 12.5 }} />
            {proofImage && (
              <div style={{ marginTop: 8, border: '1px solid var(--color-border)', borderRadius: 10, overflow: 'hidden', background: '#F9FAFB' }}>
                <img src={proofImage} alt="Payment proof" style={{ width: '100%', maxHeight: 220, objectFit: 'contain', display: 'block' }} />
                <div style={{ padding: '6px 10px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11 }}>
                  <span style={{ color: '#166534', fontWeight: 700 }}>✓ Screenshot attached</span>
                  <button
                    type="button"
                    disabled={saving || processing}
                    onClick={() => { setProofImage(null); setProofChanged(true); }}
                    style={{ background: 'none', border: 'none', color: '#DC2626', fontWeight: 700, cursor: 'pointer', fontSize: 11 }}
                  >
                    Remove
                  </button>
                </div>
              </div>
            )}
          </div>

          <div>
            <label style={lbl}>Notes (Optional)</label>
            <input
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Verified on WhatsApp"
              style={inp}
            />
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            Close
          </Button>
          {payment.status === 'paid' && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={processing} loading={saving}
              onClick={() => submitStatus('unpaid')}
              style={{ color: '#B91C1C', borderColor: '#FECACA' }}
            >
              Mark Unpaid
            </Button>
          )}
          <Button type="button" size="sm" disabled={processing} loading={saving} onClick={() => submitStatus('paid')}>
            {payment.status === 'paid' ? 'Update Proof / Save' : '✓ Save Proof & Mark Paid'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

const lbl: React.CSSProperties = {
  display: 'block',
  fontSize: 11,
  fontWeight: 700,
  color: 'var(--color-text-muted)',
  textTransform: 'uppercase',
  marginBottom: 4,
};

const inp: React.CSSProperties = {
  width: '100%',
  padding: '8px 10px',
  borderRadius: 8,
  border: '1.5px solid var(--color-border)',
  fontSize: 13,
  boxSizing: 'border-box',
};
