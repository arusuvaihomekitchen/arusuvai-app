import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import test from 'node:test';
import { invalidateCache, refreshCache, swrFetch } from '../lib/clientCache.ts';

function pendingRequests(t) {
  const requests = [];
  t.mock.method(globalThis, 'fetch', (url, { signal }) => new Promise(resolve => {
    requests.push({
      url, signal,
      finish: data => resolve(Response.json({ success: true, data })),
    });
  }));
  return requests;
}

test('concurrent subscribers share a GET and unsubscribe independently', async t => {
  const requests = pendingRequests(t);
  const values = [];
  const receive = json => values.push(json.data);
  const unsubscribe = swrFetch('/clients', receive);
  const other = swrFetch('/clients', receive, { bypassCache: true });
  unsubscribe();
  assert.equal(requests.length, 1);
  requests[0].finish(1);
  await setImmediate();
  assert.deepEqual(values, [1]);
  swrFetch('/clients', receive)();
  assert.deepEqual(values, [1, 1]);
  assert.equal(requests.length, 1);
  other();
});

test('a fast refresh replaces the original result even if the older request finishes last', async t => {
  const requests = pendingRequests(t);
  const url = '/today?date=2026-12-16';
  const received = [];
  const unsubscribe = swrFetch(url, json => received.push(json.data));
  invalidateCache('/today');
  const refresh = refreshCache(url, url + '&skipSync=1');
  assert.equal(requests[0].signal.aborted, true);
  assert.equal(requests[1].url, url + '&skipSync=1');
  requests[1].finish('new');
  await refresh;
  requests[0].finish('stale');
  await setImmediate();
  swrFetch(url, json => received.push(json.data))();
  assert.deepEqual(received, ['new', 'new']);
  assert.equal(requests.length, 2);
  unsubscribe();
});

test('failed requests release their key for retry', async t => {
  t.mock.method(console, 'error', () => {});
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ success: true, data: 42 }));
  fetch.mock.mockImplementationOnce(async () => Response.json({ success: false, error: 'Offline' }, { status: 503 }));
  const values = [];
  const unsubscribe = swrFetch('/retry', json => values.push(json.data), {
    onError: error => values.push(error.message),
  });
  await setImmediate();
  await refreshCache('/retry');
  assert.deepEqual(values, ['Offline', 42]);
  unsubscribe();
});
