import { DurableObject } from 'cloudflare:workers';
import html from '../index.html';
import limits from '../voice-limits.js';
import { understand, translateNote, originalDish, reviewOrder } from './ai.mjs';
import { phoneTranscript } from './speakers.mjs';
import { prepareWords, syncWords } from './words.mjs';

// Use the same menu as the till. A price is never supplied by the language model.
const menu = JSON.parse(html.match(/<script id="menu"[^>]*>([\s\S]*?)<\/script>/)[1]);
const dishes = new Map(menu.flatMap(category => category.items.map((dish, i) => [category.id + ':' + i, dish])));
const dishIds = new Set(dishes.keys());
const origins = new Set([
  'https://lh1044413868-pixel.github.io',
  'https://lh1044413868-pixel-github-io.lh1044413868.workers.dev'
]);
const minute = 60000;
const day = 1440 * minute;
const audioLimit = limits.audioBytes;
const hex = bytes => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
const encode = s => new TextEncoder().encode(s);
const digest = async s => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', encode(s))));
const sessionId = (token, pin) => digest('session:' + token + ':' + pin);
const failure = (status, error, retry = 0) => ({status, body: {error, retry}});

// Coordinate login protection and session revocation across devices.
// No orders, recordings, phone numbers, PINs or reusable tokens are stored here.
export class Staff extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS failures (ip TEXT NOT NULL, at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS vocabulary (
        fingerprint TEXT PRIMARY KEY, version INTEGER NOT NULL UNIQUE,
        alias TEXT, id TEXT, ready INTEGER
      );
    `);
  }

  async login(ip, password, remember) {
    const source = await digest('ip:' + ip);
    const now = Date.now();
    this.sql.exec('DELETE FROM failures WHERE at <= ?', now - 15 * minute);
    const counts = this.sql.exec(
      'SELECT count(*) AS total, sum(ip=?) AS local FROM failures', source
    ).one();
    if (counts.local >= 5 || counts.total >= 30) return failure(429, 'locked', 900);
    const pin = this.env.STAFF_PIN;
    if (password.length !== pin.length ||
        !crypto.subtle.timingSafeEqual(encode(password), encode(pin))) {
      this.sql.exec('INSERT INTO failures VALUES (?,?)', source, now);
      return failure(401, 'wrong_pin');
    }
    this.sql.exec('DELETE FROM failures WHERE ip=?', source);
    const token = hex(crypto.getRandomValues(new Uint8Array(32)));
    const id = await sessionId(token, pin);
    const expires = now + (remember ? 30 * day : day / 2);
    this.sql.exec('DELETE FROM sessions WHERE expires<=?', now);
    this.sql.exec('INSERT INTO sessions VALUES (?,?)', id, expires);
    return {status: 200, body: {token, expires}};
  }

  async session(token, operation, changes) {
    const id = await sessionId(token, this.env.STAFF_PIN);
    const now = Date.now();
    const [row] = this.sql.exec('SELECT expires FROM sessions WHERE id=? AND expires>?', id, now).toArray();
    if (!row) return failure(401, 'expired');
    if (operation === 'logout') {
      this.sql.exec('DELETE FROM sessions WHERE id=?', id);
      return {status: 200, body: {ok:true}};
    }
    if (operation === 'words') {
      // No await between checking the session, comparing versions and committing the snapshot.
      const body = this.ctx.storage.transactionSync(() => syncWords(this.sql, changes, dishIds));
      return body ? {status: 200, body} : failure(400, 'invalid');
    }
    return {status: 200, body: {expires:row.expires}};
  }
}

// Enforce byte limits for both fixed-length and streamed requests.
async function bounded(request, limit) {
  if (Number(request.headers.get('Content-Length')) > limit) throw new RangeError();
  let size = 0;
  const reader = request.body.getReader();
  const chunks = [];
  for (;;) {
    const {done, value} = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new RangeError();
    }
    chunks.push(value);
  }
  return new Response(new Blob(chunks), {headers:{'Content-Type':request.headers.get('Content-Type')}});
}

function ticket(lines) {
  if (!Array.isArray(lines) || lines.length > 60) throw new Error();
  return lines.map(({en, zh, opt, n, note, id, pending}) => {
    if (![en,zh,opt,note].every(x => typeof x === 'string' && x.length <= 400) ||
        (pending !== undefined && typeof pending !== 'boolean') ||
        !Number.isInteger(n) || n < 1 || n > 999) throw new Error();
    const line = {en,zh,opt,n,note};
    if (pending !== undefined) line.pending = pending;
    if (id !== undefined || pending) {
      const match = originalDish(dishes, {...line,id});
      if (!match) throw new Error();
      line.id = match[0];
    }
    return line;
  });
}

function reviewInput(parts) {
  if (!Array.isArray(parts) || !parts.length || parts.length > 61) throw new Error();
  let chars = 0;
  return parts.map(({text, role, uncertain, chatter, hints = [], turn}, i) => {
    if (typeof text !== 'string' || (chars += text.length) > limits.textChars ||
        !['','customer','staff','unknown','background'].includes(role) ||
        typeof uncertain !== 'boolean' || typeof chatter !== 'boolean' ||
        (turn !== undefined && (!Number.isSafeInteger(turn) || turn < 0 || turn > 10000)) ||
        !Array.isArray(hints) || hints.length > 8 || hints.some(v => !dishIds.has(v))) throw new Error();
    // Do not pass a bystander's speech to the menu model. Retain the index
    // locally so that a later instruction cannot target the wrong utterance.
    if (uncertain || chatter || role === 'background') return {i, text:''};
    if (!text.trim()) throw new Error();
    return {i, text:text.trim(), role, hints:[...new Set(hints)], turn};
  });
}

async function route(request, env, path) {
  if (!env.STAFF_PIN || !/^\d{4,12}$/.test(env.STAFF_PIN)) return failure(503, 'unavailable');
  const staff = env.STAFF.getByName('store');
  const type = (request.headers.get('Content-Type') || '').split(';')[0].toLowerCase();
  if (path === '/api/login') {
    if (type !== 'application/json') return failure(415, 'format');
    let data;
    try { data = await (await bounded(request, 512)).json(); }
    catch { return failure(400, 'invalid'); }
    if (typeof data?.password !== 'string' || !/^\d{4,12}$/.test(data.password)) {
      return failure(401, 'wrong_pin');
    }
    return staff.login(request.headers.get('CF-Connecting-IP') || 'unknown', data.password, data.remember === true);
  }

  const token = /^Bearer ([a-f0-9]{64})$/.exec(request.headers.get('Authorization') || '')?.[1];
  if (!token) return failure(401, 'expired');
  const session = await staff.session(token, path === '/api/logout' ? 'logout' : 'check');
  if (session.status !== 200) return session;
  if (path === '/api/words') {
    if (type !== 'application/json') return failure(415, 'format');
    let changes;
    try {
      const body = await (await bounded(request, 16384)).json();
      changes = await prepareWords(body, dishIds, digest);
    } catch (e) { return failure(e instanceof RangeError ? 413 : 400, 'invalid'); }
    // Upload and hashing can take time. Recheck inside the object before any read/write.
    return staff.session(token, 'words', changes);
  }
  if (path !== '/api/order') return session;
  if (!env.OPENAI_API_KEY) return failure(503, 'ai_unavailable');

  let lines, text, audio, note, focus, parts, transcribeOnly = false, phone = false;
  try {
    if (type === 'application/json') {
      const data = await (await bounded(request, 65536)).json();
      if (data.transcribeOnly !== undefined || data.speakerMode !== undefined) return failure(400, 'invalid');
      if (typeof data?.translate === 'string') {
        if (data.reviewParts !== undefined) return failure(400, 'invalid');
        note = data.translate.trim();
        if (!note || note.length > 160) return failure(400, 'invalid');
      } else {
        if (data.reviewParts !== undefined) {
          if (data.text !== undefined) return failure(400, 'invalid');
          parts = reviewInput(data.reviewParts);
        } else {
          text = data.text;
          if (typeof text !== 'string' || !text.trim() || text.length > limits.textChars) return failure(400, 'invalid');
        }
        lines = ticket(data.lines === undefined ? [] : data.lines);
        focus = data.focus;
        if (focus !== undefined && (!Number.isInteger(focus) || focus < -1 || focus >= lines.length)) {
          return failure(400, 'invalid');
        }
      }
    } else if (type === 'multipart/form-data') {
      const form = await (await bounded(request, audioLimit + 65536)).formData();
      audio = form.get('audio');
      if (!(audio instanceof File) || !audio.size || audio.size > audioLimit ||
          !/^audio\/(webm|mp4|wav|x-wav|m4a|x-m4a|ogg)(;|$)/i.test(audio.type)) return failure(415, 'ai_audio');
      const flags = form.getAll('transcribeOnly');
      if (flags.length > 1 || (flags.length && flags[0] !== '1')) return failure(400, 'invalid');
      transcribeOnly = flags.length === 1;
      const phoneFlags = form.getAll('speakerMode');
      if (phoneFlags.length && (!transcribeOnly || phoneFlags.length !== 1 || phoneFlags[0] !== '1')) {
        return failure(400, 'invalid');
      }
      phone = phoneFlags.length === 1;
      lines = ticket(JSON.parse(form.get('lines') || '[]'));
    } else return failure(415, 'format');
  } catch (e) { return failure(e instanceof RangeError ? 413 : 400, 'invalid'); }
  // Recheck after the upload. A logout while sending a recording revokes it too.
  const current = await staff.session(token, 'check');
  if (current.status !== 200) return current;
  try {
    if (parts) {
      const rows = await reviewOrder({key:env.OPENAI_API_KEY, menu, lines, focus, parts});
      const active = await staff.session(token, 'check');
      if (active.status !== 200) return active;
      return {status:200,body:{rows}};
    }
    if (phone) {
      const transcript = await phoneTranscript(env.OPENAI_API_KEY, audio);
      if (transcript) return {status:200, body:transcript};
    }
    const body = note ? await translateNote(env.OPENAI_API_KEY, note) :
      await understand({key:env.OPENAI_API_KEY, menu, lines, text, audio, focus, transcribeOnly});
    if (phone) body.turns = [{role:'unknown', text:body.text}];
    return {status:200, body};
  } catch (e) {
    if (/^ai_(quota|busy|timeout|audio|unavailable|invalid)$/.test(e.code)) {
      const failed = failure(e.status, e.code);
      if (audio && e.transcript) failed.body.transcript = e.transcript;
      return failed;
    }
    return failure(502, 'ai_unavailable');
  }
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin');
    const path = new URL(request.url).pathname;
    const headers = {'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff', Vary:'Origin'};
    if (!origins.has(origin)) return new Response(null, {status:403, headers});
    headers['Access-Control-Allow-Origin'] = origin;
    if (!['/api/login','/api/session','/api/logout','/api/order','/api/words'].includes(path)) {
      return new Response(null, {status:404, headers});
    }
    if (request.method === 'OPTIONS') {
      return new Response(null, {status:204, headers: {
        ...headers, 'Access-Control-Allow-Methods':'POST, OPTIONS',
        'Access-Control-Allow-Headers':'Content-Type, Authorization', 'Access-Control-Max-Age':'600'
      }});
    }
    if (request.method !== 'POST') return new Response(null, {status:405, headers});
    try {
      const {status, body} = await route(request, env, path);
      if (body.retry) headers['Retry-After'] = String(body.retry);
      return Response.json(body, {status, headers});
    } catch {
      return Response.json({error:'unavailable'}, {status:503, headers});
    }
  }
};
