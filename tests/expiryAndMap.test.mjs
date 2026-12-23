import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/resolve-ts.mjs';
const { isClientExpiringSoon } = await import('../lib/expiringSoon.ts');
const { usableMapLink } = await import('../lib/mapLocation.ts');
const none={status:'none',start:null,end:null,remainingSkips:0,extensionDays:0,quantity:0};
const meal=(start,end,status='active')=>({...none,start,end,status});
const client=(lunch,dinner=none,breakfast=none)=>({is_active:true,meal_summaries:{Lunch:lunch,Dinner:dinner,Breakfast:breakfast}});

test('expiring soon checks each active meal at 0/5/6-day boundaries, excluding expired and upcoming meals',()=>{
  const today='2026-12-21';
  assert.equal(isClientExpiringSoon(client(meal(today,'2026-12-25')),today),true); // five service dates
  assert.equal(isClientExpiringSoon(client(meal(today,'2026-12-26')),today),false); // six
  assert.equal(isClientExpiringSoon(client(meal(today,today)),today),true);
  assert.equal(isClientExpiringSoon(client(meal('2026-12-01','2026-12-19','expired'),meal(today,'2027-01-09')),today),false);
  assert.equal(isClientExpiringSoon(client(meal('2026-12-24','2026-12-25','not_started'),meal(today,'2027-01-09')),today),false);
  assert.equal(isClientExpiringSoon({...client(meal(today,today)),is_active:false},today),false);
  assert.equal(isClientExpiringSoon(client(none,meal(today,'2027-01-09'),meal(today,today)),today),true);
});

test('legacy expiry fallback excludes future and ended meals using the same five-day rule',()=>{
  const c={is_active:true,start_date:'2026-12-01',end_date:'2027-01-09',lunch_end:'2026-12-19',dinner_start:'2026-12-24',dinner_end:'2026-12-25',subscribe_lunch:true,subscribe_dinner:true};
  assert.equal(isClientExpiringSoon(c,'2026-12-21'),false);
});

test('map validation preserves explicit destinations and rejects blank, camera, address and foreign links',async()=>{
  for (const link of ['',null,{},'https://example.com/maps?q=13,80','https://www.google.com/maps/@13,80,17z','https://www.google.com/maps?q=Chennai','https://www.google.com/maps?q=91,80']) assert.equal(await usableMapLink(link),null);
  assert.equal(await usableMapLink('https://www.google.com/maps?q=13.05,80.27'),'https://www.google.com/maps?q=13.05,80.27');
});

test('short map links are resolved to canonical pins, without following unrelated redirects',async()=>{
  const original=globalThis.fetch;
  const calls=[];
  try {
    globalThis.fetch=async(url)=>{calls.push(String(url));return new Response(null,{status:302,headers:{location:'https://www.google.com/maps?q=13.05,80.27'}});};
    assert.equal(await usableMapLink('https://maps.app.goo.gl/fixture'),'https://www.google.com/maps?q=13.05,80.27');
    globalThis.fetch=async(url)=>{calls.push(String(url));return new Response(null,{status:302,headers:{location:'https://example.com/private'}});};
    assert.equal(await usableMapLink('https://maps.app.goo.gl/bad'),null);
    assert.equal(calls.length,2);
  } finally { globalThis.fetch=original; }
});
