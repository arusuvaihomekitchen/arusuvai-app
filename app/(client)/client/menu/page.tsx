'use client';

import React, { useEffect, useState } from 'react';
import MenuTabs from '@/components/public/MenuTabs';

interface MenuRow {
  menu_type: string;
  day_of_week: string;
  meal_type: string;
  items: string[];
  alt_title?: string;
  alt_items?: string[];
  is_veg_override: boolean;
}

export default function ClientMenuPage() {
  const [menuRows, setMenuRows] = useState<MenuRow[]>([]);
  const [dateRange, setDateRange] = useState('This Week');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function loadMenu() {
      try {
        const [vegRes, nvRes] = await Promise.all([
          fetch('/api/public/menu?type=veg', { cache: 'no-store' }),
          fetch('/api/public/menu?type=non_veg', { cache: 'no-store' }),
        ]);
        const vegJson = await vegRes.json();
        const nvJson = await nvRes.json();
        const combined: MenuRow[] = [
          ...(Array.isArray(vegJson.data) ? vegJson.data : []),
          ...(Array.isArray(nvJson.data) ? nvJson.data : []),
        ];
        setMenuRows(combined);
        if (vegJson.dateRange) {
          setDateRange(vegJson.dateRange);
        }
      } catch {
        // Silent fallback
      } finally {
        setLoading(false);
      }
    }
    loadMenu();
  }, []);

  if (loading) {
    return (
      <div style={{ textAlign: 'center', padding: 40, color: 'var(--color-text-light)' }}>
        Loading weekly menu…
      </div>
    );
  }

  return (
    <div style={{ animation: 'fadeIn 0.3s ease' }}>
      <MenuTabs menuRows={menuRows} dateRange={dateRange} />
    </div>
  );
}
