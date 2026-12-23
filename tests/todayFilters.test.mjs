import test from 'node:test';
import assert from 'node:assert/strict';
import { filterTodayRows, validTodayFilters } from '../lib/todayFilters.ts';
const base={meal_type:'Dinner',status:'pending',effective_diet:'Veg',rice_quantity:300,client_name:'Mr. Fixture',phone_number:'8800000000',location:'Fixture Area',pincode:'600001',box_return_status:'pending'};
const rows=[{...base,id:'pending'}, {...base,id:'assigned',status:'assigned',delivery_person_id:'rider',delivery_person_name:'Fixture Rider'},
  {...base,id:'returned',status:'delivered',box_return_status:'returned'}, {...base,id:'unreturned',status:'delivered',box_return_status:'not_returned'},
  {...base,id:'skipped',status:'skipped'}, {...base,id:'request',plan_skip_requests:[{status:'pending'}]},
  {...base,id:'other',meal_type:'Lunch',rice_quantity:500,effective_diet:'Non-Veg'}, {...base,id:'unset',rice_quantity:null}, {...base,id:'no-rice',rice_quantity:0}];
const ids=f=>filterTodayRows(rows,f).map(r=>r.id);
test('visible status filters agree with pending/assigned/completed and pending-request sections',()=>{
  assert.deepEqual(ids({status:'assigned'}),['assigned']);
  assert.deepEqual(ids({status:'delivered'}),['returned','unreturned']);
  assert.deepEqual(ids({status:'skipped'}),['skipped']);
  assert.deepEqual(ids({status:'pending_skips'}),['request']);
  assert.deepEqual(ids({status:'unreturned_boxes'}),['unreturned']);
  assert.ok(ids({status:'unassigned'}).includes('pending'));
});
test('meal, rice, diet, rider and trimmed search combine without broadening empty results',()=>{
  assert.deepEqual(ids({meal:'Dinner',rice:'300',diet:'Veg',rider:'rider',search:' fixture RIDER ',status:'assigned'}),['assigned']);
  assert.deepEqual(ids({rice:'0'}),['no-rice']);
  assert.deepEqual(ids({rice:'unset'}),['unset']);
  assert.deepEqual(ids({search:'NO_MATCH'}),[]);
  assert.deepEqual(ids({meal:'Dinner',rice:'500'}),[]);
  assert.ok(validTodayFilters({rice:'0',status:'pending_skips'}));
  assert.equal(validTodayFilters({rice:'200'}),false);
});
