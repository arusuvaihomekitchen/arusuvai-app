import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { enabled, fixture } from './isolated/context.mjs';
import { customer } from './isolated/seed.mjs';

async function setup(t) {
  const f = await fixture(); t.after(() => f.db.end());
  const s = await customer(f, [1]);
  const weekday = new Date(`${s.start}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });
  await f.db.query(`INSERT INTO weekly_menu(menu_type,day_of_week,meal_type,items,alt_title,alt_items)
    VALUES('veg',$1,'Dinner',ARRAY['Standard fixture dinner'],'Fixture alternative',ARRAY['Alternative fixture dinner'])
    ON CONFLICT(menu_type,day_of_week,meal_type) DO UPDATE SET alt_title=EXCLUDED.alt_title,alt_items=EXCLUDED.alt_items`, [weekday]);
  return { f, s, row: await s.row(s.start) };
}

test('filtered Excel restricts all sheets; full day keeps all meals and empty filters never fall back to all rows', { skip: !enabled }, async t => {
  const { f, s } = await setup(t);
  const other = await customer(f, [1]);
  await f.db.query('UPDATE users SET rice_quantity=500 WHERE id=$1', [s.id]);
  await f.db.query('UPDATE subscriptions SET subscribe_lunch=true WHERE client_id=$1', [s.id]);
  await s.admin(`admin/today?date=${s.start}`);
  const login = await fetch(`${f.baseURL}/api/auth/login`, { method: 'POST', headers: {'content-type':'application/json'}, body: JSON.stringify({username:'admin',password:'fixture'}) });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  async function download(query) {
    const response = await fetch(`${f.baseURL}/api/admin/today/export?${new URLSearchParams(query)}`, {headers:{cookie}});
    assert.equal(response.status, 200, await response.clone().text());
    const book = new ExcelJS.Workbook(); await book.xlsx.load(Buffer.from(await response.arrayBuffer()));
    return { book, disposition: response.headers.get('content-disposition') };
  }
  const filters = {date:s.start,scope:'filtered',meal:'Dinner',diet:'Veg',rice:'500',search:s.phone,status:'unassigned',rider:'all'};
  const {book,disposition} = await download(filters);
  assert.match(disposition,/filtered-list/);
  const master = book.getWorksheet('Filtered List');
  assert.equal(master.rowCount,2);
  assert.equal(master.getRow(2).getCell(4).value,`Fixture ${s.id}`);
  assert.equal(master.getRow(2).getCell(2).value,'Dinner');
  assert.equal(book.getWorksheet('Kitchen Prep').getRow(2).getCell(4).value,1);
  assert.equal(book.getWorksheet('Delivery & Box Return').rowCount,2);
  const full = (await download({...filters,scope:'day'})).book.getWorksheet("Complete Today's List");
  const names=[]; const meals=[]; full.eachRow((row,i)=>{if(i>1){names.push(row.getCell(4).value);meals.push(row.getCell(2).value);}});
  assert.ok(names.includes(`Fixture ${other.id}`));
  assert.ok(meals.includes('Lunch'));
  const empty=(await download({...filters,search:'NO-MATCH-FIXTURE-ONLY'})).book;
  assert.equal(empty.getWorksheet('Filtered List').rowCount,1);
  assert.equal(empty.getWorksheet('Delivery & Box Return').rowCount,1);
  for (const changes of [{scope:'unknown'},{rice:'200'},{status:'unknown'},{date:'2026-02-31'}]) {
    const r=await fetch(`${f.baseURL}/api/admin/today/export?${new URLSearchParams({...filters,...changes})}`,{headers:{cookie}});
    assert.equal(r.status,400);
  }
});

test('admin override locks both API and customer options; release keeps the choice and allows edits before cutoff', {skip:!enabled},async t=>{
  const {f,s,row}=await setup(t);
  const choose=choice=>s.client('client/meal-choice','POST',{date:s.start,meal_type:'Dinner',meal_choice:choice});
  const change=body=>s.admin(`admin/deliveries/${row.id}/meal-choice`,'PATCH',body);
  assert.equal((await choose('alternative')).status,200);
  assert.equal((await change({meal_choice:'default'})).status,200);
  let options=await s.client(`client/meal-choice?date=${s.start}`);
  const dinner=options.data.meals.find(m=>m.meal_type==='Dinner');
  assert.equal(dinner.can_change,false); assert.equal(dinner.is_admin_override,true);
  assert.match(dinner.cutoff_reason,/Admin has set this meal/);
  assert.equal((await choose('alternative')).status,409);
  assert.equal((await change({action:'release'})).status,200);
  const current=(await f.db.query('SELECT * FROM daily_deliveries WHERE id=$1',[row.id])).rows[0];
  const saved=(await f.db.query('SELECT * FROM client_meal_selections WHERE client_id=$1 AND date=$2',[s.id,s.start])).rows[0];
  assert.equal(current.meal_choice,'default'); assert.equal(saved.meal_choice,'default');
  assert.equal(current.meal_choice_overridden_by_admin,false); assert.equal(saved.is_admin_override,false);
  options=await s.client(`client/meal-choice?date=${s.start}`);
  assert.equal(options.data.meals.find(m=>m.meal_type==='Dinner').can_change,true);
  assert.equal((await choose('alternative')).status,200);
});

test('override protection survives mismatched saved flags and concurrent customer/admin updates', {skip:!enabled},async t=>{
  const {f,s,row}=await setup(t);
  const choose=()=>s.client('client/meal-choice','POST',{date:s.start,meal_type:'Dinner',meal_choice:'default'});
  const admin=body=>s.admin(`admin/deliveries/${row.id}/meal-choice`,'PATCH',body);
  assert.equal((await admin({meal_choice:'alternative'})).status,200);
  await f.db.query('UPDATE daily_deliveries SET meal_choice_overridden_by_admin=false WHERE id=$1',[row.id]);
  assert.equal((await choose()).status,409);
  assert.equal((await s.client(`client/meal-choice?date=${s.start}`)).data.meals.find(m=>m.meal_type==='Dinner').is_admin_override,true);
  assert.equal((await admin({action:'release'})).status,200);
  const [customerResult,adminResult]=await Promise.all([choose(),admin({meal_choice:'alternative'})]);
  assert.ok([200,409].includes(customerResult.status)); assert.equal(adminResult.status,200);
  const current=(await f.db.query('SELECT * FROM daily_deliveries WHERE id=$1',[row.id])).rows[0];
  assert.equal(current.meal_choice,'alternative'); assert.equal(current.meal_choice_overridden_by_admin,true);
});

test('release does not bypass customer cutoffs, and completed deliveries cannot be overridden', {skip:!enabled},async t=>{
  const {f,s,row}=await setup(t);
  await f.db.query("UPDATE daily_deliveries SET date='2025-01-01',meal_choice_overridden_by_admin=true WHERE id=$1",[row.id]);
  assert.equal((await s.admin(`admin/deliveries/${row.id}/meal-choice`,'PATCH',{action:'release'})).status,200);
  assert.equal((await s.client('client/meal-choice','POST',{date:'2025-01-01',meal_type:'Dinner',meal_choice:'default'})).status,400);
  await f.db.query("UPDATE daily_deliveries SET status='delivered',delivered_qty=1 WHERE id=$1",[row.id]);
  assert.equal((await s.admin(`admin/deliveries/${row.id}/meal-choice`,'PATCH',{meal_choice:'default'})).status,409);
  assert.equal((await s.client(`admin/deliveries/${row.id}/meal-choice`,'PATCH',{action:'release'})).status,401);
});
