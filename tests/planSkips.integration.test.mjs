import test from 'node:test';
import assert from 'node:assert/strict';
import { enabled, fixture } from './isolated/context.mjs';
import { customer } from './isolated/seed.mjs';

async function setup(t,quantities) { const f=await fixture(); t.after(()=>f.db.end()); return {f,...await customer(f,quantities)}; }
const skip = (s,plan,qty,expected) => s.client('client/skip-requests','POST',{date:s.start,meal_type:'Dinner',subscription_id:plan,skip_qty:qty,expected_qty:expected});

test('customer plan approval schedules exactly its replacement boxes; undo removes the replacement', {skip:!enabled}, async t=>{
  const s=await setup(t);
  const pending=await skip(s,s.plans[0],1,3);
  assert.equal(pending.status,201,JSON.stringify(pending));
  assert.equal((await s.row(s.start)).meal_qty,4);
  assert.equal(await s.row(s.replacement),undefined);
  const history=await s.client(`client/history?year=${s.start.slice(0,4)}&month=${Number(s.start.slice(5,7))}`);
  assert.equal(history.data.plan_skips.find(r=>r.id===pending.data.id).status,'pending');
  const decision=()=>s.admin(`admin/plan-skip-requests/${pending.data.id}`,'PATCH',{status:'approved'});
  assert.equal((await decision()).status,200);
  assert.equal((await decision()).status,409);
  assert.equal((await s.row(s.start)).meal_qty,3);
  assert.equal((await s.row(s.replacement)).meal_qty,1);
  const approved=await s.client(`client/history?year=${s.start.slice(0,4)}&month=${Number(s.start.slice(5,7))}`);
  assert.equal(approved.data.plan_skips.find(r=>r.id===pending.data.id).skip_qty,1);
  assert.equal((await s.admin(`admin/plan-skip-requests/${pending.data.id}`,'PATCH',{status:'cancelled'})).status,200);
  assert.equal((await s.row(s.start)).meal_qty,4);
  assert.equal(await s.row(s.replacement),undefined);
});

test('legacy quantity skip requires a plan when overlapping and gives the same replacement as the new endpoint', {skip:!enabled}, async t=>{
  const s=await setup(t);
  const body={client_id:s.id,date:s.start,meal_type:'Dinner',skip_qty:1,expected_qty:4};
  assert.equal((await s.admin('admin/skip-admin','POST',body)).status,409);
  const r=await s.admin('admin/skip-admin','POST',{...body,subscription_id:s.plans[0],expected_plan_qty:3});
  assert.equal(r.status,200,JSON.stringify(r));
  assert.equal((await s.row(s.start)).meal_qty,3);
  assert.equal((await s.row(s.replacement)).meal_qty,1);
  const single=await customer(s.f,[3]);
  const auto=await single.admin('admin/skip-admin','POST',{client_id:single.id,date:single.start,meal_type:'Dinner',skip_qty:1,expected_qty:3});
  assert.equal(auto.status,200,JSON.stringify(auto));
  assert.equal((await single.row(single.replacement)).meal_qty,1);
});

test('skipping both plans replaces both; partial undo restores only the chosen plan', {skip:!enabled}, async t=>{
  const s=await setup(t);
  const a=await skip(s,s.plans[0],3,3);
  const b=await skip(s,s.plans[1],1,1);
  assert.equal(a.status,201); assert.equal(b.status,201);
  const decisions=await Promise.all([a,b].map(req=>s.admin(`admin/plan-skip-requests/${req.data.id}`,'PATCH',{status:'approved'})));
  assert.deepEqual(decisions.map(r=>r.status),[200,200]);
  assert.equal((await s.row(s.start)).status,'skipped');
  assert.equal((await s.row(s.replacement)).meal_qty,4);
  assert.equal((await s.admin(`admin/plan-skip-requests/${a.data.id}`,'PATCH',{status:'cancelled'})).status,200);
  assert.equal((await s.row(s.start)).meal_qty,3);
  assert.equal((await s.row(s.replacement)).meal_qty,1);
});

test('add/restore protects stale quantities and keeps approved plan skips intact', {skip:!enabled}, async t=>{
  const s=await setup(t);
  const body={client_id:s.id,date:s.start,meal_type:'Dinner'};
  assert.equal((await s.admin('admin/skip-admin','POST',{...body,add_qty:2,expected_qty:4})).status,200);
  assert.equal((await s.row(s.start)).meal_qty,6);
  assert.equal((await s.admin('admin/skip-admin','POST',{...body,add_qty:1,expected_qty:4})).status,409);
  assert.equal((await skip(s,s.plans[0],1,3)).status,409);
  assert.equal((await s.admin('admin/restore-delivery','POST',{...body,expected_qty:6})).status,200);
  assert.equal((await s.row(s.start)).meal_qty,4);
  const pending=await skip(s,s.plans[0],1,3);
  assert.equal(pending.status,201);
  assert.equal((await s.admin(`admin/plan-skip-requests/${pending.data.id}`,'PATCH',{status:'approved'})).status,200);
  assert.equal((await s.admin('admin/skip-admin','POST',{...body,add_qty:1,expected_qty:3})).status,409);
  assert.equal((await s.row(s.replacement)).meal_qty,1);
});

test('completed deliveries cannot be skipped and invalid history dates are rejected', {skip:!enabled}, async t=>{
  const s=await setup(t);
  await s.f.db.query("UPDATE daily_deliveries SET status='delivered',delivered_qty=4 WHERE client_id=$1 AND date=$2",[s.id,s.start]);
  assert.equal((await skip(s,s.plans[0],1,3)).status,409);
  assert.equal((await s.client('client/history?year=2026&month=13')).status,400);
});

test('rejected plan skips add no replacement and may be requested again', {skip:!enabled}, async t=>{
  const s=await setup(t);
  const pending=await skip(s,s.plans[0],2,3);
  assert.equal(pending.status,201);
  assert.equal((await s.admin(`admin/plan-skip-requests/${pending.data.id}`,'PATCH',{status:'rejected'})).status,200);
  assert.equal((await s.row(s.start)).meal_qty,4);
  assert.equal(await s.row(s.replacement),undefined);
  const retry=await skip(s,s.plans[0],1,3);
  assert.equal(retry.status,201);
  assert.equal(retry.data.status,'pending');
  assert.equal(retry.data.skip_qty,1);
});

test('legacy full skip restores all original boxes and removes its extension', {skip:!enabled},async t=>{
  const s=await setup(t);
  const body={client_id:s.id,date:s.start,meal_type:'Dinner'};
  assert.equal((await s.admin('admin/skip-admin','POST',body)).status,200);
  assert.equal((await s.row(s.start)).status,'skipped');
  assert.equal((await s.row(s.replacement)).meal_qty,4);
  assert.equal((await s.admin('admin/restore-delivery','POST',{...body,expected_qty:0})).status,200);
  assert.equal((await s.row(s.start)).meal_qty,4);
  assert.equal(await s.row(s.replacement),undefined);
});
