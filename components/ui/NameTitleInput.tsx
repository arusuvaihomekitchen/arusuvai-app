'use client';

import React from 'react';
import type { NameTitle } from '@/lib/nameTitle';

interface NameTitleInputProps {
  title: NameTitle;
  name: string;
  onTitleChange: (title: NameTitle) => void;
  onNameChange: (name: string) => void;
  placeholder?: string;
  requiredTitle?: boolean;
  requiredName?: boolean;
  selectWidth?: number;
  inputStyle: React.CSSProperties;
}

export default function NameTitleInput({
  title,
  name,
  onTitleChange,
  onNameChange,
  placeholder = 'Enter full name',
  requiredTitle = false,
  requiredName = false,
  selectWidth = 86,
  inputStyle,
}: NameTitleInputProps) {
  return (
    <div style={{ display: 'flex', gap: 8 }}>
      <select
        aria-label="Title"
        required={requiredTitle}
        value={title}
        onChange={(e) => onTitleChange(e.target.value as NameTitle)}
        style={{
          ...inputStyle,
          width: selectWidth,
          flexShrink: 0,
          cursor: 'pointer',
          color: title ? (inputStyle.color || '#111827') : '#6B7280',
        }}
      >
        <option value="" disabled={requiredTitle}>
          Title
        </option>
        <option value="Mr.">Mr.</option>
        <option value="Ms.">Ms.</option>
      </select>
      <input
        type="text"
        required={requiredName}
        value={name}
        onChange={(e) => onNameChange(e.target.value)}
        placeholder={placeholder}
        style={{ ...inputStyle, flex: 1, minWidth: 0 }}
      />
    </div>
  );
}
