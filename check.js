const { Pool } = require('pg');
require('dotenv').config({ path: '.env.local' });
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
async function check() {
  try {
    const res = await pool.query("SELECT id FROM users WHERE phone_number = '9176294460'");
    const uid = res.rows[0].id;
    const subRes = await pool.query("SELECT id, amount, start_date, end_date, status, type FROM subscriptions WHERE client_id = $1", [uid]);
    console.log('Subscriptions:', subRes.rows);
    const skipRes = await pool.query("SELECT id, date, status, meal_type FROM skip_requests WHERE client_id = $1", [uid]);
    console.log('Skips:', skipRes.rows);
  } catch(e) { console.error(e) } finally { pool.end(); }
}
check();
