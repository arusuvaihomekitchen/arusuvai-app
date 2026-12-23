'use client';

import React, { useState } from 'react';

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

const MEAL_TABS = [
  { id: 'Breakfast' as const, label: 'Breakfast', icon: '☕' },
  { id: 'Lunch' as const, label: 'Lunch', icon: '🍱' },
  { id: 'Dinner' as const, label: 'Dinner', icon: '🌙' },
];

const DAYS = [
  { full: 'Monday', short: 'Mon' },
  { full: 'Tuesday', short: 'Tue' },
  { full: 'Wednesday', short: 'Wed' },
  { full: 'Thursday', short: 'Thu' },
  { full: 'Friday', short: 'Fri' },
  { full: 'Saturday', short: 'Sat' },
] as const;

type DayFull = (typeof DAYS)[number]['full'];

const DIET_CARDS = [
  {
    menuType: 'veg' as const,
    title: 'Vegetarian Meals',
    icon: '🌿',
    bg: '#F8FCF8',
    border: '#CFE3CF',
    headerBorder: '#E5F1E5',
    titleColor: '#1A3B1C',
    bulletColor: '#2C5E2E',
  },
  {
    menuType: 'non_veg' as const,
    title: 'Non-Vegetarian Meals',
    icon: '🍗',
    bg: '#FFFBF7',
    border: '#F3DFC8',
    headerBorder: '#F7EBD9',
    titleColor: '#4A2511',
    bulletColor: '#C05621',
  },
];

function getTodayDayInIST(): DayFull | null {
  const name = new Date().toLocaleDateString('en-US', {
    weekday: 'long',
    timeZone: 'Asia/Kolkata',
  });
  const match = DAYS.find((d) => d.full === name);
  return match ? match.full : null;
}

export default function MenuTabs({ menuRows, dateRange }: MenuTabsProps) {
  const todayDayName = getTodayDayInIST();
  const [activeTab, setActiveTab] = useState<'Breakfast' | 'Lunch' | 'Dinner'>('Lunch');
  const [selectedDay, setSelectedDay] = useState<DayFull>(todayDayName ?? 'Monday');
  const fallback = ['Menu not set yet'];
  const isTodaySelected = selectedDay === todayDayName;

  return (
    <div>
      <style>{`
        .menu-cards-grid {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: 18px;
        }
        .menu-days-row {
          display: grid;
          grid-template-columns: repeat(6, minmax(0, 1fr));
          gap: 8px;
          width: 100%;
          max-width: 580px;
          margin: 0 auto 24px;
        }
        .menu-meal-btn {
          font-size: 13.5px;
          padding: 10px 8px;
          gap: 6px;
        }
        @media (max-width: 720px) {
          .menu-cards-grid {
            grid-template-columns: 1fr;
            gap: 14px;
          }
          .menu-days-row {
            gap: 6px;
          }
        }
        @media (max-width: 440px) {
          .menu-meal-btn {
            font-size: 12px;
            padding: 9px 4px;
            gap: 4px;
          }
        }
      `}</style>

      {/* Header */}
      <div style={{ marginBottom: 22, textAlign: 'center' }}>
        <h2 style={{ fontSize: 26, fontWeight: 800, color: '#1A2E1A', marginBottom: 8, letterSpacing: '-0.02em' }}>
          Weekly Menu
        </h2>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10, flexWrap: 'wrap' }}>
          <p style={{ fontSize: 14.5, color: '#5C6E5C', margin: 0 }}>
            Freshly cooked meals for today and the rest of the week.
          </p>
          <span
            style={{
              fontSize: 12,
              fontWeight: 800,
              color: '#E8A020',
              background: '#FFF7ED',
              padding: '4px 10px',
              borderRadius: 100,
              textTransform: 'uppercase',
              letterSpacing: '0.1em',
            }}
          >
            {dateRange}
          </span>
        </div>
      </div>

      {/* Meal type tabs */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
          gap: 6,
          margin: '0 auto 12px',
          padding: 4,
          background: '#F4F1E8',
          borderRadius: 14,
          width: '100%',
          maxWidth: 580,
          border: '1px solid #E5DEC9',
        }}
      >
        {MEAL_TABS.map((meal) => {
          const active = activeTab === meal.id;
          return (
            <button
              key={meal.id}
              type="button"
              className="menu-meal-btn"
              onClick={() => setActiveTab(meal.id)}
              style={{
                border: 'none',
                background: active ? '#2C5E2E' : 'transparent',
                color: active ? '#FFFFFF' : '#4E5E4E',
                borderRadius: 10,
                fontWeight: 800,
                cursor: 'pointer',
                boxShadow: active ? '0 3px 10px rgba(44, 94, 46, 0.22)' : 'none',
                transition: 'all 0.18s ease',
                whiteSpace: 'nowrap',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <span>{meal.icon}</span>
              <span>{meal.label}</span>
            </button>
          );
        })}
      </div>

      {/* Day selector pills (Mon - Sat), Today selected by default */}
      <div className="menu-days-row" role="tablist" aria-label="Select day of week">
        {DAYS.map((day) => {
          const active = selectedDay === day.full;
          const isToday = day.full === todayDayName;
          return (
            <button
              key={day.full}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setSelectedDay(day.full)}
              style={{
                padding: '9px 4px',
                borderRadius: 12,
                fontSize: 13,
                fontWeight: 800,
                cursor: 'pointer',
                border: active
                  ? '1.5px solid #B45309'
                  : isToday
                    ? '1.5px solid #2C5E2E'
                    : '1px solid #DFD9C8',
                background: active ? '#FFF3D6' : '#FFFFFF',
                color: active ? '#92400E' : isToday ? '#2C5E2E' : '#4B5563',
                boxShadow: active ? '0 2px 8px rgba(180, 83, 9, 0.14)' : '0 1px 3px rgba(0,0,0,0.03)',
                transition: 'all 0.16s ease',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                lineHeight: 1.15,
              }}
            >
              <span>{day.short}</span>
              {isToday && (
                <span
                  style={{
                    fontSize: 9,
                    fontWeight: 800,
                    textTransform: 'uppercase',
                    letterSpacing: '0.04em',
                    marginTop: 2,
                    color: active ? '#B45309' : '#2C5E2E',
                  }}
                >
                  Today
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Selected Day & Meal Heading */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10, marginBottom: 18, flexWrap: 'wrap' }}>
        <h3 style={{ fontSize: 20, fontWeight: 800, color: '#1A2E1A', margin: 0, letterSpacing: '-0.015em' }}>
          {selectedDay}&apos;s {activeTab} Menu
        </h3>
        {isTodaySelected && (
          <span
            style={{
              fontSize: 11,
              fontWeight: 800,
              color: '#FFFFFF',
              background: '#2C5E2E',
              padding: '3px 10px',
              borderRadius: 999,
              textTransform: 'uppercase',
              letterSpacing: '0.06em',
            }}
          >
            Today
          </span>
        )}
      </div>

      {/* Veg & Non-Veg cards for the selected day */}
      <div className="menu-cards-grid">
        {DIET_CARDS.map((card) => {
          const rowData = menuRows.find(
            (r) =>
              r.menu_type === card.menuType &&
              r.meal_type === activeTab &&
              r.day_of_week === selectedDay
          );
          const items = rowData?.items?.length ? rowData.items : fallback;
          const altItems = rowData?.alt_items?.length ? rowData.alt_items : [];
          const isVegOverride = rowData?.is_veg_override;

          return (
            <div
              key={card.menuType}
              style={{
                background: card.bg,
                border: `1.5px solid ${card.border}`,
                borderRadius: 18,
                padding: '18px 20px',
                boxShadow: '0 6px 20px rgba(0,0,0,0.035)',
                display: 'flex',
                flexDirection: 'column',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  paddingBottom: 12,
                  marginBottom: 14,
                  borderBottom: `1px solid ${card.headerBorder}`,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontSize: 20 }}>{card.icon}</span>
                  <span style={{ fontSize: 16.5, fontWeight: 800, color: card.titleColor }}>
                    {card.title}
                  </span>
                </div>
                {isVegOverride && (
                  <span
                    style={{
                      padding: '3px 10px',
                      background: '#EBF5EB',
                      color: '#2C5E2E',
                      fontSize: 11,
                      fontWeight: 800,
                      borderRadius: 999,
                      border: '1px solid #C8D8C8',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    🌿 Veg Only
                  </span>
                )}
              </div>

              <ul
                style={{
                  margin: 0,
                  padding: 0,
                  listStyle: 'none',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                {items.map((item, i) => (
                  <li
                    key={i}
                    style={{
                      fontSize: 15,
                      fontWeight: 600,
                      color: '#2D3748',
                      lineHeight: 1.45,
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: 10,
                    }}
                  >
                    <span style={{ color: card.bulletColor, fontWeight: 900, lineHeight: 1.4 }}>•</span>
                    <span>{item}</span>
                  </li>
                ))}
              </ul>

              {altItems.length > 0 && (
                <div
                  style={{
                    marginTop: 16,
                    padding: '10px 12px',
                    borderRadius: 12,
                    background: '#FFFBEB',
                    border: '1px solid #FDE68A',
                  }}
                >
                  <div
                    style={{
                      fontSize: 11,
                      fontWeight: 800,
                      color: '#92400E',
                      textTransform: 'uppercase',
                      letterSpacing: '0.04em',
                      marginBottom: 4,
                    }}
                  >
                    🔄 Alternative Complete Meal{rowData?.alt_title ? `: ${rowData.alt_title}` : ''}
                  </div>
                  <ul
                    style={{
                      margin: 0,
                      padding: 0,
                      listStyle: 'none',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 4,
                    }}
                  >
                    {altItems.map((altItem, idx) => (
                      <li
                        key={idx}
                        style={{
                          fontSize: 13,
                          color: '#78350F',
                          lineHeight: 1.45,
                          fontWeight: 600,
                          display: 'flex',
                          alignItems: 'flex-start',
                          gap: 8,
                        }}
                      >
                        <span style={{ color: '#B45309', fontWeight: 900 }}>•</span>
                        <span>{altItem}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
