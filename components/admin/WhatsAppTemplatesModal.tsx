'use client';

import React, { useEffect, useState } from 'react';
import Modal from '@/components/ui/Modal';
import Button from '@/components/ui/Button';
import { DEFAULT_WHATSAPP_TEMPLATES } from '@/lib/whatsappUtils';
import { clearWhatsAppTemplateCache } from '@/components/ui/WhatsAppReminderButton';

interface WhatsAppTemplatesModalProps {
  open: boolean;
  onClose: () => void;
}

export default function WhatsAppTemplatesModal({ open, onClose }: WhatsAppTemplatesModalProps) {
  const [reminderTpl, setReminderTpl] = useState(DEFAULT_WHATSAPP_TEMPLATES.whatsapp_reminder_template);
  const [expiredTpl, setExpiredTpl] = useState(DEFAULT_WHATSAPP_TEMPLATES.whatsapp_expired_template);
  const [deliveredTpl, setDeliveredTpl] = useState(DEFAULT_WHATSAPP_TEMPLATES.whatsapp_delivered_template);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setSavedMsg('');
    setError('');
    setLoading(true);
    fetch('/api/whatsapp-templates', { cache: 'no-store' })
      .then((r) => r.json())
      .then((res) => {
        if (res.success && res.data) {
          setReminderTpl(res.data.whatsapp_reminder_template || DEFAULT_WHATSAPP_TEMPLATES.whatsapp_reminder_template);
          setExpiredTpl(res.data.whatsapp_expired_template || DEFAULT_WHATSAPP_TEMPLATES.whatsapp_expired_template);
          setDeliveredTpl(res.data.whatsapp_delivered_template || DEFAULT_WHATSAPP_TEMPLATES.whatsapp_delivered_template);
        }
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [open]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setSavedMsg('');
    setError('');
    try {
      const res = await fetch('/api/admin/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          settings: {
            whatsapp_reminder_template: reminderTpl.trim() || DEFAULT_WHATSAPP_TEMPLATES.whatsapp_reminder_template,
            whatsapp_expired_template: expiredTpl.trim() || DEFAULT_WHATSAPP_TEMPLATES.whatsapp_expired_template,
            whatsapp_delivered_template: deliveredTpl.trim() || DEFAULT_WHATSAPP_TEMPLATES.whatsapp_delivered_template,
          },
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setError(json.error || 'Failed to save templates');
      } else {
        clearWhatsAppTemplateCache();
        setSavedMsg('✓ Templates saved! Future WhatsApp messages will use these.');
      }
    } catch {
      setError('Failed to save templates');
    } finally {
      setSaving(false);
    }
  }

  function handleReset() {
    setReminderTpl(DEFAULT_WHATSAPP_TEMPLATES.whatsapp_reminder_template);
    setExpiredTpl(DEFAULT_WHATSAPP_TEMPLATES.whatsapp_expired_template);
    setDeliveredTpl(DEFAULT_WHATSAPP_TEMPLATES.whatsapp_delivered_template);
    setSavedMsg('');
  }

  return (
    <Modal open={open} onClose={onClose} maxWidth={560}>
      <form onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div>
          <h3 style={{ fontSize: 18, fontWeight: 800, color: 'var(--color-text)', margin: '0 0 4px' }}>
            💬 WhatsApp Message Templates
          </h3>
          <p style={{ fontSize: 12.5, color: 'var(--color-text-muted)', margin: 0 }}>
            Edit the default wording here once — applies automatically whenever Admin or Delivery staff send WhatsApp messages.
          </p>
        </div>

        <div style={{
          background: '#F0FDF4',
          border: '1px solid #BBF7D0',
          borderRadius: 10,
          padding: '8px 12px',
          fontSize: 11.5,
          color: '#166534',
        }}>
          Placeholders you can use: <code>{'{name}'}</code>, <code>{'{plan}'}</code>, <code>{'{days}'}</code>, <code>{'{end_date}'}</code>, <code>{'{meal}'}</code>
        </div>

        {loading ? (
          <div style={{ padding: 20, textAlign: 'center', fontSize: 13, color: 'var(--color-text-muted)' }}>
            Loading templates…
          </div>
        ) : (
          <>
            <div>
              <label style={lbl}>Active Renewal Reminder Message</label>
              <textarea
                rows={3}
                value={reminderTpl}
                onChange={(e) => setReminderTpl(e.target.value)}
                style={txt}
              />
            </div>

            <div>
              <label style={lbl}>Expired Plan Reminder Message</label>
              <textarea
                rows={3}
                value={expiredTpl}
                onChange={(e) => setExpiredTpl(e.target.value)}
                style={txt}
              />
            </div>

            <div>
              <label style={lbl}>After Delivery Notification (Rider → Customer)</label>
              <textarea
                rows={2}
                value={deliveredTpl}
                onChange={(e) => setDeliveredTpl(e.target.value)}
                style={txt}
              />
            </div>
          </>
        )}

        {error && (
          <div style={{ background: '#FEF2F2', color: '#B91C1C', padding: '8px 12px', borderRadius: 8, fontSize: 12.5, fontWeight: 600 }}>
            {error}
          </div>
        )}
        {savedMsg && (
          <div style={{ background: '#DCFCE7', color: '#166534', padding: '8px 12px', borderRadius: 8, fontSize: 12.5, fontWeight: 700 }}>
            {savedMsg}
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginTop: 4 }}>
          <Button type="button" variant="ghost" size="sm" onClick={handleReset}>
            Reset Defaults
          </Button>
          <div style={{ display: 'flex', gap: 8 }}>
            <Button type="button" variant="ghost" size="sm" onClick={onClose}>
              Close
            </Button>
            <Button type="submit" size="sm" loading={saving}>
              💾 Save Templates
            </Button>
          </div>
        </div>
      </form>
    </Modal>
  );
}

const lbl: React.CSSProperties = {
  display: 'block',
  fontSize: 11.5,
  fontWeight: 700,
  color: 'var(--color-text-muted)',
  marginBottom: 4,
};

const txt: React.CSSProperties = {
  width: '100%',
  padding: '9px 11px',
  borderRadius: 10,
  border: '1.5px solid var(--color-border)',
  fontSize: 13,
  lineHeight: 1.45,
  fontFamily: 'inherit',
  boxSizing: 'border-box',
  resize: 'vertical',
};
