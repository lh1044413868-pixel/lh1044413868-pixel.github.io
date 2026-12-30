import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import focus from '../../voice-focus.js';
import dialogue from '../../voice-dialogue.js';
import local from '../../local-order.js';
import order from '../../order-engine.js';
import plan from '../../voice-plan.js';
import queue from '../../voice-queue.js';
import repeat from '../../voice-repeat.js';
import spoken from '../../spoken.js';

const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const menu = JSON.parse(html.match(/<script id="menu"[^>]*>([\s\S]+?)<\/script>/)[1]);
const platters = menu.find(c => c.id === 'platter').items;
const add = (id, opt = -1, qty = 1) => ({ op:'add', target:-1, id, opt, qty, zh:'', en:'' });
const context = (...actions) => plan.context(menu, [], actions, null).lines;

function session(...phrases) {
  const q = queue.create({
    menu, original:[], split:dialogue.split, repeat:repeat.check, onChange() {},
    parse(text, ctx, localOnly, done) {
      const clean = spoken.normalize(text);
      done(null, dialogue.parse(menu, ctx, text) ||
        focus.parse(menu, ctx.lines, ctx.focus, clean, ctx.blocked) || local.parse(menu, ctx.lines, clean));
    }
  });
  for (const phrase of phrases) q.text(phrase, true);
  assert.equal(q.state().busy, false);
  return q;
}

test('every Chinese and English platter side uses its own menu position, never the plain price', () => {
  for (const [i, item] of platters.entries()) {
    const id = 'platter:' + i;
    const initial = { ...add(id, -1, 2), zh:'少盐', en:'Less Salt' };
    const first = plan.append(menu, [], [], null, [initial], 1);
    const ctx = plan.context(menu, [], first.actions, first.focusKey);
    const saved = structuredClone(ctx);
    for (const [opt, option] of item.o.entries()) {
      if (!option.l.includes('配')) continue;
      const [cn, ...en] = option.l.slice(option.l.indexOf('配')).split(' ');
      const english = en.join(' ').replace('F.R.', 'Fried Rice').replace('L.M.', 'Lo Mein');
      for (const phrase of [cn, 'with ' + english]) {
        const result = focus.parse(menu, ctx.lines, ctx.focus, phrase);
        assert.deepEqual(result, { text:phrase, unmatched:[], actions:[
          { op:'update', target:0, id, opt, qty:0, zh:'少盐', en:'Less Salt' }
        ] }, id + ' ' + phrase);
        const next = plan.append(menu, [], first.actions, first.focusKey, result.actions, 2);
        assert.deepEqual(order.apply(menu, [], next.actions), order.apply(menu, [], [{ ...initial, opt }]));
      }
    }
    assert.deepEqual(ctx, saved);
  }
});

test('a side answer and subsequent changes revise just one line with its full quantity and notes', () => {
  const q = session('一份小云吞汤', '两份炸鸡肾少盐');
  assert.throws(() => order.apply(menu, [], q.state().actions), /规格/);
  for (const [phrase, label] of [
    ['配炒饭', '配炒饭 Fried Rice'], ['配薯条', '配薯条 Fries'],
    ['with shrimp fried rice', '配虾炒饭 Shrimp F.R.'], ['改成配牛捞面', '配牛捞面 Beef L.M.'],
    ['改成拼盘配虾炒饭', '配虾炒饭 Shrimp F.R.'], ['那个换成配鸡炒饭', '配鸡炒饭 Chicken F.R.'],
    ['with french fries', '配薯条 Fries'], ['配分 five', '配薯条 Fries'],
    ['make it a platter with roast pork lo mein', '配叉烧捞面 Pork L.M.']
  ]) {
    q.text(phrase, true);
    const state = q.state();
    assert.deepEqual(state.unknown, [], phrase);
    assert.deepEqual(state.repeats, [], phrase);
    const receipt = order.apply(menu, [], state.actions);
    assert.deepEqual(receipt.lines.map(l => [l.zh, l.opt, l.n, l.note]), [
      ['云吞汤', '小 Pt', 1, ''], ['炸鸡肾', label, 2, '少盐 / Less Salt']
    ], phrase);
  }
});

test('changing an already selected plain platter uses its own side and leaves duplicate names intact', () => {
  const first = { ...add('platter:3', 0, 2), en:'Sauce on the side' };
  const second = { ...add('platter:3', 2), zh:'不要盐' };
  const original = order.apply(menu, [], [first, second]).lines;
  const saved = structuredClone(original);
  const rows = plan.context(menu, original, [], null).lines;
  const change = focus.parse(menu, rows, 0, '改成拼盘配虾炒饭');
  const result = plan.append(menu, original, [], null, change.actions, 1);
  assert.deepEqual(order.apply(menu, original, result.actions),
    order.apply(menu, [], [{ ...first, opt:4 }, second]));
  assert.deepEqual(original, saved);
});

test('an ambiguous bare side stays unresolved while clearly separate orders remain additions', () => {
  for (const text of ['炒饭', '薯条', 'fries', 'French fries', 'fried rice', 'lo mein']) {
    const q = session('一份炸鱼', text);
    assert.deepEqual(q.state().actions.map(a => [a.id, a.opt]), [['platter:3', -1]], text);
    assert.deepEqual(q.state().unknown.map(u => u.text), [text], text);
  }
  const rows = context(add('platter:0'));
  for (const text of ['另加一份小薯条', '再来一份大虾炒饭', 'another order of fries', 'add a small fried rice']) {
    assert.equal(focus.parse(menu, rows, 0, text), null, text);
  }
  const q = session('一份炸鱼', '再加一份小薯条');
  assert.deepEqual(q.state().actions.map(a => [a.id, a.opt]), [['platter:3', -1], ['app:7', 0]]);
});

test('unsupported or conflicting side requests never fall back to a plain order or a separate item', () => {
  const rows = context(add('platter:15'));
  for (const text of ['配牛捞面', 'with shrimp lo mein', '配白饭', 'with steamed rice',
    '配炒饭或者薯条', '配芝士薯条', 'with cheese fries', '配七 five']) {
    assert.deepEqual(focus.parse(menu, rows, 0, text), { text, actions:[], unmatched:[text] }, text);
  }
  const q = session('一份炸鱼配薯条', '配白饭');
  assert.deepEqual(q.state().actions.map(a => [a.id, a.opt]), [['platter:3', 2]]);
  assert.equal(q.state().unknown.length, 1);
});

test('a missing or blocked focus cannot redirect the side and seasoning still uses its own path', () => {
  const rows = context(add('platter:2'));
  for (const [target, blocked] of [[0, true], [-1, false], ['0', false], [2, false]]) {
    const text = 'with shrimp fried rice';
    assert.deepEqual(focus.parse(menu, rows, target, text, blocked), { text, actions:[], unmatched:[text] });
  }
  assert.equal(focus.parse(menu, rows, -1, 'with ketchup').actions[0].en, 'Ketchup');
  const q = session('两份炸鸡肾', 'with ketchup', '配薯条');
  assert.deepEqual(order.apply(menu, [], q.state().actions), order.apply(menu, [], [
    { ...add('platter:2', 3, 2), zh:'番茄酱', en:'Ketchup' }
  ]));
});
