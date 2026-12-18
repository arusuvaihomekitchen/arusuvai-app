'use client';

import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

interface LocationMapPickerProps {
  gmapLink: string;
  areaHint?: string;
  onSelectLink: (link: string) => void;
}

const CHENNAI_CENTER: [number, number] = [13.0827, 80.2707];

function parseCoords(link: string): [number, number] | null {
  const m = link.match(/(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)/);
  if (!m) return null;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  if (Number.isNaN(lat) || Number.isNaN(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return [lat, lng];
}

function buildPinIcon() {
  return L.divIcon({
    className: 'arusuvai-map-pin',
    html: `<div style="
      width:30px;height:30px;border-radius:50% 50% 50% 0;
      background:#2C5E2E;border:3px solid #ffffff;
      transform:rotate(-45deg);box-shadow:0 3px 10px rgba(0,0,0,0.35);
      display:flex;align-items:center;justify-content:center;
    "><div style="width:9px;height:9px;border-radius:50%;background:#FEF3C7;transform:rotate(45deg);"></div></div>`,
    iconSize: [30, 30],
    iconAnchor: [15, 30],
  });
}

export default function LocationMapPicker({ gmapLink, areaHint, onSelectLink }: LocationMapPickerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const onSelectRef = useRef(onSelectLink);
  useEffect(() => {
    onSelectRef.current = onSelectLink;
  }, [onSelectLink]);

  const initialCoords = parseCoords(gmapLink);
  const [coords, setCoords] = useState<[number, number] | null>(initialCoords);
  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [locating, setLocating] = useState(false);
  const [mapNotice, setMapNotice] = useState('');

  function placePin(lat: number, lng: number, zoom?: number) {
    const map = mapRef.current;
    if (!map) return;

    const roundedLat = Number(lat.toFixed(6));
    const roundedLng = Number(lng.toFixed(6));
    const nextCoords: [number, number] = [roundedLat, roundedLng];

    if (markerRef.current) {
      markerRef.current.setLatLng(nextCoords);
    } else {
      const marker = L.marker(nextCoords, { draggable: true, icon: buildPinIcon() }).addTo(map);
      marker.on('dragend', () => {
        const pos = marker.getLatLng();
        const dLat = Number(pos.lat.toFixed(6));
        const dLng = Number(pos.lng.toFixed(6));
        setCoords([dLat, dLng]);
        onSelectRef.current(`https://www.google.com/maps?q=${dLat},${dLng}`);
      });
      markerRef.current = marker;
    }

    if (zoom) {
      map.setView(nextCoords, zoom, { animate: true });
    } else {
      map.panTo(nextCoords, { animate: true });
    }

    setCoords(nextCoords);
    setMapNotice('');
    onSelectRef.current(`https://www.google.com/maps?q=${roundedLat},${roundedLng}`);
  }

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const startCenter = initialCoords || CHENNAI_CENTER;
    const startZoom = initialCoords ? 16 : 12;

    const map = L.map(containerRef.current, {
      center: startCenter,
      zoom: startZoom,
      scrollWheelZoom: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);

    if (initialCoords) {
      const marker = L.marker(initialCoords, { draggable: true, icon: buildPinIcon() }).addTo(map);
      marker.on('dragend', () => {
        const pos = marker.getLatLng();
        const dLat = Number(pos.lat.toFixed(6));
        const dLng = Number(pos.lng.toFixed(6));
        setCoords([dLat, dLng]);
        onSelectRef.current(`https://www.google.com/maps?q=${dLat},${dLng}`);
      });
      markerRef.current = marker;
    }

    map.on('click', (e: L.LeafletMouseEvent) => {
      placePin(e.latlng.lat, e.latlng.lng, Math.max(map.getZoom(), 15));
    });

    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync if user manually pastes coordinates into the URL box
  useEffect(() => {
    const parsed = parseCoords(gmapLink);
    if (!parsed || !mapRef.current) return;
    if (coords && Math.abs(coords[0] - parsed[0]) < 0.00001 && Math.abs(coords[1] - parsed[1]) < 0.00001) {
      return;
    }
    setCoords(parsed);
    if (markerRef.current) {
      markerRef.current.setLatLng(parsed);
    } else {
      const marker = L.marker(parsed, { draggable: true, icon: buildPinIcon() }).addTo(mapRef.current);
      marker.on('dragend', () => {
        const pos = marker.getLatLng();
        const dLat = Number(pos.lat.toFixed(6));
        const dLng = Number(pos.lng.toFixed(6));
        setCoords([dLat, dLng]);
        onSelectRef.current(`https://www.google.com/maps?q=${dLat},${dLng}`);
      });
      markerRef.current = marker;
    }
    mapRef.current.setView(parsed, 16);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gmapLink]);

  async function handleSearchPlace() {
    const raw = (searchQuery.trim() || areaHint?.trim() || '');
    if (!raw) {
      setMapNotice('Enter a street, landmark, or area name to search.');
      return;
    }
    setSearching(true);
    setMapNotice('');
    try {
      const q = encodeURIComponent(`${raw}, Chennai, Tamil Nadu, India`);
      const res = await fetch(
        `https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=in&q=${q}`,
        { headers: { Accept: 'application/json' } }
      );
      const data = (await res.json()) as Array<{ lat: string; lon: string; display_name?: string }>;
      if (Array.isArray(data) && data.length > 0) {
        const lat = Number(data[0].lat);
        const lng = Number(data[0].lon);
        placePin(lat, lng, 16);
      } else {
        setMapNotice('Area not found — try a nearby landmark or tap directly on the map.');
      }
    } catch {
      setMapNotice('Could not search map right now. You can tap on the map or use GPS.');
    } finally {
      setSearching(false);
    }
  }

  function handleUseMyLocation() {
    if (!navigator.geolocation) {
      setMapNotice('Location access is not supported in this browser.');
      return;
    }
    setLocating(true);
    setMapNotice('');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        placePin(pos.coords.latitude, pos.coords.longitude, 17);
      },
      () => {
        setLocating(false);
        setMapNotice('Location access is turned off in browser settings — simply search your street above or tap directly on the map to drop a pin.');
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  }

  return (
    <div
      style={{
        marginTop: 12,
        padding: 12,
        borderRadius: 14,
        background: '#F9FBF9',
        border: '1.5px solid #D5E5D5',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
        <span style={{ fontSize: 12, fontWeight: 800, color: '#1E4020' }}>
          📍 Drop Your Delivery Pin on the Map
        </span>
        <button
          type="button"
          onClick={handleUseMyLocation}
          disabled={locating}
          style={{
            padding: '6px 11px',
            borderRadius: 8,
            border: '1px solid #2C5E2E',
            background: '#2C5E2E',
            color: 'white',
            fontSize: 11.5,
            fontWeight: 700,
            cursor: 'pointer',
          }}
        >
          {locating ? 'Detecting GPS…' : '🎯 Use My Current Location'}
        </button>
      </div>

      <div style={{ display: 'flex', gap: 6, marginBottom: 8, flexWrap: 'wrap' }}>
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              handleSearchPlace();
            }
          }}
          placeholder={areaHint ? `Search street/landmark (or "${areaHint}")…` : 'Search street, area, or pincode in Chennai…'}
          style={{
            flex: '1 1 200px',
            padding: '8px 11px',
            borderRadius: 9,
            border: '1px solid #D1D5DB',
            background: 'white',
            fontSize: 12.5,
          }}
        />
        <button
          type="button"
          onClick={handleSearchPlace}
          disabled={searching}
          style={{
            padding: '8px 14px',
            borderRadius: 9,
            border: '1px solid #C8D8C8',
            background: '#EEF7EE',
            color: '#1E4020',
            fontSize: 12,
            fontWeight: 800,
            cursor: 'pointer',
          }}
        >
          {searching ? 'Searching…' : '🔍 Find'}
        </button>
      </div>

      {mapNotice && (
        <div style={{ fontSize: 11.5, color: '#B45309', fontWeight: 600, marginBottom: 6 }}>
          ⚠ {mapNotice}
        </div>
      )}

      <div
        ref={containerRef}
        style={{
          width: '100%',
          height: 270,
          borderRadius: 12,
          overflow: 'hidden',
          border: '1px solid #CBD5E1',
          background: '#E5E7EB',
          zIndex: 1,
        }}
      />

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
        {coords ? (
          <>
            <span style={{ fontSize: 11.5, fontWeight: 700, color: '#166534' }}>
              ✓ Pin placed ({coords[0].toFixed(5)}, {coords[1].toFixed(5)}) — drag pin or tap map to adjust
            </span>
            <a
              href={gmapLink}
              target="_blank"
              rel="noopener noreferrer"
              style={{ fontSize: 11.5, fontWeight: 700, color: '#2C5E2E', textDecoration: 'underline' }}
            >
              Verify on Google Maps ↗
            </a>
          </>
        ) : (
          <span style={{ fontSize: 11.5, color: '#5C6E5C' }}>
            Tap anywhere on the map to drop a pin — or paste a Google Maps link below.
          </span>
        )}
      </div>
    </div>
  );
}
