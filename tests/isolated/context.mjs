import assert from 'node:assert/strict';
import { readFile, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, basename } from 'node:path';
import { Pool } from 'pg';

export const enabled = !!process.env.ARUSUVAI_ISOLATED_MANIFEST;
export async function fixture() {
  assert.ok(enabled, 'Use node tests/isolated/run.mjs; an arbitrary localhost URL is not sufficient.');
  const manifestPath = await realpath(process.env.ARUSUVAI_ISOLATED_MANIFEST);
  const f = JSON.parse(await readFile(manifestPath,'utf8'));
  const temp = await realpath(tmpdir());
  assert.equal(join(f.root,'fixture.json'),manifestPath);
  assert.equal(join(temp,basename(f.root)),f.root);
  assert.ok(basename(f.root).startsWith('arusuvai-isolated-'));
  assert.equal(f.connection.host,'127.0.0.1');
  assert.equal(f.connection.database,'arusuvai_fixture');
  assert.equal(f.connection.user,'fixture_owner');
  const url = new URL(f.baseURL);
  assert.equal(url.hostname,'127.0.0.1');
  const db = new Pool(f.connection);
  try {
    assert.equal((await db.query('SHOW data_directory')).rows[0].data_directory,f.databaseDir);
    const response = await fetch(new URL('/api/public/menu?type=veg',url));
    assert.equal((await response.json()).dateRange,f.marker,'App must use the disposable database before any test writes');
  } catch (error) { await db.end(); throw error; }
  const client = async username => {
    const response = await fetch(new URL('/api/auth/login',url), { method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username,password:'fixture'}) });
    assert.equal(response.status,200,await response.clone().text());
    const cookie = response.headers.get('set-cookie').split(';')[0];
    return async (path,method='GET',body) => {
      const r = await fetch(new URL(`/api/${path}`,url),{ method,headers:{'content-type':'application/json',cookie},body:body === undefined ? undefined : JSON.stringify(body) });
      const text = await r.text();
      let result; try { result=JSON.parse(text); } catch { result={text}; }
      return {status:r.status,...result};
    };
  };
  return {...f, db, client};
}
