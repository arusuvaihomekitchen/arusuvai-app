import assert from 'node:assert/strict';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {customer} from './seed.mjs';

/** Real home-page regression checks, using only the runner-owned backend. */
export async function checkClientHome({f,browser,engine,width,out}) {
  const s=await customer(f,[3,1]);
  const today=new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'});
  const serviceToday=new Date(`${today}T12:00:00Z`).getUTCDay()!==0;
  const ctx=await browser.newContext({baseURL:f.baseURL,viewport:{width,height:width<500?844:960},isMobile:width<500,hasTouch:width<500});
  await ctx.route('**/*',r=>new URL(r.request().url()).origin===new URL(f.baseURL).origin?r.continue():r.abort());
  const p=await ctx.newPage();const errors=[];p.on('pageerror',e=>errors.push(e.message));
  try {
    assert.ok((await ctx.request.post('/api/auth/login',{data:{username:s.phone,password:'fixture'}})).ok());
    const region=p.getByRole('region',{name:"Today's Meals",exact:true});
    async function home() {
      await p.goto('/client');await region.waitFor({state:'visible',timeout:20000});
      assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)<=1);
    }
    async function subscription() { const r=await s.client('client/subscription');assert.equal(r.status,200);return r.data; }
    // All plans begin in the future: no fabricated delivery or Scheduled badge.
    await home();
    assert.equal((await subscription()).meal_summaries.Dinner.status,'not_started');
    assert.equal(await region.getByText('Scheduled',{exact:true}).count(),0);
    await region.getByText(/^Dinner starts on /).waitFor();
    await p.getByRole('heading',{name:/Choose Your Meal/}).waitFor();
    await p.screenshot({path:join(out,`${engine}-${width}-future-home.png`),fullPage:true});

    // The start-date boundary is inclusive; an active plan needs no generated
    // daily row merely to display its legitimate schedule for today.
    await f.db.query('UPDATE subscriptions SET start_date=$2 WHERE id=$1',[s.plans[0],today]);
    await home();
    assert.equal((await subscription()).meal_summaries.Dinner.status,'active');
    assert.equal(await region.getByText('Scheduled',{exact:true}).count(),serviceToday?1:0);

    // An active lunch must not make an upcoming dinner appear scheduled today.
    await f.db.query('UPDATE subscriptions SET subscribe_lunch=true,subscribe_dinner=false WHERE id=$1',[s.plans[0]]);
    await home();
    const mixed=await subscription();
    assert.equal(mixed.meal_summaries.Lunch.status,'active');
    assert.equal(mixed.meal_summaries.Dinner.status,'not_started');
    assert.equal(await region.getByText('Scheduled',{exact:true}).count(),serviceToday?1:0);
    assert.equal(await region.getByText('Dinner',{exact:true}).count(),0);
    await region.getByText(/^Dinner starts on /).waitFor();
    await p.screenshot({path:join(out,`${engine}-${width}-mixed-home.png`),fullPage:true});

    // Two current plans for one meal remain one meal card, without adding a
    // future plan's boxes to today's coverage.
    await f.db.query('UPDATE subscriptions SET start_date=$2,subscribe_lunch=false,subscribe_dinner=true WHERE client_id=$1',[s.id,today]);
    await home();
    assert.equal((await subscription()).meal_summaries.Dinner.quantity,serviceToday?4:0);
    assert.equal(await region.getByText('Scheduled',{exact:true}).count(),serviceToday?1:0);
    assert.equal(await region.getByText(/^Dinner starts on /).count(),0);

    // Preserve a real completed delivery from today when the next plan starts
    // later; changing placeholder eligibility must not erase delivery history.
    await f.db.query('UPDATE subscriptions SET start_date=$2 WHERE client_id=$1',[s.id,s.start]);
    await f.db.query(`INSERT INTO daily_deliveries(id,client_id,date,meal_type,status,delivered_qty,delivered_at)
      VALUES($1,$2,$3,'Dinner','delivered',3,now())`,[`del_${randomUUID()}`,s.id,today]);
    await home();
    assert.equal(await region.getByText('Scheduled',{exact:true}).count(),0);
    await region.getByText('Delivered',{exact:true}).waitFor();
    await region.getByText(/^Dinner starts on /).waitFor();
    assert.deepEqual(errors,[]);
    return ['future-only plans have no Scheduled card','start-today coverage','active lunch with future dinner','overlapping plans','actual delivery retained','no home-page overflow'];
  } finally {await ctx.close();}
}
