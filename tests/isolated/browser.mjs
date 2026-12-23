// All requests are restricted to the owned synthetic app. External pages, tiles,
// telephone handlers and WhatsApp are never opened by these checks.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import ExcelJS from 'exceljs';
import { fixture } from './context.mjs';
import { customer } from './seed.mjs';
import { checkClientHome } from './clientHomeChecks.mjs';
const require=createRequire(import.meta.url);
const {chromium,webkit}=require(process.env.ARUSUVAI_PLAYWRIGHT_MODULE);
const f=await fixture();
const results=[];
const out=join(f.root,'screenshots');await mkdir(out,{recursive:true});
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function visible(locator) { await locator.waitFor({state:'visible',timeout:20000}); }
async function noOverflow(page,label) {
  const gap=await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth);
  assert.ok(gap<=1,`${label}: document overflows by ${gap}px`);
}
async function saved(page,path,action) {
  const response=page.waitForResponse(r=>r.url().includes(path) && r.request().method()!=='GET');
  await action();const r=await response;assert.ok(r.ok(),`${path}: ${r.status()} ${await r.text()}`);
}
try {
 for(const [engine,tool] of [['chromium',chromium],['webkit',webkit]]) {
  if (!existsSync(tool.executablePath())) { results.push({engine,status:'not tested: browser executable unavailable'}); continue; }
  const browser=await tool.launch({headless:true});
  try { for(const width of [390,1440]) {
   console.log(`Browser checks: ${engine} ${width}px`);
   const s=await customer(f,[3,1]);
   const ctx=await browser.newContext({baseURL:f.baseURL,viewport:{width,height:width<500?844:960},isMobile:width<500,hasTouch:width<500});
   await ctx.route('**/*',route=>new URL(route.request().url()).origin===new URL(f.baseURL).origin ? route.continue() : route.abort());
   const errors=[];
   const p=await ctx.newPage();p.on('pageerror',e=>errors.push(e.message));
   assert.ok((await ctx.request.post('/api/auth/login',{data:{username:'admin',password:'fixture'}})).ok());
   await p.goto(`/admin/clients/${s.id}`);
   await p.getByRole('button',{name:'Edit Info',exact:true}).click();
   await p.getByLabel('Rice Quantity',{exact:true}).selectOption('500');
   await saved(p,`/api/admin/clients/${s.id}`,()=>p.getByRole('button',{name:'Save Changes',exact:true}).click());
   await visible(p.getByText('500 g',{exact:true}));
   assert.equal((await f.db.query('SELECT rice_quantity FROM users WHERE id=$1',[s.id])).rows[0].rice_quantity,500);
   const month=Number(s.start.slice(5,7)),year=Number(s.start.slice(0,4));
   const payment=`${s.id}-${year}-${month}`;
   await f.db.query(`INSERT INTO payments(id,client_id,subscription_id,month,year,amount) VALUES($1,$2,$3,$4,$5,4000)`,[payment,s.id,s.plans[0],month,year]);
   await p.reload();
   await p.getByRole('button',{name:'Record Payment',exact:true}).click();
   await p.getByLabel('Amount received now (₹)',{exact:true}).fill('1500');
   await saved(p,`/api/admin/payments/${payment}`,()=>p.getByRole('button',{name:'✓ Record Payment',exact:true}).click());
   await visible(p.getByRole('button',{name:'Record Payment',exact:true}));
   await p.getByRole('button',{name:'Record Payment',exact:true}).click();
   await visible(p.getByText(/Recorded paid ₹1,500/));
   await noOverflow(p,'payment modal');
   await p.screenshot({path:join(out,`${engine}-${width}-payment.png`),fullPage:true});
   await p.getByRole('button',{name:'Close',exact:true}).last().click();
   const loaded=p.waitForResponse(r=>r.url().includes('/api/admin/today?date='));
   await p.goto('/admin');
   await loaded;
   await p.waitForLoadState('networkidle');
   await Promise.all([
     p.waitForResponse(r=>r.url().includes(`/api/admin/today?date=${s.start}`)),
     p.locator('input[type="date"]').first().fill(s.start),
   ]);
   await p.getByRole('button',{name:/Dinner \(/}).click();
   await p.getByPlaceholder("Search Today's List",{exact:true}).fill(s.phone);
   await visible(p.getByRole('checkbox',{name:`Select Fixture ${s.id}`,exact:true}));
   if(width<500) await p.getByRole('button',{name:/Filters & actions/}).click();
   await p.getByLabel('Rice quantity',{exact:true}).click();
   await p.getByRole('button',{name:'500 g',exact:true}).click();
   await visible(p.getByRole('checkbox',{name:`Select Fixture ${s.id}`,exact:true}));
   // Exercise the actual download links and read the resulting workbooks.
   async function downloadBook(name) {
     const downloaded=p.waitForEvent('download');
     await p.getByRole('link',{name,exact:true}).click();
     const download=await downloaded;
     const chunks=[];for await(const chunk of await download.createReadStream()) chunks.push(chunk);
     const book=new ExcelJS.Workbook();await book.xlsx.load(Buffer.concat(chunks));
     return book;
   }
   const filteredBook=await downloadBook('📊 Export filtered list');
   assert.equal(filteredBook.getWorksheet('Filtered List').rowCount,2);
   assert.equal(filteredBook.getWorksheet('Filtered List').getRow(2).getCell(4).value,`Fixture ${s.id}`);
   const fullBook=await downloadBook('📊 Export full day');
   assert.ok(fullBook.getWorksheet("Complete Today's List").rowCount>2);
   await noOverflow(p,'export actions');
   await p.screenshot({path:join(out,`${engine}-${width}-exports.png`),fullPage:true});
   // Keep the override locked while switching to the customer screen below.
   const weekday=new Date(`${s.start}T12:00:00Z`).toLocaleDateString('en-US',{weekday:'long',timeZone:'UTC'});
   await f.db.query(`INSERT INTO weekly_menu(menu_type,day_of_week,meal_type,items,alt_title,alt_items)
     VALUES('veg',$1,'Dinner',ARRAY['Standard fixture dinner'],'Fixture alternative',ARRAY['Alternative fixture dinner'])
     ON CONFLICT(menu_type,day_of_week,meal_type) DO UPDATE SET alt_title=EXCLUDED.alt_title,alt_items=EXCLUDED.alt_items`,[weekday]);
   const todayReload=p.waitForResponse(r=>r.url().includes('/api/admin/today?date='));
   await p.reload();await todayReload;await p.waitForLoadState('networkidle');
   // Refresh retains only the date default, so explicitly reselect this fixture.
   if(await p.locator('input[type="date"]').first().inputValue()!==s.start) {
     await Promise.all([p.waitForResponse(r=>r.url().includes(`/api/admin/today?date=${s.start}`)),p.locator('input[type="date"]').first().fill(s.start)]);
   }
   await p.getByRole('button',{name:/Dinner \(/}).click();
   await p.getByPlaceholder("Search Today's List",{exact:true}).fill(s.phone);
   await saved(p,'/meal-choice',()=>p.getByRole('button',{name:'⇄ Switch to Fixture alternative (Override)',exact:true}).click());
   await visible(p.getByRole('button',{name:'Release admin override',exact:true}));
   await p.getByRole('button',{name:'Skip for user',exact:true}).click();
   await p.getByLabel('Choose a plan',{exact:true}).selectOption(s.plans[0]);
   await saved(p,'/api/admin/plan-skip-requests',()=>p.getByRole('button',{name:'Skip 1 box',exact:true}).click());
   await visible(p.getByRole('button',{name:'Undo Plan Skip',exact:true}));
   await noOverflow(p,'Today partial skip');
   await p.screenshot({path:join(out,`${engine}-${width}-skip.png`),fullPage:true});
   const requests=(await f.db.query("SELECT * FROM plan_skip_requests WHERE client_id=$1",[s.id])).rows;
   assert.equal(requests.length,1);assert.equal(requests[0].skip_qty,1);
   assert.ok((await ctx.request.post('/api/auth/login',{data:{username:s.phone,password:'fixture'}})).ok());
   // Delay today's response so it arrives after tomorrow's options. The
   // selected date and admin lock must survive that late response.
   const today=new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'});
   const isTodayMealURL=url=>url.origin===new URL(f.baseURL).origin && url.pathname==='/api/client/meal-choice' && url.searchParams.get('date')===today;
   await ctx.route(isTodayMealURL,async route=>{const response=await route.fetch();await wait(750);await route.fulfill({response});});
   const startedToday=p.waitForRequest(r=>isTodayMealURL(new URL(r.url())));
   const lateToday=p.waitForResponse(r=>isTodayMealURL(new URL(r.url())));
   await p.goto('/client');await startedToday;
   const nextDateLabel=new Date(`${s.start}T12:00:00+05:30`).toLocaleDateString('en-IN',{day:'numeric',month:'short',timeZone:'Asia/Kolkata'});
   await p.getByRole('button',{name:new RegExp(`^(Tomorrow|Mon|Tue|Wed|Thu|Fri|Sat), ${nextDateLabel}$`)}).click();
   await lateToday;await p.waitForLoadState('networkidle');
   await visible(p.getByText('🔒 Admin has set this meal. Contact the kitchen to change it.',{exact:true}));
   assert.equal(await p.getByRole('button',{name:'Switch to Standard Meal',exact:true}).count(),0);
   await noOverflow(p,'customer override lock');
   await p.screenshot({path:join(out,`${engine}-${width}-override.png`),fullPage:true});
   // A separate admin tab releases the override through the real control.
   const adminCtx=await browser.newContext({baseURL:f.baseURL,viewport:{width,height:width<500?844:960}});
   await adminCtx.route('**/*',route=>new URL(route.request().url()).origin===new URL(f.baseURL).origin ? route.continue() : route.abort());
   await adminCtx.request.post('/api/auth/login',{data:{username:'admin',password:'fixture'}});
   const ap=await adminCtx.newPage();
   const adminLoaded=ap.waitForResponse(r=>r.url().includes('/api/admin/today?date='));
   await ap.goto('/admin');await adminLoaded;await ap.waitForLoadState('networkidle');
   await Promise.all([ap.waitForResponse(r=>r.url().includes(`/api/admin/today?date=${s.start}`)),ap.locator('input[type="date"]').first().fill(s.start)]);
   await ap.getByRole('button',{name:/Dinner \(/}).click();
   await ap.getByPlaceholder("Search Today's List",{exact:true}).fill(s.phone);
   await saved(ap,'/meal-choice',()=>ap.getByRole('button',{name:'Release admin override',exact:true}).click());
   await adminCtx.close();
   const mealLoaded=p.waitForResponse(r=>r.url().includes('/api/client/meal-choice?date='));
   await p.reload();await mealLoaded;
   await p.getByRole('button',{name:new RegExp(`^(Tomorrow|Mon|Tue|Wed|Thu|Fri|Sat), ${nextDateLabel}$`)}).click();
   await saved(p,'/api/client/meal-choice',()=>p.getByRole('button',{name:'Switch to Standard Meal',exact:true}).click());
   await visible(p.getByText('✓ Saved',{exact:true}));
   const chosen=(await f.db.query("SELECT meal_choice,meal_choice_overridden_by_admin FROM daily_deliveries WHERE client_id=$1 AND date=$2 AND meal_type='Dinner'",[s.id,s.start])).rows[0];
   assert.equal(chosen.meal_choice,'default');assert.equal(chosen.meal_choice_overridden_by_admin,false);
   await p.goto('/client/history');
   await visible(p.getByRole('region',{name:'Plan-specific skip history'}));
   await visible(p.getByText(/Replacement boxes are included/));
   await noOverflow(p,'client history');
   await p.screenshot({path:join(out,`${engine}-${width}-history.png`),fullPage:true});
   // The public weekly menu remains usable while signed in at each viewport.
   await p.goto('/menu');await visible(p.getByText('Weekly Menu',{exact:true}));await noOverflow(p,'weekly menu');
   await p.screenshot({path:join(out,`${engine}-${width}-menu.png`),fullPage:true});
   assert.deepEqual(errors,[],`${engine} ${width}: runtime errors`);
   results.push({engine,width,checks:['profile rice save','partial payment and reopen','rice filter','filtered and full Excel downloads','admin override lock/release and customer edit','late today response cannot overwrite tomorrow','admin plan skip','customer plan history','weekly menu','no page overflow','no runtime errors']});
   await ctx.close();
   const homeChecks=await checkClientHome({f,browser,engine,width,out});
   results.push({engine,width,homeChecks});
  }} finally {await browser.close();}
 }
 console.log(JSON.stringify(results,null,2));
 await writeFile(join(f.root,'browser-results.json'),JSON.stringify(results,null,2));
} finally {await f.db.end();}
