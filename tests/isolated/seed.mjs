import { randomUUID, randomInt } from 'node:crypto';
export function serviceDate(after, count=1) {
  const date = new Date(`${after}T12:00:00Z`);
  for (let i=0;i<count;) { date.setUTCDate(date.getUTCDate()+1); if (date.getUTCDay() !== 0) i++; }
  return date.toISOString().slice(0,10);
}
export async function customer(f, quantities=[3,1]) {
  const id=`fixture_${randomUUID().slice(0,8)}`;
  const phone=`88${String(randomInt(0,100000000)).padStart(8,'0')}`;
  const today=new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'});
  const start=serviceDate(today);
  const end=serviceDate(start,2);
  await f.db.query(`INSERT INTO users(id,name,phone_number,username,password_hash,role,location,pincode,gmap_link,rice_quantity)
    VALUES($1,$2,$3,$3,'fixture','client','Fixture area','600001','https://www.google.com/maps?q=13.05,80.27',300)`,[id,`Fixture ${id}`,phone]);
  const plans=[];
  for (const qty of quantities) {
    const plan=`sub_${randomUUID().slice(0,8)}`;
    await f.db.query(`INSERT INTO subscriptions(id,client_id,type,amount,start_date,end_date,subscribe_lunch,subscribe_dinner,dinner_qty)
      VALUES($1,$2,'Fixture Dinner',$3,$4,$5,false,true,$6)`,[plan,id,qty*1000,start,end,qty]);
    plans.push(plan);
  }
  const admin=await f.client('admin');
  const client=await f.client(phone);
  const row = async date => {
    const r=await admin(`admin/today?date=${date}`);
    if (r.status !== 200) throw new Error(JSON.stringify(r));
    return r.data.find(d=>d.client_id===id && d.meal_type==='Dinner');
  };
  await row(start);
  return {id,phone,start,end,replacement:serviceDate(end),plans,admin,client,row};
}
