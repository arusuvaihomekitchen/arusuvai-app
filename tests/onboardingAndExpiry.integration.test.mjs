import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { enabled, fixture } from './isolated/context.mjs';
import { customer, serviceDate } from './isolated/seed.mjs';

test('activation rejects unusable pins, preserves pending request, and stores a canonical usable pin', {skip:!enabled},async t=>{
  const f=await fixture();t.after(()=>f.db.end());
  const admin=await f.client('admin');
  const id=`onb_${randomUUID().slice(0,8)}`;
  await f.db.query(`INSERT INTO onboarding_requests(id,name,phone_number,location,pincode,gmap_link,meal_types)
    VALUES($1,'Mr. Activation Fixture','8800000091','Fixture area','600001','https://www.google.com/maps/@13,80,17z',ARRAY['Dinner'])`,[id]);
  for(const gmap_link of ['', 'https://example.com/maps?q=13,80', 'https://www.google.com/maps?q=Chennai']) {
    assert.equal((await admin(`admin/onboarding/${id}`,'PATCH',{action:'approve',gmap_link})).status,400);
    assert.equal((await f.db.query('SELECT status FROM onboarding_requests WHERE id=$1',[id])).rows[0].status,'pending');
  }
  const r=await admin(`admin/onboarding/${id}`,'PATCH',{action:'approve',gmap_link:'https://www.google.com/maps/place/Test/data=!3d13.05!4d80.27',amount:1000});
  assert.equal(r.status,200,JSON.stringify(r));
  const user=(await f.db.query('SELECT * FROM users WHERE id=$1',[r.data.client_id])).rows[0];
  assert.equal(user.gmap_link,'https://www.google.com/maps?q=13.05,80.27');
  const payment=(await f.db.query('SELECT * FROM payments WHERE client_id=$1',[user.id])).rows[0];
  assert.equal(payment.status,'unpaid');
  assert.equal((await admin(`admin/clients/${user.id}`,'PATCH',{gmap_link:''})).status,400);
  await f.db.query("UPDATE users SET is_active=false,gmap_link=NULL WHERE id=$1",[user.id]);
  assert.equal((await admin(`admin/clients/${user.id}`,'PATCH',{is_active:true})).status,400);
  assert.equal((await admin(`admin/clients/${user.id}`,'PATCH',{is_active:true,gmap_link:'https://www.google.com/maps?q=13.05,80.27'})).status,200);
});

test('public onboarding rejects invalid map details before inserting a request', {skip:!enabled},async t=>{
  const f=await fixture();t.after(()=>f.db.end());
  const response=await fetch(`${f.baseURL}/api/public/onboard`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:'Ms. Test',phone_number:'8800000092',location:'Fixture',pincode:'600001',gmap_link:'https://www.google.com/maps?q=Chennai',diet_preference:'Veg'})});
  assert.equal(response.status,400);
  assert.equal((await f.db.query("SELECT 1 FROM onboarding_requests WHERE phone_number='8800000092'")).rowCount,0);
});

test('screen source and CSV agree on active-meal expiry, including expired lunch and upcoming breakfast', {skip:!enabled},async t=>{
  const f=await fixture();t.after(()=>f.db.end());
  const s=await customer(f,[1]);
  const today=new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'});
  await f.db.query('UPDATE subscriptions SET start_date=$2,end_date=$3 WHERE client_id=$1',[s.id,today,serviceDate(today,15)]);
  const old=`old_${randomUUID().slice(0,8)}`;
  await f.db.query(`INSERT INTO subscriptions(id,client_id,amount,start_date,end_date,subscribe_lunch,subscribe_dinner) VALUES($1,$2,100,'2025-01-01','2025-01-02',true,false)`,[old,s.id]);
  const upcoming=`future_${randomUUID().slice(0,8)}`;
  const soon=serviceDate(today,1);
  await f.db.query(`INSERT INTO subscriptions(id,client_id,amount,start_date,end_date,subscribe_breakfast,subscribe_lunch,subscribe_dinner) VALUES($1,$2,100,$3,$3,true,false,false)`,[upcoming,s.id,soon]);
  let csv=await s.admin('admin/clients/export?status=expiring_soon');
  assert.equal(csv.status,200,JSON.stringify(csv));
  assert.ok(!csv.text.includes(s.phone));
  await f.db.query('UPDATE subscriptions SET end_date=$2 WHERE client_id=$1 AND subscribe_dinner',[s.id,soon]);
  csv=await s.admin('admin/clients/export?status=expiring_soon');
  assert.ok(csv.text.includes(s.phone));
});
