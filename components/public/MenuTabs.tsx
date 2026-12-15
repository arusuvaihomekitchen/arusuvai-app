'use client';

import React, { useState } from 'react';
import MenuDayCard from './MenuDayCard';

interface MenuRow {
  menu_type: string;
  day_of_week: string;
  meal_type: string;
  items: string[];
  alt_title?: string;
  alt_items?: string[];
  is_veg_override: boolean;
}

interface MenuTabsProps {
  menuRows: MenuRow[];
  dateRange: string;
}

const PACKAGES = [
  { id: 'veg_breakfast', label: 'Veg Breakfast', menuType: 'veg', mealType: 'Breakfast', icon: '🍳' },
  { id: 'non_veg_breakfast', label: 'Non-Veg Breakfast', menuType: 'non_veg', mealType: 'Breakfast', icon: '🍖' },
  { id: 'veg_lunch', label: 'Veg Lunch', menuType: 'veg', mealType: 'Lunch', icon: '🌿' },
  { id: 'non_veg_lunch', label: 'Non-Veg Lunch', menuType: 'non_veg', mealType: 'Lunch', icon: '🍗' },
  { id: 'premium_lunch', label: 'Premium Non-Veg Lunch', menuType: 'premium_non_veg', mealType: 'Lunch', icon: '👑' },
  { id: 'veg_dinner', label: 'Veg Dinner', menuType: 'veg', mealType: 'Dinner', icon: '🌿' },
  { id: 'non_veg_dinner', label: 'Non-Veg Dinner', menuType: 'non_veg', mealType: 'Dinner', icon: '🍗' },
];

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export default function MenuTabs({ menuRows, dateRange }: MenuTabsProps) {
  const [activeTab, setActiveTab] = useState<'Breakfast' | 'Lunch' | 'Dinner'>('Lunch');
  const [dietFilter, setDietFilter] = useState<'all' | 'veg' | 'non_veg' | 'premium_non_veg'>('all');
  const todayDayName = new Date().toLocaleDateString('en-US', { weekday: 'long', timeZone: 'Asia/Kolkata' });
  const fallback = ['Menu not set yet'];

  const mealPackages = PACKAGES.filter((p) => p.mealType === activeTab);
  const visiblePkgs = dietFilter === 'all' ? mealPackages : mealPackages.filter((p) => p.menuType === dietFilter);

  return (
    <div>
      <style>{`
        @keyframes subtle-sparkle {
          0% {
            box-shadow: 0 4px 12px rgba(44, 94, 46, 0.08), inset 4px 0 0 #2C5E2E;
            background-color: #F2FCEE;
          }
          50% {
            box-shadow: 0 4px 24px rgba(74, 222, 128, 0.4), inset 4px 0 0 #4ADE80;
            background-color: #E8F5E9;
          }
          100% {
            box-shadow: 0 4px 12px rgba(44, 94, 46, 0.08), inset 4px 0 0 #2C5E2E;
            background-color: #F2FCEE;
          }
        }
        .row-today-sparkle {
          animation: subtle-sparkle 2.5s infinite ease-in-out;
          position: relative;
          z-index: 10;
          transform: scale(1);
          border-radius: 8px;
        }
        .menu-desktop-table { display: block; }
        .menu-mobile-cards { display: none; }
        @media (max-width: 720px) {
          .menu-desktop-table { display: none; }
          .menu-mobile-cards { display: flex; flex-direction: column; gap: 14px; }
        }
      `}</style>
      <div style={{ marginBottom: 24 }}>
        <h2 style={{ fontSize: 26, fontWeight: 800, color: '#1A2E1A', marginBottom: 8, letterSpacing: '-0.02em' }}>Full Weekly Schedule</h2>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <p style={{ fontSize: 14.5, color: '#5C6E5C', margin: 0 }}>View all our meal options for the entire week at a glance.</p>
          <span style={{ fontSize: 12, fontWeight: 800, color: '#E8A020', background: '#FFF7ED', padding: '4px 10px', borderRadius: 100, textTransform: 'uppercase', letterSpacing: '0.1em' }}>
            {dateRange}
          </span>
        </div>
      </div>

      {/* Meal type tabs */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 14, padding: 4, background: '#F8F9FA', borderRadius: 12, width: '100%', maxWidth: 520, border: '1px solid #E8E2D5', flexWrap: 'wrap' }}>
        {(['Breakfast', 'Lunch', 'Dinner'] as const).map((meal) => (
          <button
            key={meal}
            type="button"
            onClick={() => {
              setActiveTab(meal);
              if (meal !== 'Lunch' && dietFilter === 'premium_non_veg') setDietFilter('all');
            }}
            style={{
              flex: '1 1 auto',
              padding: '10px 14px',
              border: 'none',
              background: activeTab === meal ? 'white' : 'transparent',
              color: activeTab === meal ? '#1A2E1A' : '#5C6E5C',
              borderRadius: 8,
              fontWeight: 800,
              fontSize: 14,
              cursor: 'pointer',
              boxShadow: activeTab === meal ? '0 2px 8px rgba(0,0,0,0.05)' : 'none',
              transition: 'all 0.2s',
              whiteSpace: 'nowrap',
            }}
          >
            {meal === 'Breakfast' ? '🍳 Breakfast' : meal === 'Lunch' ? '🍱 Lunch' : '🌙 Dinner'}
          </button>
        ))}
      </div>

      {/* Diet quick filter pills — eliminates having to scroll sideways on mobile */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 20, flexWrap: 'wrap' }}>
        {([
          { k: 'all' as const, label: 'All Diets' },
          { k: 'veg' as const, label: '🌿 Veg' },
          { k: 'non_veg' as const, label: '🍗 Non-Veg' },
          ...(activeTab === 'Lunch' ? [{ k: 'premium_non_veg' as const, label: '👑 Premium Non-Veg' }] : []),
        ]).map((d) => {
          const active = dietFilter === d.k;
          return (
            <button
              key={d.k}
              type="button"
              onClick={() => setDietFilter(d.k)}
              style={{
                padding: '7px 14px',
                borderRadius: 999,
                fontSize: 12.5,
                fontWeight: 700,
                cursor: 'pointer',
                border: active ? '1.5px solid #2C5E2E' : '1px solid #D1D5DB',
                background: active ? '#EEF7EE' : 'white',
                color: active ? '#166534' : '#4B5563',
              }}
            >
              {d.label}
            </button>
          );
        })}
      </div>

      {/* Mobile-friendly vertical cards (no horizontal scroll needed) */}
      <div className="menu-mobile-cards">
        {DAYS.map((day) => {
          const isToday = day === todayDayName;
          return (
            <div
              key={day}
              className={isToday ? 'row-today-sparkle' : ''}
              style={{
                background: 'white',
                border: isToday ? '1.5px solid #2C5E2E' : '1px solid #E8E2D5',
                borderRadius: 16,
                padding: 16,
                boxShadow: '0 4px 16px rgba(0,0,0,0.03)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12, paddingBottom: 8, borderBottom: '1px solid #F0ECE1' }}>
                <span style={{ fontSize: 17, fontWeight: 800, color: isToday ? '#166534' : '#1A2E1A' }}>{day}</span>
                {isToday && (
                  <span style={{ fontSize: 10.5, fontWeight: 800, color: '#fff', background: '#2C5E2E', padding: '3px 9px', borderRadius: 999, textTransform: 'uppercase' }}>
                    Today
                  </span>
                )}
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {visiblePkgs.map((pkg) => {
                  const rowData = menuRows.find(r => r.menu_type === pkg.menuType && r.meal_type === pkg.mealType && r.day_of_week === day);
                  const items = rowData?.items?.length ? rowData.items : fallback;
                  const altItems = rowData?.alt_items?.length ? rowData.alt_items : [];
                  const isVegOverride = rowData?.is_veg_override;
                  const isNV = pkg.menuType.includes('non_veg');
                  return (
                    <div
                      key={pkg.id}
                      style={{
                        background: isNV ? '#FFFDFB' : '#F9FDF9',
                        border: `1px solid ${isNV ? '#FDE68A' : '#DCFCE7'}`,
                        borderRadius: 12,
                        padding: 12,
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
                        <span style={{ fontWeight: 800, fontSize: 13.5, color: '#1A2E1A' }}>
                          {pkg.icon} {pkg.label}
                        </span>
                        {isVegOverride && (
                          <span style={{ padding: '2px 8px', background: '#EBF5EB', color: '#2C5E2E', fontSize: 10.5, fontWeight: 800, borderRadius: 999 }}>
                            🌿 Veg Only
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: 13.5, color: '#374151', lineHeight: 1.5 }}>
                        {items.join(', ')}
                      </div>
                      {altItems.length > 0 && (
                        <div style={{ marginTop: 8, padding: '8px 10px', borderRadius: 8, background: '#FFFBEB', border: '1px solid #FDE68A' }}>
                          <div style={{ fontSize: 10.5, fontWeight: 800, color: '#92400E', textTransform: 'uppercase', marginBottom: 2 }}>
                            🔄 Alternative Complete Meal{rowData?.alt_title ? `: ${rowData.alt_title}` : ''}
                          </div>
                          <div style={{ fontSize: 12, color: '#78350F' }}>
                            {altItems.join(', ')}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      {/* Desktop side-by-side table */}
      <div className="menu-desktop-table" style={{ overflowX: 'auto', background: 'white', border: '1px solid #E8E2D5', borderRadius: 20, boxShadow: '0 12px 32px rgba(0,0,0,0.04)' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead>
            <tr style={{ background: '#F8F9FA' }}>
              <th style={{ padding: '20px 24px', textAlign: 'left', fontSize: 13, fontWeight: 800, color: '#1A2E1A', textTransform: 'uppercase', letterSpacing: '0.05em', width: '120px', borderBottom: '2px solid #E8E2D5' }}>Day</th>
              {visiblePkgs.map(pkg => (
                <th key={pkg.id} style={{ padding: '20px 16px', textAlign: 'left', fontSize: 14, fontWeight: 800, color: '#1A2E1A', width: `${100 / visiblePkgs.length}%`, borderBottom: '2px solid #E8E2D5' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontSize: 18 }}>{pkg.icon}</span>
                    {pkg.label}
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {DAYS.map((day, idx) => {
              const isToday = day === todayDayName;
              return (
                <tr key={day} className={isToday ? "row-today-sparkle" : ""} style={{ 
                  borderBottom: idx === DAYS.length - 1 ? 'none' : '1px solid #F0F0F0',
                }}>
                  <td style={{ 
                    padding: '24px', fontWeight: 800, color: isToday ? '#166534' : '#1A2E1A', 
                    borderRight: '1px solid #F0F0F0', verticalAlign: 'top', 
                    background: isToday ? 'transparent' : '#FDFDFD',
                  }}>
                    <div style={{ fontSize: 16 }}>{day}</div>
                    {isToday && (
                      <div style={{ display: 'inline-block', fontSize: 10, color: '#fff', background: '#2C5E2E', padding: '4px 8px', borderRadius: 6, marginTop: 8, textTransform: 'uppercase', letterSpacing: '0.08em', fontWeight: 800 }}>
                        Today
                      </div>
                    )}
                  </td>
                  {visiblePkgs.map(pkg => {
                    const rowData = menuRows.find(r => r.menu_type === pkg.menuType && r.meal_type === pkg.mealType && r.day_of_week === day);
                    const items = rowData?.items?.length ? rowData.items : fallback;
                    const altItems = rowData?.alt_items?.length ? rowData.alt_items : [];
                    const isVegOverride = rowData?.is_veg_override;
                    return (
                      <td key={pkg.id} style={{ padding: '24px 16px', verticalAlign: 'top', borderRight: pkg.id !== visiblePkgs[visiblePkgs.length-1].id ? '1px dashed #F0F0F0' : 'none' }}>
                        <ul style={{ margin: 0, padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 8 }}>
                          {items.map((item, i) => (
                            <li key={i} style={{ fontSize: 14, color: '#4A5568', lineHeight: 1.5, display: 'flex', gap: 8 }}>
                              <span style={{ color: '#A0AEC0' }}>•</span>
                              <span>{item}</span>
                            </li>
                          ))}
                        </ul>
                        {altItems.length > 0 && (
                          <div style={{
                            marginTop: 12,
                            padding: '10px 12px',
                            borderRadius: 10,
                            background: '#FFFBEB',
                            border: '1px solid #FDE68A',
                          }}>
                            <div style={{ fontSize: 11, fontWeight: 800, color: '#92400E', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 4 }}>
                              🔄 Alternative Complete Meal{rowData?.alt_title ? `: ${rowData.alt_title}` : ''}
                            </div>
                            <div style={{ fontSize: 12.5, color: '#78350F', lineHeight: 1.45 }}>
                              {altItems.join(', ')}
                            </div>
                          </div>
                        )}
                        {isVegOverride && (
                          <div style={{ 
                            display: 'inline-block', marginTop: 12, padding: '4px 10px', 
                            background: '#EBF5EB', color: '#2C5E2E', fontSize: 11, fontWeight: 800, borderRadius: 100, border: '1px solid #C8D8C8'
                          }}>
                            🌿 Veg Only
                          </div>
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
