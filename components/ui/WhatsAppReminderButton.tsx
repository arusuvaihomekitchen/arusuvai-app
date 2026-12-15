'use client';

import React, { useState } from 'react';
import Modal from './Modal';
import Button from './Button';
import {
  buildRenewalReminderMessage,
  buildWhatsAppUrl,
  type ReminderMessageParams,
  type WhatsAppTemplates,
} from '@/lib/whatsappUtils';

let cachedTemplates: Partial<WhatsAppTemplates> | null = null;

export function clearWhatsAppTemplateCache() {
  cachedTemplates = null;
}

async function loadTemplates(): Promise<Partial<WhatsAppTemplates>> {
  if (cachedTemplates) return cachedTemplates;
  try {
    const res = await fetch('/api/whatsapp-templates', { cache: 'no-store' });
    const json = await res.json();
    if (res.ok && json.success && json.data) {
      cachedTemplates = json.data;
      return json.data;
    }
  } catch {
    // Fallback to defaults silently
  }
  return {};
}

interface WhatsAppReminderButtonProps {
  phone?: string | null;
  reminder: ReminderMessageParams;
  label?: string;
  size?: 'sm' | 'md';
  title?: string;
}

export default function WhatsAppReminderButton({
  phone,
  reminder,
  label = 'WhatsApp Remind',
  size = 'sm',
  title,
}: WhatsAppReminderButtonProps) {
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState(() => buildRenewalReminderMessage(reminder, cachedTemplates || undefined));
  const [copied, setCopied] = useState(false);

  const validUrl = buildWhatsAppUrl(phone, message);
  const hasPhone = Boolean(buildWhatsAppUrl(phone, 'test'));

  async function handleOpen(e: React.MouseEvent) {
    e.stopPropagation();
    e.preventDefault();
    setMessage(buildRenewalReminderMessage(reminder, cachedTemplates || undefined));
    setCopied(false);
    setOpen(true);
    const tpls = await loadTemplates();
    setMessage(buildRenewalReminderMessage(reminder, tpls));
  }

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(message);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard may be unavailable in restricted contexts
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={handleOpen}
        disabled={!hasPhone}
        title={title || (hasPhone ? `Review & send WhatsApp renewal reminder to ${reminder.name}` : 'No valid phone number')}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 5,
          padding: size === 'sm' ? '5px 10px' : '7px 14px',
          borderRadius: 8,
          fontSize: size === 'sm' ? 11.5 : 12.5,
          fontWeight: 700,
          cursor: hasPhone ? 'pointer' : 'not-allowed',
          border: '1.5px solid #86EFAC',
          background: hasPhone ? '#ECFDF5' : '#F3F4F6',
          color: hasPhone ? '#166534' : '#9CA3AF',
          opacity: hasPhone ? 1 : 0.7,
          whiteSpace: 'nowrap',
        }}
      >
        <span>💬</span>
        <span>{label}</span>
      </button>

      <Modal open={open} onClose={() => setOpen(false)}>
        <div onClick={(e) => e.stopPropagation()}>
          <h3 style={{ fontSize: 17, fontWeight: 800, color: 'var(--color-text)', margin: '0 0 6px' }}>
            💬 WhatsApp Renewal Reminder
          </h3>
          <p style={{ fontSize: 12.5, color: 'var(--color-text-muted)', margin: '0 0 14px' }}>
            Review or edit the message for <strong>{reminder.name}</strong> ({phone || 'No phone'}) before opening WhatsApp.
          </p>

          <textarea
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            rows={4}
            style={{
              width: '100%',
              padding: '10px 12px',
              borderRadius: 10,
              border: '1.5px solid var(--color-border)',
              fontSize: 13.5,
              lineHeight: 1.5,
              fontFamily: 'inherit',
              marginBottom: 14,
              resize: 'vertical',
              boxSizing: 'border-box',
            }}
          />

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={handleCopy}>
              {copied ? '✓ Copied' : 'Copy Text'}
            </Button>
            {validUrl && (
              <a
                href={validUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => setOpen(false)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '8px 16px',
                  borderRadius: 10,
                  background: '#16A34A',
                  color: 'white',
                  fontSize: 13,
                  fontWeight: 700,
                  textDecoration: 'none',
                }}
              >
                Open in WhatsApp →
              </a>
            )}
          </div>
        </div>
      </Modal>
    </>
  );
}
