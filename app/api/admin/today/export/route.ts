import { NextRequest, NextResponse } from 'next/server';
import ExcelJS from 'exceljs';
import { getSession } from '@/lib/session';
import { filterTodayRows, validTodayFilters } from '@/lib/todayFilters';
import { todayIST } from '@/lib/dateUtils';
import { syncAndFetchTodayDeliveries, type EnrichedTodayDelivery } from '@/lib/todayDeliveries';

function formatBoxStatus(status: string): string {
  if (status === 'returned') return 'Returned';
  if (status === 'not_returned') return 'Not Returned';
  return 'Pending';
}

function styleHeaderRow(row: ExcelJS.Row, bgHex = 'FF2C5E2E') {
  row.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bgHex } };
    cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FFD1D5DB' } },
      bottom: { style: 'thin', color: { argb: 'FFD1D5DB' } },
    };
  });
  row.height = 24;
}

export async function GET(req: NextRequest) {
  try {
    const session = await getSession();
    if (!session || session.role !== 'admin') {
      return new NextResponse('Unauthorized', { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const date = searchParams.get('date') || todayIST();
    const scope = searchParams.get('scope') || 'day';
    const filters = Object.fromEntries(['meal','diet','rice','rider','search','status'].map(key => [key, searchParams.get(key) || '']));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date
        || !['day','filtered'].includes(scope) || (scope === 'filtered' && !validTodayFilters(filters))) {
      return new NextResponse('Choose a valid export date and filters.', { status: 400 });
    }
    const allRows = await syncAndFetchTodayDeliveries(date);
    const exportRows = scope === 'filtered' ? filterTodayRows(allRows, filters) : allRows;

    // Sort complete list cleanly: Meal -> Veg/Non-Veg -> Location -> Client Name
    const mealOrder: Record<string, number> = { Breakfast: 1, Lunch: 2, Dinner: 3 };
    const sorted = [...exportRows].sort((a, b) => {
      const mDiff = (mealOrder[a.meal_type] || 9) - (mealOrder[b.meal_type] || 9);
      if (mDiff !== 0) return mDiff;
      const dDiff = a.effective_diet.localeCompare(b.effective_diet);
      if (dDiff !== 0) return dDiff;
      const lDiff = (a.location || '').localeCompare(b.location || '');
      if (lDiff !== 0) return lDiff;
      return (a.client_name || '').localeCompare(b.client_name || '');
    });

    const wb = new ExcelJS.Workbook();
    wb.creator = 'Arusuvai App';
    wb.created = new Date();

    // ------------------------------------------------------------------
    // SHEET 1: Complete Today's List (Admin Master View)
    // ------------------------------------------------------------------
    const master = wb.addWorksheet(scope === 'filtered' ? 'Filtered List' : "Complete Today's List");
    master.columns = [
      { header: 'Date', key: 'date', width: 13 },
      { header: 'Meal', key: 'meal_type', width: 12 },
      { header: 'Boxes', key: 'meal_qty', width: 10 },
      { header: 'Client Name', key: 'client_name', width: 22 },
      { header: 'Phone', key: 'phone_number', width: 15 },
      { header: 'Area / Location', key: 'location', width: 24 },
      { header: 'Pincode', key: 'pincode', width: 10 },
      { header: 'Food Category', key: 'effective_diet', width: 14 },
      { header: 'Selected Meal', key: 'selected_meal', width: 24 },
      { header: 'Menu Items', key: 'menu_items', width: 36 },
      { header: 'Client Notes / Requirement', key: 'notes', width: 32 },
      { header: 'Delivery Status', key: 'status', width: 15 },
      { header: 'Delivery Person', key: 'rider', width: 20 },
      { header: 'Box Return Status', key: 'box_return', width: 18 },
      { header: 'Map Link', key: 'gmap', width: 28 },
      { header: 'Rice Quantity', key: 'rice', width: 16 },
    ];
    styleHeaderRow(master.getRow(1), 'FF2C5E2E');
    master.autoFilter = 'A1:P1';

    for (const d of sorted) {
      const row = master.addRow({
        date,
        meal_type: d.meal_type,
        meal_qty: d.meal_qty,
        client_name: d.client_name,
        phone_number: d.phone_number || '',
        location: d.location || '',
        pincode: d.pincode || '',
        effective_diet: d.effective_diet,
        selected_meal: d.meal_choice_overridden_by_admin
          ? `${d.selected_meal_label} (Admin Override)`
          : d.selected_meal_label,
        menu_items: d.selected_meal_items.join(', '),
        notes: d.delivery_note_client || '',
        status: d.status,
        rider: d.delivery_person_name || 'Unassigned',
        box_return: d.returned_qty && d.returned_qty < d.meal_qty
          ? `${d.returned_qty} of ${d.meal_qty} returned` : formatBoxStatus(d.box_return_status),
        gmap: d.gmap_link || '',
        rice: d.rice_quantity == null ? 'Not set' : d.rice_quantity === 0 ? 'No rice' : `${d.rice_quantity} g`,
      });

      if (d.box_return_status === 'not_returned') {
        row.getCell('box_return').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
        row.getCell('box_return').font = { bold: true, color: { argb: 'FF991B1B' } };
      } else if (d.box_return_status === 'returned') {
        row.getCell('box_return').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDCFCE7' } };
        row.getCell('box_return').font = { bold: true, color: { argb: 'FF166534' } };
      }

      if (d.effective_diet === 'Non-Veg') {
        row.getCell('effective_diet').font = { bold: true, color: { argb: 'FF991B1B' } };
      } else {
        row.getCell('effective_diet').font = { bold: true, color: { argb: 'FF166534' } };
      }
    }

    // ------------------------------------------------------------------
    // SHEET 2: Kitchen Prep Breakdown (Active non-skipped meals)
    // ------------------------------------------------------------------
    const kitchen = wb.addWorksheet('Kitchen Prep');
    kitchen.columns = [
      { header: 'Meal', key: 'meal_type', width: 13 },
      { header: 'Food Category', key: 'diet', width: 15 },
      { header: 'Meal Option', key: 'option', width: 26 },
      { header: 'Total Boxes', key: 'count', width: 14 },
      { header: 'Clients', key: 'clients', width: 42 },
    ];
    styleHeaderRow(kitchen.getRow(1), 'FFB45309');

    const activeForKitchen = sorted.filter((d) => d.status !== 'skipped');
    const groupMap = new Map<string, { meal_type: string; diet: string; option: string; count: number; names: string[] }>();
    for (const d of activeForKitchen) {
      const key = `${d.meal_type}|${d.effective_diet}|${d.selected_meal_label}`;
      if (!groupMap.has(key)) {
        groupMap.set(key, {
          meal_type: d.meal_type,
          diet: d.effective_diet,
          option: d.selected_meal_label,
          count: 0,
          names: [],
        });
      }
      const group = groupMap.get(key)!;
      group.count += d.meal_qty;
      group.names.push(d.meal_qty > 1 ? `${d.client_name} ×${d.meal_qty}` : d.client_name);
    }

    for (const grp of groupMap.values()) {
      kitchen.addRow({
        meal_type: grp.meal_type,
        diet: grp.diet,
        option: grp.option,
        count: grp.count,
        clients: grp.names.join(', '),
      });
    }

    kitchen.addRow({});
    const noteHeader = kitchen.addRow(['Special Client Notes & Preparation Requirements', '', '', '', '']);
    noteHeader.font = { bold: true, size: 12, color: { argb: 'FF1E4020' } };
    const noteCols = kitchen.addRow(['Meal', 'Food Category', 'Client Name', 'Selected Meal', 'Client Note / Requirement']);
    styleHeaderRow(noteCols, 'FF374151');

    const withSpecialReq = activeForKitchen.filter(
      (d) => (d.delivery_note_client && d.delivery_note_client.trim()) || d.meal_choice === 'alternative'
    );
    for (const d of withSpecialReq) {
      kitchen.addRow([
        d.meal_type,
        d.effective_diet,
        d.meal_qty > 1 ? `${d.client_name} ×${d.meal_qty}` : d.client_name,
        d.selected_meal_label,
        d.delivery_note_client || 'Alternative meal selected',
      ]);
    }

    // ------------------------------------------------------------------
    // SHEET 3: Delivery & Box Return Sheet
    // ------------------------------------------------------------------
    const deliverySheet = wb.addWorksheet('Delivery & Box Return');
    deliverySheet.columns = [
      { header: 'Delivery Person', key: 'rider', width: 20 },
      { header: 'Meal', key: 'meal_type', width: 12 },
      { header: 'Boxes', key: 'meal_qty', width: 10 },
      { header: 'Area / Location', key: 'location', width: 24 },
      { header: 'Pincode', key: 'pincode', width: 10 },
      { header: 'Client Name', key: 'client_name', width: 22 },
      { header: 'Phone', key: 'phone', width: 15 },
      { header: 'Food Category', key: 'diet', width: 14 },
      { header: 'Selected Meal', key: 'selected_meal', width: 24 },
      { header: 'Client Notes', key: 'notes', width: 30 },
      { header: 'Delivery Status', key: 'status', width: 15 },
      { header: 'Box Return Status', key: 'box_return', width: 18 },
      { header: 'Map Link', key: 'gmap', width: 28 },
      { header: 'Rice Quantity', key: 'rice', width: 16 },
    ];
    styleHeaderRow(deliverySheet.getRow(1), 'FF0369A1');
    deliverySheet.autoFilter = 'A1:N1';

    const byRider = [...activeForKitchen].sort((a: EnrichedTodayDelivery, b: EnrichedTodayDelivery) => {
      const rDiff = (a.delivery_person_name || 'ZZZ Unassigned').localeCompare(
        b.delivery_person_name || 'ZZZ Unassigned'
      );
      if (rDiff !== 0) return rDiff;
      const mDiff = (mealOrder[a.meal_type] || 9) - (mealOrder[b.meal_type] || 9);
      if (mDiff !== 0) return mDiff;
      return (a.location || '').localeCompare(b.location || '');
    });

    for (const d of byRider) {
      const row = deliverySheet.addRow({
        rider: d.delivery_person_name || 'Unassigned',
        meal_type: d.meal_type,
        meal_qty: d.meal_qty,
        location: d.location || '',
        pincode: d.pincode || '',
        client_name: d.client_name,
        phone: d.phone_number || '',
        diet: d.effective_diet,
        selected_meal: d.selected_meal_label,
        notes: d.delivery_note_client || '',
        status: d.status,
        box_return: d.returned_qty && d.returned_qty < d.meal_qty
          ? `${d.returned_qty} of ${d.meal_qty} returned` : formatBoxStatus(d.box_return_status),
        gmap: d.gmap_link || '',
        rice: d.rice_quantity == null ? 'Not set' : d.rice_quantity === 0 ? 'No rice' : `${d.rice_quantity} g`,
      });
      if (d.box_return_status === 'not_returned') {
        row.getCell('box_return').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
        row.getCell('box_return').font = { bold: true, color: { argb: 'FF991B1B' } };
      }
    }

    const buffer = await wb.xlsx.writeBuffer();
    return new NextResponse(Buffer.from(buffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="arusuvai-${scope === 'filtered' ? 'filtered-list' : 'todays-list'}-${date}.xlsx"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    console.error('[admin/today/export GET]', err);
    return new NextResponse('Server error', { status: 500 });
  }
}
