import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, randomInt } from 'node:crypto';
import { enabled, fixture } from './isolated/context.mjs';

test('installments update balances, retain history, and can be reversed', { skip: !enabled }, async t => {
  const f = await fixture();
  t.after(() => f.db.end());
  const request = await f.client('admin');
  const number = `88${String(randomInt(0, 100000000)).padStart(8, '0')}`;
  const created = await request('admin/clients', 'POST', {
    name: `Installment Test ${number}`, phone_number: number, location: 'Test', pincode: '600001', password: 'fixture', gmap_link: 'https://www.google.com/maps?q=13.05,80.27',
    subscriptions: [{ amount: 4000, start_date: '2027-05-01', end_date: '2027-05-29', subscribe_lunch: true }],
  });
  assert.equal(created.status, 201, JSON.stringify(created));
  const getPayment = async () => (await request(`admin/clients/${created.data.id}`)).data.payments.find(p => p.year === 2027 && p.month === 5);
  let payment = await getPayment();
  const path = `admin/payments/${payment.id}`;
  const pay = (amount, id, paid) => request(path, 'PATCH', {
    status: 'paid', expected_amount: 4000, expected_paid_amount: paid, installment_amount: amount, installment_id: id,
    payment_method: 'Cash', payment_reference: 'test', proof_image: 'data:image/png;base64,c2FtcGxl',
  });
  for (const amount of [0, -1, 4001, 1.001]) assert.equal((await pay(amount, randomUUID(), 0)).status, 400);
  const first = randomUUID();
  assert.equal((await pay(1500, first, 0)).status, 200);
  assert.equal((await pay(1500, first, 0)).status, 200); // retry cannot double charge
  payment = await getPayment();
  assert.equal(Number(payment.paid_amount), 1500);
  assert.equal(payment.status, 'unpaid');
  assert.equal((await pay(2500, randomUUID(), 0)).status, 409); // stale balance
  const second = randomUUID();
  assert.equal((await pay(2500, second, 1500)).status, 200);
  payment = await getPayment();
  assert.equal(Number(payment.paid_amount), 4000);
  assert.equal(payment.status, 'paid');
  let entries = (await request(path)).data.installments;
  assert.equal(entries.length, 2);
  assert.ok(entries.every(entry => entry.proof_image));
  assert.equal((await request(path, 'PATCH', { status: 'paid', expected_amount: 4000, expected_paid_amount: 4000, void_installment_id: second })).status, 200);
  payment = await getPayment();
  assert.equal(Number(payment.paid_amount), 1500);
  assert.equal(payment.status, 'unpaid');
  entries = (await request(path)).data.installments;
  assert.ok(entries.find(entry => entry.id === second).voided_at);
  assert.equal((await request(path, 'PATCH', { status: 'unpaid', expected_amount: 4000, expected_paid_amount: 1500, void_installment_id: second })).status, 409);
});

test('concurrent installments serialize balances and reject a stale second write', {skip:!enabled},async t=>{
  const f=await fixture(); t.after(()=>f.db.end());
  const request=await f.client('admin');
  const number=`88${String(randomInt(0,100000000)).padStart(8,'0')}`;
  const created=await request('admin/clients','POST',{
    name:'Concurrent Fixture',phone_number:number,location:'Fixture',pincode:'600001',password:'fixture',gmap_link:'https://www.google.com/maps?q=13.05,80.27',
    subscriptions:[{amount:4000,start_date:'2027-06-01',end_date:'2027-06-26',subscribe_lunch:true}],
  });
  assert.equal(created.status,201);
  const payment=(await f.db.query('SELECT * FROM payments WHERE client_id=$1',[created.data.id])).rows[0];
  const path=`admin/payments/${payment.id}`;
  const pay=()=>request(path,'PATCH',{status:'paid',expected_amount:4000,expected_paid_amount:0,installment_amount:2500,installment_id:randomUUID(),payment_method:'Cash'});
  const attempts=await Promise.all([pay(),pay()]);
  assert.deepEqual(attempts.map(r=>r.status).sort(),[200,409]);
  const row=(await f.db.query('SELECT * FROM payments WHERE id=$1',[payment.id])).rows[0];
  assert.equal(Number(row.paid_amount),2500);
  assert.equal((await f.db.query('SELECT 1 FROM payment_installments WHERE payment_id=$1',[payment.id])).rowCount,1);
});
