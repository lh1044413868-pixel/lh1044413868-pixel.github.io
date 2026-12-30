import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import queue from '../../voice-queue.js';
import focus from '../../voice-focus.js';
import local from '../../local-order.js';
import order from '../../order-engine.js';

const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const menu = JSON.parse(html.match(/<script id="menu"[^>]*>([\s\S]+?)<\/script>/)[1]);
function simulated(original = [], parser) {
  const uploads = [], calls = [], updates = [];
  const q = queue.create({
    menu, original,
    transcribe(blob, file, done) { uploads.push({blob, file, done}); },
    parse(text, ctx, localOnly, done) {
      calls.push({text, ctx});
      const result = focus.parse(menu, ctx.lines, ctx.focus, text) || local.parse(menu, ctx.lines, text);
      if (parser) parser(text, result, done);
      else done(null, result);
    },
    onChange(state) { updates.push(state); }
  });
  const capture = n => {
    for (let i = 0; i < n; i++) q.audio(new Blob(['part' + i], {type:'audio/wav'}), 'order.wav');
  };
  const spoken = (n, text) => uploads[n].done(null, {text});
  return {q, uploads, calls, updates, capture, spoken};
}

test('six dishes and three follow-ups use speech order, even when uploads finish out of order', () => {
  const {q, uploads, calls, capture, spoken} = simulated();
  capture(9);
  assert.equal(uploads.length, 9);
  const words = ['一份小云吞汤','牛炒饭','那个改大的','两份春卷','那个不要了','两瓶可乐','一份虾米粉','五只鸡翅','加番茄酱'];
  spoken(1, words[1]);
  assert.equal(calls.length, 0);
  for (const i of [0,4,6,3,2,8,7]) spoken(i, words[i]);
  assert.equal(q.state().busy, true);
  spoken(5, words[5]);
  assert.deepEqual(calls.map(call => call.text), words);
  const context = calls[2].ctx;
  assert.equal(context.lines[context.focus].pending, true);
  assert.equal(context.lines[context.focus].opt, '');
  assert.equal(q.state().busy, false);
  assert.deepEqual(q.state().unknown, []);
  const result = order.apply(menu, [], q.state().actions);
  assert.deepEqual(result.lines.map(l => l.n), [1,1,2,1,5]);
  assert.equal(result.lines[1].opt, '大 Qt');
  assert.equal(result.lines[4].note, '番茄酱 / Ketchup');
});

test('a gap holds back references, keeps later dishes, and retries only the original failed audio', () => {
  const {q, uploads, capture, spoken} = simulated();
  capture(4);
  spoken(0, '小云吞汤');
  uploads[1].done('network');
  spoken(2, '那个改大的');
  spoken(3, '两瓶可乐');
  assert.equal(q.state().busy, true);
  assert.deepEqual(q.state().actions.map(a => a.opt), [0,0]);
  assert.equal(q.adopt([], null, []), false);
  const id = q.state().errors[0].id;
  q.retry(id);
  q.retry(id);
  assert.equal(uploads.length, 5);
  assert.equal(uploads[4].blob, uploads[1].blob);
  spoken(4, '牛炒饭');
  assert.equal(q.state().busy, false);
  assert.deepEqual(q.state().actions.map(a => [a.id, a.opt]), [['soup:0',0],['fr:4',1],['drink:0',0]]);
});

test('a parse failure keeps its transcript, no upload repeats, and staff changes survive continuing', () => {
  let failed = false;
  const {q, uploads, capture, spoken} = simulated([], (input, result, done) => {
    if (!failed) { failed = true; done('ai_timeout'); }
    else done(null, result);
  });
  capture(1);
  spoken(0, '牛炒饭');
  const [failure] = q.state().errors;
  assert.equal(failure.text, '牛炒饭');
  q.retry(failure.id);
  assert.equal(uploads.length, 1);
  const state = q.state();
  const edit = structuredClone(state.actions);
  edit[0].opt = 0;
  edit[0].qty = 2;
  assert.equal(q.adopt(edit, state.focusKey, []), true);
  q.text('那个改大的', true);
  assert.equal(q.state().history.length, 2);
  assert.deepEqual(q.state().actions.map(a => [a.qty, a.opt]), [[2,1]]);
});

test('manual taps stay visible behind an open upload and retain their position in the next context', () => {
  const {q, capture, spoken, calls} = simulated();
  capture(1);
  q.manual({op:'add', target:-1, id:'wings:0', qty:4, opt:0, zh:'', en:''});
  assert.equal(q.state().actions[0].id, 'wings:0');
  q.text('加番茄酱', true);
  spoken(0, '牛炒饭');
  assert.equal(calls[1].ctx.focus, 1);
  assert.deepEqual(q.state().actions.map(a => [a.id, a.zh]), [['fr:4',''],['wings:0','番茄酱']]);
});

test('closing while a parser or upload is in flight silences late callbacks', () => {
  let late;
  const {q, capture, spoken, updates} = simulated([], (text, result, done) => { late = () => done(null, result); });
  capture(2);
  spoken(0, '两份春卷');
  const n = updates.length;
  q.close();
  late();
  spoken(1, '两瓶可乐');
  assert.equal(updates.length, n);
});
