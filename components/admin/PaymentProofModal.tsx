'use client';

import React, { useEffect, useState } from 'react';
import Modal from '@/components/ui/Modal';
import Button from '@/components/ui/Button';

export interface PaymentRecord {
  id: string;
  month: number;
  year: number;
  amount: number | string | null;
  paid_amount?: number | string | null;
  paid_amount_unverified?: boolean;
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
  const [reference, setReference] = useState(payment.status === 'unpaid' && Number(payment.paid_amount || 0) > 0 ? '' : payment.payment_reference || '');
  const [notes, setNotes] = useState(payment.status === 'unpaid' && Number(payment.paid_amount || 0) > 0 ? '' : payment.payment_notes || '');
  const [proofImage, setProofImage] = useState<string | null>(null);
  const [proofChanged, setProofChanged] = useState(false);
  const [history, setHistory] = useState<Array<{ id: number; paid_amount: number | string; settled_at?: string | null; payment_method?: string | null; payment_reference?: string | null; proof_image?: string | null }>>([]);
  const [installments, setInstallments] = useState<Array<{ id: string; amount: number | string; recorded_at: string; voided_at?: string | null; payment_method?: string | null; payment_reference?: string | null; payment_notes?: string | null; proof_image?: string | null }>>([]);
  const [installmentAmount, setInstallmentAmount] = useState(String(Math.max(0, Number(payment.amount || 0) - Number(payment.paid_amount || 0))));
  const [installmentId] = useState(() => crypto.randomUUID());
  const [loadingProof, setLoadingProof] = useState(true);
  const [processing, setProcessing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [verifiedPaid, setVerifiedPaid] = useState(String(payment.paid_amount ?? 0));
  const [err, setErr] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function loadProof() {
      try {
        const res = await fetch(`/api/admin/payments/${encodeURIComponent(payment.id)}`, { signal, cache: 'no-store' });
        const json = await res.json();
        if (!res.ok || !json.success) throw new Error();
        if (!signal.aborted) { setProofImage(json.data.proof_image); setHistory(json.data.history || []); setInstallments(json.data.installments || []); }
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
    const recording = nextStatus === 'paid' && payment.status === 'unpaid';
    const value = Number(installmentAmount);
    if (recording && (!installmentAmount.trim() || !Number.isFinite(value) || value <= 0 || value > Number(payment.amount || 0) - Number(payment.paid_amount || 0))) {
      setErr('Enter an amount greater than zero and no more than the remaining balance.');
      return;
    }
    setSaving(true);
    setErr('');
    try {
      const res = await fetch(`/api/admin/payments/${encodeURIComponent(payment.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: nextStatus,
          expected_amount: Number(payment.amount || 0),
          expected_paid_amount: Number(payment.paid_amount || 0),
          payment_method: method,
          payment_reference: reference.trim() || null,
          payment_notes: notes.trim() || null,
          proof_image: proofChanged ? proofImage : undefined,
          ...(recording ? { installment_amount: value, installment_id: installmentId } : {}),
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

  async function saveVerifiedAmount() {
    if (!verifiedPaid.trim() || !Number.isFinite(Number(verifiedPaid)) || Number(verifiedPaid) < 0) {
      setErr('Enter a valid non-negative paid amount.');
      return;
    }
    setSaving(true); setErr('');
    try {
      const res = await fetch(`/api/admin/payments/${encodeURIComponent(payment.id)}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: payment.status, expected_amount: Number(payment.amount || 0), expected_paid_amount: Number(payment.paid_amount || 0), verified_paid_amount: Number(verifiedPaid) }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || 'Could not save the verified amount.');
      onSaved(); onClose();
    } catch (error) { setErr(error instanceof Error ? error.message : 'Could not save the verified amount.'); }
    finally { setSaving(false); }
  }

  async function reverseInstallment(id: string) {
    if (saving || !window.confirm('Reverse this payment entry? The remaining balance will increase. The entry will stay in the history.')) return;
    setSaving(true); setErr('');
    try {
      const res = await fetch(`/api/admin/payments/${encodeURIComponent(payment.id)}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: payment.status, expected_amount: Number(payment.amount || 0), expected_paid_amount: Number(payment.paid_amount || 0), void_installment_id: id }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || 'Could not reverse this payment.');
      onSaved(); onClose();
    } catch (error) { setErr(error instanceof Error ? error.message : 'Could not reverse this payment.'); }
    finally { setSaving(false); }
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
        <p style={{ fontSize: 12.5 }}>
          Recorded paid ₹{Number(payment.paid_amount || 0).toLocaleString('en-IN')} ·
          {' '}Remaining ₹{Math.max(0, Number(payment.amount || 0) - Number(payment.paid_amount || 0)).toLocaleString('en-IN')}
          {Number(payment.paid_amount || 0) > Number(payment.amount || 0) && ` · Credit ₹${(Number(payment.paid_amount) - Number(payment.amount || 0)).toLocaleString('en-IN')}`}
        </p>
        {payment.paid_amount_unverified && <div role="alert" style={{ color: '#92400E', fontSize: 12.5 }}>
          <p>This earlier payment record needs review. Check the actual receipt, then enter the total received.</p>
          <label htmlFor="verified-paid">Verified total received (₹)</label>
          <input id="verified-paid" type="number" min="0" step="0.01" value={verifiedPaid} onChange={e => setVerifiedPaid(e.target.value)} style={inp} />
          <Button type="button" size="sm" disabled={processing} loading={saving} onClick={saveVerifiedAmount}>Save verified amount</Button>
        </div>}
        {payment.status === 'unpaid' && Number(payment.paid_amount || 0) > 0 && (
          <p style={{ fontSize: 12.5, color: '#92400E' }}>Any existing receipt belongs to the earlier payment. Enter only the new amount received.</p>
        )}

        {err && (
          <div style={{ background: '#FEF2F2', border: '1px solid #FECACA', color: '#991B1B', padding: '8px 10px', borderRadius: 8, fontSize: 12, marginBottom: 12 }}>
            {err}
          </div>
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 14 }}>
          {payment.status === 'unpaid' && <div>
            <label htmlFor="installment-amount" style={lbl}>Amount received now (₹)</label>
            <input id="installment-amount" type="number" min="0.01" step="0.01" value={installmentAmount} onChange={e => setInstallmentAmount(e.target.value)} style={inp} />
          </div>}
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
                {payment.status === 'unpaid' && !proofChanged && <p style={{ fontSize: 12, padding: 8 }}>Earlier receipt. Upload a new image to attach it to this payment.</p>}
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
          {history.length > 0 && <details>
            <summary>Previous payment records ({history.length})</summary>
            {history.map(entry => <div key={entry.id} style={{ padding: 8, borderBottom: '1px solid #ddd', fontSize: 12 }}>
              Paid ₹{Number(entry.paid_amount).toLocaleString('en-IN')}{entry.settled_at ? ` · ${String(entry.settled_at).slice(0, 10)}` : ''}{entry.payment_method ? ` · ${entry.payment_method}` : ''}{entry.payment_reference ? ` · ${entry.payment_reference}` : ''}
              {entry.proof_image && <img src={entry.proof_image} alt="Previous payment receipt" style={{ display: 'block', maxWidth: '100%', maxHeight: 180 }} />}
            </div>)}
          </details>}
          {installments.length > 0 && <details open>
            <summary>Recorded payments ({installments.length})</summary>
            {installments.map(entry => <div key={entry.id} style={{ padding: 8, borderBottom: '1px solid #ddd', fontSize: 12 }}>
              ₹{Number(entry.amount).toLocaleString('en-IN')} · {new Date(entry.recorded_at).toLocaleDateString('en-IN')}{entry.payment_method ? ` · ${entry.payment_method}` : ''}{entry.payment_reference ? ` · ${entry.payment_reference}` : ''}{entry.voided_at ? ' · Reversed' : ''}
              {entry.payment_notes && <div>{entry.payment_notes}</div>}
              {entry.proof_image && <img src={entry.proof_image} alt="Payment receipt" style={{ display: 'block', maxWidth: '100%', maxHeight: 180 }} />}
              {!entry.voided_at && <button type="button" disabled={saving} onClick={() => reverseInstallment(entry.id)} style={{ display: 'block', marginTop: 6 }}>Reverse payment</button>}
            </div>)}
          </details>}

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
              disabled={processing || loadingProof || installments.some(entry => !entry.voided_at)} loading={saving}
              onClick={() => submitStatus('unpaid')}
              style={{ color: '#B91C1C', borderColor: '#FECACA' }}
            >
              Mark Unpaid
            </Button>
          )}
          <Button type="button" size="sm" disabled={processing || loadingProof || payment.paid_amount_unverified} loading={saving} onClick={() => submitStatus('paid')}>
            {payment.status === 'paid' ? 'Update Proof / Save' : '✓ Record Payment'}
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
