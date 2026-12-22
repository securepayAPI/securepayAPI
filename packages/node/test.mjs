// node --test   (the last test calls the live API with a made-up key; set
// SECUREPAY_OFFLINE=1 to skip it)
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { inspect } from 'node:util';
import { SecurePayAPI, SecurePayAPIError, parseNotification, VERSION } from './index.mjs';

const KEY = 'sp_secret_' + '0'.repeat(32);
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function recorder(answer) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers, redirect: init.redirect, body: init.body ? JSON.parse(init.body) : undefined });
    return typeof answer === 'function' ? answer(url, init) : answer;
  };
  return { calls, fetch };
}
const client = (fetch, mode = 'sandbox', extra = {}) => new SecurePayAPI(KEY, { mode, fetch, ...extra });

test('both module systems export the same things', () => {
  const cjs = createRequire(import.meta.url)('./index.cjs');
  assert.equal(cjs.SecurePayAPI, SecurePayAPI);
  assert.equal(cjs.default, SecurePayAPI);
  assert.equal(typeof VERSION, 'string');
});

test('the constructor refuses a missing or publishable key', () => {
  assert.throws(() => new SecurePayAPI('', { mode: 'live' }), (e) => e instanceof SecurePayAPIError && e.code === 'missing_api_key');
  assert.throws(() => new SecurePayAPI('  \n', { mode: 'live' }), (e) => e.code === 'missing_api_key');
  assert.throws(() => new SecurePayAPI('sp_client_abc', { mode: 'live' }), (e) => e.code === 'publishable_key_given');
  assert.throws(() => new SecurePayAPI('﻿sp_client_abc', { mode: 'live' }), (e) => e.code === 'publishable_key_given');
});

test('a simulated DOM on Node (jsdom) is not mistaken for a browser', () => {
  globalThis.window = { document: {} };
  try {
    assert.equal(new SecurePayAPI(KEY, { mode: 'live' }).mode, 'live');
  } finally {
    delete globalThis.window;
  }
});

test('mode is required: an unset configuration value never means live', () => {
  for (const options of [undefined, null, {}, { mode: undefined }, { mode: null }, { mode: '' }, { mode: 'test' }, { mode: 'LIVE' }]) {
    assert.throws(() => new SecurePayAPI(KEY, options), (e) => e instanceof SecurePayAPIError && e.code === 'mode_invalid', JSON.stringify(options));
  }
  assert.equal(new SecurePayAPI(KEY, { mode: 'live' }).mode, 'live');
  assert.equal(new SecurePayAPI(KEY, { mode: 'sandbox' }).mode, 'sandbox');
});

test('a key with a line break inside is refused without echoing it', async () => {
  const bad = KEY + '\n# prod key';
  assert.throws(() => new SecurePayAPI(bad, { mode: 'live' }), (e) => e.code === 'invalid_api_key_format' && !e.message.includes(KEY));
  assert.throws(() => new SecurePayAPI(KEY + '\r\nX-Injected: 1', { mode: 'live' }), (e) => e.code === 'invalid_api_key_format');
  assert.throws(() => new SecurePayAPI(KEY + '​', { mode: 'live' }), (e) => e.code === 'invalid_api_key_format');
});

test('a key with surrounding whitespace or a byte-order mark is trimmed', async () => {
  const r = recorder(() => json(200, { id: 'pi_1' }));
  await new SecurePayAPI('﻿  ' + KEY + '\r\n', { mode: 'live', fetch: r.fetch }).paymentIntents.retrieve('pi_1');
  assert.equal(r.calls[0].headers.Authorization, 'Bearer ' + KEY);
});

test('the key is not printed when the client is logged or serialised', () => {
  const sp = client(async () => json(200, {}));
  assert.ok(!inspect(sp, { depth: 5, showHidden: true }).includes(KEY));
  assert.ok(!JSON.stringify(sp).includes(KEY));
  assert.ok(!JSON.stringify({ service: { sp } }).includes('sp_secret_'));
  assert.deepEqual(Object.keys(sp).sort(), ['mode', 'paymentIntents']);
});

test('a failed request never carries the key in its message or raw', async () => {
  const sp = client(async () => { throw new TypeError('Headers.append: "Bearer ' + KEY + '" is an invalid header value.'); });
  await assert.rejects(sp.paymentIntents.retrieve('pi_1'), (e) =>
    e.code === 'network_error' && !e.message.includes(KEY) && !inspect(e, { depth: 5 }).includes(KEY));
});

test('create sends the key, the mode of the client and the fields as given', async () => {
  const r = recorder(json(200, { id: 'pi_1', client_secret: 'pi_1_secret_x', amount: 2000, currency: 'USD', status: 'requires_payment', mode: 'sandbox' }));
  const pi = await client(r.fetch).paymentIntents.create({ amount: 2000, currency: 'USD', externalid: 'o1', notify_url: 'https://example.com/n' });
  assert.equal(pi.id, 'pi_1');
  assert.equal(r.calls.length, 1);
  assert.equal(r.calls[0].url, 'https://checkout.securepayapi.com/api/v1/payment-intents');
  assert.equal(r.calls[0].method, 'POST');
  assert.equal(r.calls[0].redirect, 'manual');
  assert.equal(r.calls[0].headers.Authorization, 'Bearer ' + KEY);
  assert.deepEqual(r.calls[0].body, { amount: 2000, currency: 'USD', externalid: 'o1', notify_url: 'https://example.com/n', mode: 'sandbox' });
});

test('create never leaves the client mode: another mode is refused before anything is sent', async () => {
  const r = recorder(() => json(200, { id: 'pi_2' }));
  const sp = client(r.fetch, 'sandbox');
  for (const mode of ['live', 'LIVE', '', 0, false, 'test']) {
    assert.throws(() => sp.paymentIntents.create({ amount: 1, currency: 'USD', mode }), (e) => e instanceof SecurePayAPIError && e.code === 'mode_mismatch', JSON.stringify(mode));
  }
  const live = client(r.fetch, 'live');
  assert.throws(() => live.paymentIntents.create({ amount: 1, currency: 'USD', mode: 'sandbox' }), (e) => e.code === 'mode_mismatch');
  assert.equal(r.calls.length, 0);
  await sp.paymentIntents.create({ amount: 1, currency: 'USD', mode: 'sandbox' });
  await sp.paymentIntents.create({ amount: 1, currency: 'USD', mode: undefined });
  await sp.paymentIntents.create({ amount: 1, currency: 'USD', mode: null });
  assert.deepEqual(r.calls.map((c) => c.body.mode), ['sandbox', 'sandbox', 'sandbox']);
});

test('the mode of a client cannot be changed after it is made', async () => {
  const r = recorder(() => json(200, { id: 'pi_2' }));
  const sp = client(r.fetch, 'sandbox');
  assert.throws(() => { sp.mode = 'live'; }, TypeError);
  assert.throws(() => Object.defineProperty(sp, 'mode', { value: 'live' }), TypeError);
  assert.equal(sp.mode, 'sandbox');
  await sp.paymentIntents.create({ amount: 1, currency: 'USD' });
  assert.equal(r.calls[0].body.mode, 'sandbox');
  assert.equal(sp.paymentState({ status: 'succeeded', amount: 1, currency: 'USD', mode: 'live' }, { amount: 1 }), 'mismatch');
});

test('retrieve and setExternalId address the intent, with the id escaped', async () => {
  const r = recorder(() => json(200, { id: 'pi_3', externalid: 'o3' }));
  const sp = client(r.fetch);
  await sp.paymentIntents.retrieve('pi_3/../x');
  await sp.paymentIntents.setExternalId('pi_3', null);
  assert.equal(r.calls[0].url, 'https://checkout.securepayapi.com/api/v1/payment-intents/pi_3%2F..%2Fx');
  assert.equal(r.calls[0].method, 'GET');
  assert.equal(r.calls[0].body, undefined);
  assert.equal(r.calls[1].method, 'POST');
  assert.deepEqual(r.calls[1].body, { externalid: null });
  assert.throws(() => sp.paymentIntents.retrieve(''), (e) => e.code === 'invalid_request');
});

test('an API error carries status, type, code and message', async () => {
  const r = recorder(json(400, { error: { type: 'invalid_request', code: 'currency_unsupported', message: "Only 'USD' is supported in this version." } }));
  await assert.rejects(client(r.fetch).paymentIntents.create({ amount: 1, currency: 'EUR' }), (e) =>
    e instanceof SecurePayAPIError && e.status === 400 && e.type === 'invalid_request' && e.code === 'currency_unsupported' && /USD/.test(e.message));
});

test('a non-JSON error, a redirect, an empty success and a JSON list are all errors', async () => {
  await assert.rejects(client(async () => new Response('<html>bad gateway</html>', { status: 502 })).paymentIntents.retrieve('pi_1'), (e) => e.status === 502 && e.code === 'http_502');
  await assert.rejects(client(async () => new Response('', { status: 302, headers: { Location: 'https://elsewhere.example/' } })).paymentIntents.retrieve('pi_1'), (e) => e.code === 'http_302');
  await assert.rejects(client(async () => new Response('', { status: 200 })).paymentIntents.retrieve('pi_1'), (e) => e.code === 'invalid_response');
  await assert.rejects(client(async () => json(200, [])).paymentIntents.retrieve('pi_1'), (e) => e.code === 'invalid_response');
});

test('a network failure and a timeout are told apart, and create is not retried', async () => {
  let n = 0;
  const down = client(async () => { n += 1; throw new TypeError('fetch failed'); });
  await assert.rejects(down.paymentIntents.create({ amount: 1, currency: 'USD' }), (e) => e.status === 0 && e.code === 'network_error' && /unknown/.test(e.message));
  assert.equal(n, 1);
  const hang = (url, init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted'))));
  await assert.rejects(client(hang, 'sandbox', { timeoutMs: 20 }).paymentIntents.retrieve('pi_1'), (e) => e.code === 'timeout');
});

test('a huge or infinite timeout does not abort the request at once', async () => {
  const soon = () => new Promise((resolve) => setTimeout(() => resolve(json(200, { id: 'pi_1' })), 30));
  for (const timeoutMs of [Infinity, 2 ** 40, NaN, -1, 'abc']) {
    assert.equal((await client(soon, 'sandbox', { timeoutMs }).paymentIntents.retrieve('pi_1')).id, 'pi_1', String(timeoutMs));
  }
});

test('paymentState tells paid, processing, mismatch and unpaid apart', () => {
  const sp = new SecurePayAPI(KEY, { mode: 'live' });
  const ok = { status: 'succeeded', amount: 2000, currency: 'USD', mode: 'live' };
  const state = (intent, expected = { amount: 2000 }) => sp.paymentState(intent, expected);
  assert.equal(state(ok), 'paid');
  assert.equal(state(ok, { amount: 2000, currency: 'usd' }), 'paid');
  assert.equal(state({ ...ok, status: 'processing' }), 'processing');
  assert.equal(state({ ...ok, status: 'requires_payment' }), 'unpaid');
  assert.equal(state({ ...ok, status: 'failed' }), 'unpaid');
  // a status this version does not know is never "the customer may pay"
  assert.equal(state({ ...ok, status: 'requires_review' }), 'processing');
  assert.equal(state({}), 'processing');
  assert.throws(() => state(null), (e) => e.code === 'invalid_request');
  assert.equal(sp.isPaid(null, { amount: 2000 }), false);
  // money moved, but it is not this order's: never "unpaid"
  assert.equal(state({ ...ok, amount: 1999 }), 'mismatch');
  assert.equal(state({ ...ok, amount: '2000' }), 'mismatch');
  assert.equal(state({ ...ok, mode: 'sandbox' }), 'mismatch');
  assert.equal(state({ ...ok, currency: 'EUR' }), 'mismatch');
  assert.equal(sp.isPaid(ok, { amount: 2000 }), true);
  assert.equal(sp.isPaid({ ...ok, amount: 1999 }, { amount: 2000 }), false);
  assert.throws(() => state(ok, {}), (e) => e.code === 'invalid_request');
  assert.throws(() => state(ok, { amount: '2000' }), (e) => e.code === 'invalid_request');
});

test('parseNotification accepts the documented body and nothing else', () => {
  assert.deepEqual(parseNotification({ id: 'pi_1', status: 'succeeded', externalid: 'o1' }), { id: 'pi_1', status: 'succeeded', externalid: 'o1' });
  assert.deepEqual(parseNotification('{"id":"pi_1","status":"processing","externalid":null}'), { id: 'pi_1', status: 'processing', externalid: null });
  assert.deepEqual(parseNotification(Buffer.from('{"id":"pi_1","status":"succeeded","externalid":"o1"}')), { id: 'pi_1', status: 'succeeded', externalid: 'o1' });
  assert.equal(parseNotification({ id: 'pi_1', status: 'failed' }), null);
  assert.equal(parseNotification({ status: 'succeeded' }), null);
  assert.equal(parseNotification('not json'), null);
  assert.equal(parseNotification(null), null);
});

test('the live API refuses a made-up key in the documented error shape', { skip: Boolean(process.env.SECUREPAY_OFFLINE) }, async () => {
  const sp = new SecurePayAPI(KEY, { mode: 'sandbox' });
  await assert.rejects(sp.paymentIntents.create({ amount: 2000, currency: 'USD' }), (e) =>
    e instanceof SecurePayAPIError && e.status === 401 && e.type === 'authentication' && e.code === 'invalid_api_key');
  await assert.rejects(sp.paymentIntents.retrieve('pi_doesnotexist'), (e) => e.status === 401);
});

// --- securepayapi mcp ---
import { createBridge, runMcp, DOCS_MCP_URL } from './cli.mjs';
import { PassThrough } from 'node:stream';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const rpc = (id, method, params) => JSON.stringify({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) });

test('mcp: a message goes to the docs server as it is and its answer comes back', async () => {
  const seen = [];
  const bridge = createBridge({
    fetch: async (url, init) => {
      seen.push({ url, init });
      const m = JSON.parse(init.body);
      if (m.id === undefined) return new Response('', { status: 202 });
      return json(200, { jsonrpc: '2.0', id: m.id, result: m.method === 'initialize' ? { protocolVersion: '2025-06-18' } : { ok: true } });
    },
  });
  const hello = rpc(1, 'initialize', { protocolVersion: '2025-06-18' });
  assert.deepEqual((await bridge.handle(hello)).map(JSON.parse), [{ jsonrpc: '2.0', id: 1, result: { protocolVersion: '2025-06-18' } }]);
  assert.equal(seen[0].url, DOCS_MCP_URL);
  assert.equal(seen[0].init.body, hello);
  assert.equal(seen[0].init.redirect, 'error');
  assert.equal(seen[0].init.headers['MCP-Protocol-Version'], undefined);
  // A notification has no answer; later requests name the agreed revision.
  assert.deepEqual(await bridge.handle(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })), []);
  await bridge.handle(rpc(2, 'tools/list'));
  assert.equal(seen[2].init.headers['MCP-Protocol-Version'], '2025-06-18');
  // A message that names its own revision is not contradicted by a header.
  await bridge.handle(rpc(3, 'tools/list', { _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' } }));
  assert.equal(seen[3].init.headers['MCP-Protocol-Version'], undefined);
  assert.deepEqual(await bridge.handle('   '), []);
});

test('mcp: every request gets an answer, also when the server cannot be reached', async () => {
  const down = createBridge({ fetch: async () => { throw Object.assign(new Error('fetch failed'), { cause: { code: 'ENOTFOUND' } }); } });
  const [lost] = (await down.handle(rpc(7, 'tools/list'))).map(JSON.parse);
  assert.equal(lost.id, 7);
  assert.match(lost.error.message, /could not be reached \(ENOTFOUND\)/);
  assert.deepEqual(await down.handle(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })), []);
  const [bad] = (await down.handle('{not json')).map(JSON.parse);
  assert.equal(bad.error.code, -32700);
  // An error the server words itself is passed on, whatever the HTTP status.
  const refused = createBridge({ fetch: async () => json(429, { jsonrpc: '2.0', id: 8, error: { code: -32000, message: 'Too many requests' } }) });
  assert.equal(JSON.parse((await refused.handle(rpc(8, 'tools/call')))[0]).error.message, 'Too many requests');
  const page = createBridge({ fetch: async () => new Response('<html>Bad gateway</html>', { status: 502 }) });
  assert.match(JSON.parse((await page.handle(rpc(9, 'tools/list')))[0]).error.message, /502/);
  const empty = createBridge({ fetch: async () => new Response('', { status: 500 }) });
  assert.equal(JSON.parse((await empty.handle(rpc(10, 'tools/list')))[0]).id, 10);
});

test('mcp: one line out per answer, and the run ends when the input ends', async () => {
  const input = new PassThrough();
  const output = new PassThrough();
  let out = '';
  output.on('data', (c) => (out += c));
  const done = runMcp({ input, output, fetch: async (url, init) => json(200, { jsonrpc: '2.0', id: JSON.parse(init.body).id, result: {} }) });
  input.write(rpc(1, 'ping') + '\n' + rpc(2, 'ping') + '\r\n');
  input.end(rpc(3, 'ping'));
  await done;
  assert.deepEqual(out.trim().split('\n').map((l) => JSON.parse(l).id).sort(), [1, 2, 3]);
});

test('mcp: the command over the live docs server lists the three tools', { skip: Boolean(process.env.SECUREPAY_OFFLINE) }, async () => {
  const child = spawn(process.execPath, [fileURLToPath(new URL('./cli.mjs', import.meta.url)), 'mcp'], { stdio: ['pipe', 'pipe', 'pipe'] });
  let out = '';
  let err = '';
  child.stdout.on('data', (c) => (out += c));
  child.stderr.on('data', (c) => (err += c));
  child.stdin.write(rpc(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } }) + '\n');
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  child.stdin.write(rpc(2, 'tools/list') + '\n');
  child.stdin.end(rpc(3, 'tools/call', { name: 'search_docs', arguments: { query: 'webhook' } }) + '\n');
  const code = await new Promise((resolve) => child.on('close', resolve));
  assert.equal(code, 0);
  assert.equal(err, '');
  const answers = Object.fromEntries(out.trim().split('\n').map((l) => JSON.parse(l)).map((a) => [a.id, a]));
  assert.equal(answers[1].result.protocolVersion, '2025-06-18');
  assert.deepEqual(answers[2].result.tools.map((t) => t.name).sort(), ['get_page', 'list_pages', 'search_docs']);
  assert.equal(answers[3].error, undefined);
  assert.ok(answers[3].result.content.length > 0);
});
