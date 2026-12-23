// Owns a disposable PostgreSQL cluster and a secret-free copy of the app.
// Never loads .env and never accepts a DATABASE_URL or an existing server.
import { mkdtemp, mkdir, cp, symlink, readFile, writeFile, open, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:net';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';

const project = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const root = await realpath(await mkdtemp(join(tmpdir(), 'arusuvai-isolated-')));
const app = join(root, 'app');
const databaseDir = join(root, 'pg');
const marker = `fixture-${randomUUID()}`;
const cleanEnv = { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: tmpdir(), NEXT_TELEMETRY_DISABLED: '1', TZ: 'Asia/Kolkata' };
const bin = process.env.ARUSUVAI_PG_BIN || dirname(execFileSync('/usr/bin/which', ['postgres'], { encoding: 'utf8' }).trim());
const pg = name => join(bin, name);
const port = async () => { const s = createServer(); await new Promise(r => s.listen(0, '127.0.0.1', r)); const p = s.address().port; await new Promise(r => s.close(r)); return p; };
const pgPort = await port();
const appPort = await port();
let server;
let pool;
let started = false;
const run = (cmd, args, env, cwd = project) => new Promise((resolveRun, reject) => {
  const child = spawn(cmd, args, { env, cwd, stdio: 'inherit' });
  child.on('error', reject); child.on('exit', code => code === 0 ? resolveRun() : reject(new Error(`${basename(cmd)} exited ${code}`)));
});
console.log(`Isolated artifacts: ${root}`);
try {
  await mkdir(app);
  const paths = ['app','components','lib','types','i18n','public','migrations','tests','package.json','tsconfig.json','next.config.ts','next-env.d.ts','postcss.config.mjs','eslint.config.mjs','middleware.ts','setup.sql'];
  for (const name of paths) {
    await cp(join(project, name), join(app, name), { recursive: true, filter: source => !basename(source).startsWith('.env') });
  }
  await symlink(join(project, 'node_modules'), join(app, 'node_modules'));
  execFileSync(pg('initdb'), ['-D', databaseDir, '-A', 'trust', '-U', 'fixture_owner', '--no-locale'], { env: cleanEnv, stdio: 'ignore' });
  execFileSync(pg('pg_ctl'), ['-D', databaseDir, '-l', join(root, 'postgres.log'), '-o', `-h 127.0.0.1 -p ${pgPort} -k ${root}`, '-w', 'start'], { env: cleanEnv, stdio: 'ignore' });
  started = true;
  const connection = { host: '127.0.0.1', port: pgPort, user: 'fixture_owner', database: 'postgres', ssl: false };
  pool = new Pool(connection);
  await pool.query('CREATE DATABASE arusuvai_fixture');
  await pool.end();
  connection.database = 'arusuvai_fixture';
  pool = new Pool(connection);
  await pool.query(await readFile(join(app, 'setup.sql'), 'utf8'));
  const migrations = ['2026-12-client-features.sql','2026-12-client-feedback-v2.sql','2026-12-meal-quantities.sql','2026-12-18-delivery-records.sql','2026-12-20-rice-preference.sql','2026-12-21-payment-balances.sql','2026-12-21-payment-installments.sql','2026-12-22-plan-skip-requests.sql'];
  for (let pass = 0; pass < 2; pass++) for (const name of migrations) await pool.query(await readFile(join(app, 'migrations', name), 'utf8'));
  // PostgreSQL forbids CONCURRENTLY inside multi-statement transactions.
  const indexes = (await readFile(join(app, 'migrations/2026-12-performance-indexes.sql'), 'utf8')).replace(/--[^\n]*/g, '').split(';').map(s => s.trim()).filter(Boolean);
  for (const statement of indexes) await pool.query(statement);
  await pool.query("UPDATE users SET password_hash='fixture' WHERE id='admin_1'");
  await pool.query("INSERT INTO site_settings(setting_key,setting_value) VALUES('menu_date_range',$1) ON CONFLICT(setting_key) DO UPDATE SET setting_value=$1", [marker]);
  const manifest = { root, databaseDir, connection, baseURL: `http://127.0.0.1:${appPort}`, marker };
  const manifestPath = join(root, 'fixture.json');
  await writeFile(manifestPath, JSON.stringify(manifest));
  const env = { ...cleanEnv, DATABASE_URL: `postgresql://fixture_owner@localhost:${pgPort}/arusuvai_fixture`, SESSION_SECRET: randomUUID()+randomUUID(), READ_ONLY_MODE: 'false', ARUSUVAI_ISOLATED_MANIFEST: manifestPath, ARUSUVAI_PLAYWRIGHT_MODULE: process.env.ARUSUVAI_PLAYWRIGHT_MODULE || '' };
  const log = await open(join(root, 'next.log'), 'w');
  server = spawn(process.execPath, [join(app,'node_modules/next/dist/bin/next'), 'dev', '--webpack', '-H','127.0.0.1','-p',String(appPort)], { cwd: app, env, stdio: ['ignore',log.fd,log.fd] });
  await log.close();
  let ready = false;
  for (let i = 0; i < 120; i++) {
    if (server.exitCode !== null) throw new Error('Isolated app exited; inspect next.log');
    try { const r = await fetch(`${manifest.baseURL}/api/public/menu?type=veg`); ready = r.ok && (await r.json()).dateRange === marker; } catch {}
    if (ready) break;
    await new Promise(r => setTimeout(r, 500));
  }
  if (!ready) throw new Error('Isolated app did not expose the fixture marker; no API writes were attempted.');
  console.log('Schema: fresh setup, all feature migrations applied twice, performance indexes applied separately.');
  await run(process.execPath, [join(app,'node_modules/typescript/bin/tsc'), '--noEmit','--incremental','false'], env, app);
  const { readdir } = await import('node:fs/promises');
  const files = (await readdir(join(app,'tests'))).filter(s => s.endsWith('.test.mjs')).map(s => join(app,'tests',s));
  await run(process.execPath, ['--test', '--test-concurrency=1', ...files], env, app);
  if (env.ARUSUVAI_PLAYWRIGHT_MODULE) await run(process.execPath, [join(app,'tests/isolated/browser.mjs')], env, app);
  if (process.argv.includes('--build')) {
    server.kill('SIGTERM');
    await new Promise(r => server.once('exit',r));
    await run(process.execPath, [join(app,'node_modules/next/dist/bin/next'), 'build', '--webpack'], env, app);
  }
  console.log('Isolated verification completed. Artifacts retained; backend is stopping.');
} finally {
  if (server && server.exitCode === null) { server.kill('SIGTERM'); await new Promise(r => { server.once('exit',r); setTimeout(r,5000); }); }
  if (pool) await pool.end();
  if (started) execFileSync(pg('pg_ctl'), ['-D', databaseDir, '-m', 'fast', '-w', 'stop'], { env: cleanEnv, stdio: 'ignore' });
}
