// Run with npm test from _worker. Only esbuild reads the website sources;
// the worker receives fresh synthetic bindings and every outbound call is mocked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomInt } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import limits from '../../voice-limits.js';
const base = new URL('../', import.meta.url);
const require = createRequire(new URL('package.json', base));
const config = JSON.parse(readFileSync(new URL('wrangler.jsonc', base), 'utf8'));
const { Miniflare, convertV4MiniflareOptions } = require('miniflare');
const { buildSync } = require('esbuild');
const ORIGIN = 'https://lh1044413868-pixel.github.io';
const DAY = 86400000;
const item = { op: 'add', target: -1, id: 'app:0', opt: 0, qty: 1, zh: '', en: '' };
const ticket = { text: '一份春卷', lines: [] };
const bundle = buildSync({
  entryPoints: [fileURLToPath(new URL('index.mjs', base))],
  write: false,
  bundle: true,
  platform: 'neutral',
  format: 'esm',
  loader: { '.html': 'text' },
  external: ['cloudflare:*', 'node:*']
}).outputFiles[0].text;
function fixture(t, { bindings = {}, fault } = {}) {
  const pin = '0' + randomInt(100, 1000);
  const wrong = '9' + pin.slice(1);
  const out = [];
  const mockProblems = [];
  async function mock(req) {
    const path = new URL(req.url).pathname;
    out.push(path);
    try {
      assert.equal(new URL(req.url).origin, 'https://api.openai.com');
      assert.equal(req.headers.get('Authorization'), 'Bearer test');
      if (fault) return fault();
      if (path === '/v1/audio/transcriptions') {
        const form = await req.formData();
        assert.equal(form.get('model'), 'gpt-transcribe');
        assert.ok(form.get('file').size > 0);
        return Response.json({ text: ticket.text });
      }
      assert.equal(path, '/v1/responses');
      const params = await req.json();
      assert.equal(params.store, false);
      assert.ok(!JSON.stringify(params).includes('FIXTURE_PRIVATE_FIELD'));
      const reply = JSON.stringify(
        params.text.format.name === 'note' ? { translation: 'Less oil' } : { actions: [item], unmatched: [] }
      );
      return Response.json({
        status: 'completed',
        output: [{ type: 'message', content: [{ type: 'output_text', text: reply }] }]
      });
    } catch (e) {
      mockProblems.push(e.message);
      return new Response(null, { status: 400 });
    }
  }
  const options = {
    name: 'local-api',
    host: '127.0.0.1',
    cf: false,
    enableDevRegistry: false,
    modules: true,
    script: bundle,
    compatibilityDate: config.compatibility_date,
    unsafeInspectDurableObjects: true,
    compatibilityFlags: config.compatibility_flags || [],
    bindings: { STAFF_PIN: pin, OPENAI_API_KEY: 'test', ...bindings },
    durableObjects: { STAFF: { className: 'Staff', useSQLite: true } },
    outboundService: mock
  };
  const worker = new Miniflare(convertV4MiniflareOptions ? convertV4MiniflareOptions(options) : options);
  t.after(async () => {
    await worker.dispose();
    assert.deepEqual(mockProblems, []);
  });
  async function call(route, { token, body = {}, origin = ORIGIN, method = 'POST', headers = {} } = {}) {
    const h = { Origin: origin, ...headers };
    if (token) h.Authorization = 'Bearer ' + token;
    if (method === 'GET' || method === 'OPTIONS') body = undefined;
    else if (body instanceof FormData) {
      const serialized = new Response(body);
      h['Content-Type'] = serialized.headers.get('Content-Type');
      body = new Uint8Array(await serialized.arrayBuffer());
    } else if (body instanceof ReadableStream) {
      h['Content-Type'] = 'application/json';
    } else {
      h['Content-Type'] = 'application/json';
      body = JSON.stringify(body);
    }
    const r = await worker.dispatchFetch('https://worker.local/api/' + route, { method, headers: h, body, duplex:'half' });
    const raw = await r.text();
    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      data = {};
    }
    return { status: r.status, headers: r.headers, data };
  }
  const login = (remember = false, password = pin) => call('login', { body: { password, remember } });
  async function issue(remember = false) {
    const r = await login(remember);
    assert.equal(r.status, 200, r.data.error);
    assert.equal(r.headers.get('access-control-allow-origin'), ORIGIN);
    assert.match(r.headers.get('cache-control') || '', /no-store/);
    assert.ok(r.data.token?.length >= 32);
    assert.ok(r.data.expires > Date.now());
    return r.data;
  }
  async function storage() {
    const [id] = await worker.listDurableObjectIds('Staff', 'local-api');
    return worker.unsafeGetDurableObjectStorage('local-api', 'Staff', { id });
  }
  return { storage, call, login, issue, wrong, out, pin };
}
function fail(r, statuses) {
  assert.ok(
    statuses.includes(r.status),
    'unexpected ' + r.status + ' ' + r.data.error + ', expected ' + statuses
  );
  assert.equal(typeof r.data.error, 'string');
  assert.ok(!r.data.token);
}
test('CORS allows only legitimate preflight and origin, never calls upstream without login', async (t) => {
  const { call, out, pin } = fixture(t);
  const preflight = await call('order', {
    method: 'OPTIONS',
    headers: {
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'Authorization, Content-Type'
    }
  });
  assert.ok([200, 204].includes(preflight.status));
  assert.equal(preflight.headers.get('access-control-allow-origin'), ORIGIN);
  assert.match(preflight.headers.get('access-control-allow-headers'), /authorization/i);
  assert.match(preflight.headers.get('access-control-allow-headers'), /content-type/i);
  const denied = await call('login', {
    body: { password: pin, remember: false },
    origin: 'https://untrusted.invalid'
  });
  assert.equal(denied.status, 403);
  assert.ok(!denied.headers.has('access-control-allow-origin'));
  for (const route of ['session', 'logout', 'order', 'words']) {
    for (const token of [undefined, '0'.repeat(64)]) {
      const r = await call(route, { body: ticket, token });
      if (route === 'logout' && r.status === 200 && r.data.ok) continue; // idempotent logout
      fail(r, [401]);
    }
  }
  assert.ok([404, 405].includes((await call('login', { method: 'GET' })).status));
  assert.equal((await call('missing')).status, 404);
  assert.deepEqual(out, []);
});
test('five wrong logins temporarily lock the login, including a correct attempt', async (t) => {
  const { login, wrong, out, storage, issue } = fixture(t);
  for (let i = 0; i < 5; i++) fail(await login(false, wrong), i === 4 ? [401, 429] : [401]);
  const denied = await login();
  fail(denied, [429]);
  assert.ok(Number(denied.headers.get('Retry-After')) > 0);
  const db = await storage();
  await db.exec('UPDATE failures SET at = ?', Date.now() - 16 * 60000);
  await issue();
  assert.deepEqual(out, []);
});
test('leading zero PIN, independent sessions, remember duration and revocation', async (t) => {
  const { call, issue, out } = fixture(t);
  const temporary = await issue(),
    permanent = await issue(true);
  assert.notEqual(temporary.token, permanent.token);
  assert.ok(temporary.expires < permanent.expires);
  assert.ok(Math.abs(permanent.expires - Date.now() - 30 * DAY) < 60000);
  const token = temporary.token;
  const session = await call('session', { token });
  assert.equal(session.status, 200);
  assert.equal(session.data.expires, temporary.expires);
  assert.equal((await call('logout', { token })).data.ok, true);
  fail(await call('session', { token }), [401]);
  fail(await call('order', { token, body: ticket }), [401]);
  fail(await call('words', { token }), [401]);
  assert.equal((await call('session', { token: permanent.token })).status, 200);
  assert.deepEqual(out, []);
});
test('expired synthetic session cannot order', async (t) => {
  const { storage, issue, call, out } = fixture(t);
  const { token } = await issue(true);
  const db = await storage();
  await db.exec('UPDATE sessions SET expires = ?', Date.now() - 1000);
  fail(await call('session', { token }), [401]);
  fail(await call('order', { token, body: ticket }), [401]);
  fail(await call('words', { token }), [401]);
  assert.deepEqual(out, []);
});
const initial = {version:0, rows:[], conflict:false};
const suggestion = {op:'confirm', alias:'叉休凡', id:'fr:2', base:0};

async function books(t) {
  const f = fixture(t, {bindings:{OPENAI_API_KEY:''}});
  t.after(() => assert.deepEqual(f.out, []));
  const first = (await f.issue()).token, second = (await f.issue(true)).token;
  function device(token) {
    return async (...changes) => {
      const response = await f.call('words', {token, body:changes.length ? {changes} : {}});
      assert.equal(response.status, 200, response.data.error);
      assert.match(response.headers.get('cache-control'), /no-store/);
      return response.data;
    };
  }
  return {...f, first, second, a:device(first), b:device(second)};
}
test('store vocabulary uses login, CORS and current session even after a slow upload', async t => {
  const {call, first, b} = await books(t);
  const preflight = await call('words', {method:'OPTIONS'});
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), ORIGIN);
  const body = {changes:[suggestion]};
  assert.equal((await call('words', {token:first, body, origin:'https://untrusted.invalid'})).status, 403);
  fail(await call('words', {body}), [401]);
  const ready = Promise.withResolvers(), finish = Promise.withResolvers();
  const stream = new ReadableStream({
    async pull(controller) {
      const bytes = new TextEncoder().encode(JSON.stringify(body));
      controller.enqueue(bytes.slice(0, 5));
      ready.resolve();
      await finish.promise;
      controller.enqueue(bytes.slice(5));
      controller.close();
    }
  });
  const uploading = call('words', {token:first, body:stream});
  await ready.promise;
  try {
    assert.equal((await call('logout', {token:first})).status, 200);
  } finally {
    finish.resolve();
  }
  fail(await uploading, [401]);
  fail(await call('words', {token:first, body}), [401]);
  assert.deepEqual(await b(), initial);
});
test('matching confirmations from two devices count once per version, corrections are immediate', async t => {
  const {a,b} = await books(t);
  assert.deepEqual(await a(), initial);
  const pending = {version:1, rows:[{alias:'叉休凡', id:'fr:2', ready:false}], conflict:false};
  assert.deepEqual(await a(suggestion, suggestion), pending);
  assert.deepEqual(await b(suggestion), pending);
  const ready = {version:2, rows:[{alias:'叉休凡', id:'fr:2', ready:true}], conflict:false};
  assert.deepEqual(await b({...suggestion, base:1}), ready);
  assert.deepEqual(await a(suggestion), ready);
  assert.deepEqual(await a({...suggestion, base:2, id:'fr:4'}), {...ready,conflict:true});
  const correction = {...suggestion,op:'correct',id:'fr:4',base:2};
  const current = {version:3, rows:[{alias:'叉休凡', id:'fr:4', ready:true}], conflict:false};
  assert.deepEqual(await a(correction), current);
  assert.deepEqual(await a(correction), current);
  assert.deepEqual(await b({...suggestion, op:'correct',base:2}), {...current,conflict:true});
  assert.deepEqual(await b(), current);
});
test('concurrent corrections preserve one winner; stale unrelated words are still saved', async t => {
  const {a,b} = await books(t);
  const first = {...suggestion,op:'correct',alias:'char-Faan'};
  const second = {...first,alias:"Char'faan",id:'fr:4'};
  const responses = await Promise.all([a(first), b(second)]);
  assert.deepEqual(responses.map(r=>r.conflict).sort(), [false,true]);
  assert.deepEqual(responses[0].rows, responses[1].rows);
  const [winner] = responses[0].rows;
  const loser = winner.id === first.id ? second : first;
  const result = await b({...loser,alias:'CHAR FAAN'}, {...first,alias:'茶烧反'});
  assert.deepEqual(result, {version:2,conflict:true,rows:[{alias:'茶烧反',id:'fr:2',ready:true},winner]});
  assert.deepEqual(await a({op:'forget',alias:'CHAR FAAN',base:0}), result);
});
test('imports never promote or resurrect words, deletion retains only a hash and its revision', async t => {
  const {a,b,storage} = await books(t);
  const incoming = {...suggestion,op:'import',ready:false};
  const pending = {version:1,rows:[{alias:incoming.alias,id:'fr:2',ready:false}],conflict:false};
  assert.deepEqual(await a(incoming), pending);
  assert.deepEqual(await b({...incoming,ready:true,base:1}), pending);
  const forget = {op:'forget',alias:incoming.alias,base:1};
  const deleted = {...initial,version:2};
  assert.deepEqual(await a(forget), deleted);
  assert.deepEqual(await b(forget), deleted);
  assert.deepEqual(await b({...incoming,base:2}), {...deleted,conflict:true});
  assert.deepEqual(await b({...suggestion,op:'correct',base:1}), {...deleted,conflict:true});
  const db = await storage();
  const [row] = await db.exec('SELECT * FROM vocabulary');
  assert.match(row.fingerprint, /^[a-f0-9]{64}$/);
  assert.deepEqual(row, {fingerprint:row.fingerprint,version:2,alias:null,id:null,ready:null});
  const approved = await a({...suggestion,op:'correct',base:2});
  assert.deepEqual(approved, {version:3,rows:[{alias:incoming.alias,id:'fr:2',ready:true}],conflict:false});
  const migrated = await b({...incoming,alias:'茶烧反',ready:true});
  assert.deepEqual(migrated.rows, [{alias:'茶烧反',id:'fr:2',ready:true},...approved.rows]);
});
test('invalid fields, too many changes, private text, fixed terms or bad menu IDs reject the whole batch', async t => {
  const {call,first,b} = await books(t);
  const invalid = [
    null, [], {}, {...suggestion,id:'fr:999'}, {...suggestion,op:'invent'}, {...suggestion,base:1},
    {...suggestion,base:-1}, {...suggestion,base:0.2}, {...suggestion,base:'0'},
    {...suggestion,ready:true}, {...suggestion,op:'forget'}, {...suggestion,op:'import'},
    {...suggestion,op:'import',ready:1}, {...suggestion,note:'extra'}, {...suggestion,alias:23},
    ...['电话 0000000000','for Test Person','不要葱','七 five','分FIVE','薯条','鸡翅配虾炒饭',
      '加胡椒','Cajun','ketchup','a'.repeat(25)].map(alias=>({...suggestion,alias}))
  ];
  const send = body => call('words', {token:first,body});
  for (const bad of invalid) fail(await send({changes:[suggestion,bad]}), [400]);
  for (const body of [null, [], {changes:null}, {changes:[suggestion], text:'extra'},
    {changes:Array(51).fill(suggestion)}]) fail(await send(body), [400]);
  fail(await send({changes:[{...suggestion, alias:'x'.repeat(20000)}]}), [413]);
  fail(await send(new FormData()), [415]);
  assert.deepEqual(await b(), initial);
  assert.equal((await send({changes:Array(50).fill(suggestion)})).data.version, 1);
});
function audioFile(type, filename, bytes) {
  const form = new FormData();
  form.append('lines', '[]');
  form.append('audio', new Blob([bytes], { type }), filename);
  return form;
}
test('malformed text, excessive length and non-audio rejected before mock AI', async (t) => {
  const { call, issue, out } = fixture(t);
  const { token } = await issue();
  for (const body of [
    { text: ' ', lines: [] },
    { text: '菜'.repeat(limits.textChars+1), lines: [] },
    { text: 'x'.repeat(128 * 1024), lines: [] },
    { text: '牛炒饭', lines: 'bad' },
    audioFile('text/plain', 'note.txt', 'not audio'),
    audioFile('audio/wav', 'sample.wav', new Uint8Array(limits.audioBytes+1))
  ]) {
    fail(await call('order', { token, body }), [400, 413, 415, 422]);
  }
  assert.deepEqual(out, []);
});
test('a full five-minute iPad recording reaches transcription before parsing, with no private fields', async (t) => {
  const { call, issue, out } = fixture(t);
  const { token } = await issue();
  const body = {
    ...ticket,
    cust: 'FIXTURE_PRIVATE_FIELD',
    phone: 'FIXTURE_PRIVATE_FIELD',
    lines: [
      { en: 'Beef Fried Rice', zh: '牛炒饭', opt: '大 Qt', n: 1, note: '', cust: 'FIXTURE_PRIVATE_FIELD' }
    ]
  };
  const result = await call('order', { token, body });
  assert.equal(result.status, 200, result.data.error);
  assert.deepEqual(result.data.actions, [item]);
  const wav = Buffer.alloc(44 + 32000 * limits.seconds);
  assert.equal(wav.length, 9600044);
  wav.write('RIFF');
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(16000, 24);
  wav.writeUInt32LE(32000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(wav.length - 44, 40);
  const audio = await call('order', { token, body: audioFile('audio/wav', 'order.wav', wav) });
  assert.equal(audio.status, 200, audio.data.error);
  assert.equal(audio.data.text, ticket.text);
  assert.deepEqual(audio.data.actions, [item]);
  assert.deepEqual(out, ['/v1/responses', '/v1/audio/transcriptions', '/v1/responses']);
});
test('only approved note text reaches the translator, and it needs an active login', async (t) => {
  const { call, issue, out } = fixture(t);
  const body = {
    translate: '少油',
    phone: 'FIXTURE_PRIVATE_FIELD',
    lines: [{ note: 'FIXTURE_PRIVATE_FIELD' }]
  };
  fail(await call('order', { body }), [401]);
  const { token } = await issue();
  const result = await call('order', { token, body });
  assert.deepEqual(result.data, { zh: '少油', en: 'Less oil' });
  assert.deepEqual(out, ['/v1/responses']);
  await call('logout', { token });
  fail(await call('order', { token, body }), [401]);
  assert.equal(out.length, 1);
});
test('504 authenticated mock AI requests in less than one minute have no site-imposed minute or daily cap', async (t) => {
  const { call, issue, out } = fixture(t);
  const { token } = await issue();
  const started = performance.now();
  for (let batch = 0; batch < 42; batch++) {
    const results = await Promise.all(
      Array.from({ length: 12 }, () => call('order', { token, body: ticket }))
    );
    results.forEach((r, i) => {
      assert.equal(r.status, 200, 'request ' + (batch * 12 + i + 1) + ' ' + r.data.error);
      assert.deepEqual(r.data.actions, [item]);
    });
  }
  assert.ok(performance.now() - started < 60000);
  assert.equal(out.length, 504);
  assert.ok(out.every((path) => path === '/v1/responses'));
  assert.equal((await call('logout', { token })).status, 200);
  fail(await call('order', { token, body: ticket }), [401]);
  assert.equal(out.length, 504);
});
test('no credentials gives safe errors, missing AI key does not block manual sign-in', async (t) => {
  const unconfigured = fixture(t, { bindings: { STAFF_PIN: '' } });
  fail(await unconfigured.login(), [503]);
  const disabled = fixture(t, { bindings: { OPENAI_API_KEY: '' } });
  const { token } = await disabled.issue();
  fail(await disabled.call('order', { token, body: ticket }), [503]);
  assert.equal((await disabled.call('session', { token })).status, 200);
  assert.deepEqual([...unconfigured.out, ...disabled.out], []);
});
test('mock provider redirect is neither followed nor exposed to the browser', async (t) => {
  const { call, issue, out } = fixture(t, {
    fault: () => Response.redirect('https://untrusted.invalid/', 307)
  });
  const { token } = await issue();
  const r = await call('order', { token, body: ticket });
  fail(r, [502, 503]);
  assert.ok(!JSON.stringify(r.data).includes('untrusted.invalid'));
  assert.ok(!r.headers.get('Location'));
  assert.deepEqual(out, ['/v1/responses']);
});
test('upstream rate limit remains distinct from site login throttling', async (t) => {
  const { call, issue, out } = fixture(t, {
    fault: () => Response.json({ error: { code: 'rate_limit_exceeded' } }, { status: 429 })
  });
  const { token } = await issue();
  const r = await call('order', { token, body: ticket });
  fail(r, [429]);
  assert.equal(r.data.error, 'ai_busy');
  assert.equal((await call('session', { token })).status, 200);
  assert.deepEqual(out, ['/v1/responses']);
});
