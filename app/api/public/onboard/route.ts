import { usableMapLink, MAP_PIN_ERROR } from '@/lib/mapLocation';
import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import { requestedQuantities } from '@/lib/mealQuantities';
import { findLocationFare } from '@/lib/locationFare';
import pool from '@/lib/db';
import type { ApiResponse, DietPreference, DietSchedule, MealType } from '@/types';

const VALID_DIETS: DietPreference[] = ['Veg', 'Non-Veg', 'Mix & Match'];
const VALID_MEALS: MealType[] = ['Breakfast', 'Lunch', 'Dinner'];

export async function GET() {
  try {
    const [faresRes, pkgsRes] = await Promise.all([
      pool.query(`SELECT location, charge, pincode FROM location_fares ORDER BY location`).catch(() => ({ rows: [] })),
      pool.query(
        `SELECT id, name, days, meal_type, diet_type, price, features, whatsapp_number
         FROM subscription_packages
         WHERE is_public = true
         ORDER BY sort_order ASC, created_at DESC`
      ).catch(() => ({ rows: [] })),
    ]);

    return NextResponse.json<ApiResponse>({
      success: true,
      data: {
        locations: faresRes.rows,
        packages: pkgsRes.rows,
      },
    });
  } catch (err) {
    console.error('[public/onboard GET]', err);
    return NextResponse.json<ApiResponse>({ success: false, error: 'Server error' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const {
      name,
      phone_number,
      location,
      pincode,
      address_line = '',
      gmap_link = '',
      delivery_note = '',
      diet_preference = 'Veg',
      diet_schedule = {},
      meal_types = ['Lunch'],
      package_id = null,
      package_name = null,
      estimated_amount = null,
      preferred_start_date = null,
    } = body as {
      name?: string;
      phone_number?: string;
      location?: string;
      pincode?: string;
      address_line?: string;
      gmap_link?: string;
      delivery_note?: string;
      diet_preference?: DietPreference;
      diet_schedule?: DietSchedule;
      meal_types?: MealType[];
      package_id?: string | null;
      package_name?: string | null;
      estimated_amount?: number | null;
      preferred_start_date?: string | null;
    };

    if (!name?.trim() || !phone_number?.trim() || !location?.trim() || !pincode?.trim() || !gmap_link?.trim()) {
      return NextResponse.json<ApiResponse>(
        { success: false, error: 'Name, phone number, area/location, pincode, and Google Maps link are required.' },
        { status: 400 }
      );
    }

    const mapLink = await usableMapLink(gmap_link);
    if (!mapLink) return NextResponse.json({ success: false, error: MAP_PIN_ERROR }, { status: 400 });

    if (!VALID_DIETS.includes(diet_preference)) {
      return NextResponse.json<ApiResponse>({ success: false, error: 'Invalid food preference.' }, { status: 400 });
    }
    if (!/^\d{6}$/.test(pincode.trim())) {
      return NextResponse.json<ApiResponse>({ success: false, error: 'Enter a valid 6-digit pincode.' }, { status: 400 });
    }

    const cleanMeals = Array.isArray(meal_types)
      ? meal_types.filter((m): m is MealType => VALID_MEALS.includes(m))
      : ['Lunch'];
    if (cleanMeals.length === 0) {
      return NextResponse.json<ApiResponse>({ success: false, error: 'Select at least one meal.' }, { status: 400 });
    }

    const quantities = requestedQuantities(body, cleanMeals);
    if (!quantities) {
      return NextResponse.json<ApiResponse>({ success: false, error: 'Choose 1 to 10 boxes per meal.' }, { status: 400 });
    }

    // Look up matching delivery charge from location_fares if configured
    const fareRes = await pool.query(
      `SELECT location, pincode, charge FROM location_fares`
    );
    const deliveryCharge = findLocationFare(fareRes.rows, location, pincode)?.charge ?? null;

    const id = `onb_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const result = await pool.query(
      `INSERT INTO onboarding_requests (
         id, name, phone_number, location, pincode, address_line, gmap_link, delivery_note,
         diet_preference, diet_schedule, meal_types, package_id, package_name,
         estimated_amount, delivery_charge, preferred_start_date, breakfast_qty, lunch_qty, dinner_qty, status
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, 'pending')
       RETURNING *`,
      [
        id,
        name.trim(),
        phone_number.trim(),
        location.trim(),
        pincode.trim(),
        address_line.trim() || null,
        mapLink,
        delivery_note.trim() || null,
        diet_preference,
        JSON.stringify(diet_preference === 'Mix & Match' ? diet_schedule || {} : {}),
        cleanMeals,
        package_id || null,
        package_name || null,
        estimated_amount != null ? Number(estimated_amount) : null,
        deliveryCharge === null ? null : Number(deliveryCharge),
        preferred_start_date || null,
        quantities.breakfast_qty, quantities.lunch_qty, quantities.dinner_qty,
      ]
    );

    return NextResponse.json<ApiResponse>({ success: true, data: result.rows[0] }, { status: 201 });
  } catch (err) {
    console.error('[public/onboard POST]', err);
    return NextResponse.json<ApiResponse>({ success: false, error: 'Could not submit onboarding request' }, { status: 500 });
  }
}
