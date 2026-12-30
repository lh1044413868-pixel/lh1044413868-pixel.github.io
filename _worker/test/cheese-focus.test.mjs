import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import dialogue from '../../voice-dialogue.js';
import focus from '../../voice-focus.js';
import local from '../../local-order.js';
import order from '../../order-engine.js';
import plan from '../../voice-plan.js';
import queue from '../../voice-queue.js';
import repeat from '../../voice-repeat.js';
import spoken from '../../spoken.js';

const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const menu = JSON.parse(html.match(/<script id="menu"[^>]*>([\s\S]+?)<\/script>/)[1]);
const add = (id, opt = -1, qty = 1) => ({ op:'add', target:-1, id, opt, qty, zh:'', en:'' });
const lines = (...actions) => plan.context(menu, [], actions, null).lines;

function conversation(transcribe) {
  return queue.create({
    menu, original:[], split:dialogue.split, repeat:repeat.check, transcribe, onChange() {},
    parse(text, ctx, localOnly, done) {
      const clean = spoken.normalize(text);
      done(null, dialogue.parse(menu, ctx, text) ||
        focus.parse(menu, ctx.lines, ctx.focus, clean, ctx.blocked) ||
        local.parse(menu, ctx.lines, clean));
    }
  });
}

function session(...segments) {
  const q = conversation();
  for (const text of segments) q.text(text, true);
  assert.equal(q.state().busy, false);
  return q;
}

test('a cheese follow-up prices the full focused order as cheese fries and preserves its kitchen notes', () => {
  for (const phrase of ['with cheese', 'ADD CHEESE.', '加芝士', '加 cheese', '请给那个加芝士', 'add cheese to that one']) {
    const q = session('一份小云吞汤', 'two large fries with ketchup', phrase);
    const { actions, unknown } = q.state();
    assert.deepEqual(unknown, [], phrase);
    assert.deepEqual(actions.map(a => [a.id, a.opt, a.qty]), [['soup:0', 0, 1], ['app:8', 1, 2]], phrase);
    assert.deepEqual(order.apply(menu, [], actions), order.apply(menu, [], [
      add('soup:0', 0), { ...add('app:8', 1, 2), zh:'番茄酱', en:'Ketchup' }
    ]), phrase);
  }
});

test('no size is invented during conversion and the next size answer still applies to the same servings', () => {
  const q = session('三份薯条少盐', 'with cheese');
  const before = q.state();
  assert.deepEqual(before.actions.map(a => [a.id, a.opt, a.qty]), [['app:8', -1, 3]]);
  assert.throws(() => order.apply(menu, [], before.actions), /规格/);
  q.text('small', true);
  assert.deepEqual(order.apply(menu, [], q.state().actions), order.apply(menu, [], [
    { ...add('app:8', 0, 3), zh:'少盐', en:'Less Salt' }
  ]));
});

test('only the focused plain fries are converted, with a menu label match and unmodified source data', () => {
  const rows = lines(add('app:7', 1), add('app:7', 0, 2));
  rows[1].note = 'No salt, sauce separately';
  const saved = structuredClone(rows);
  const reversed = structuredClone(menu);
  reversed.find(c => c.id === 'app').items[8].o.reverse();
  const result = focus.parse(reversed, rows, 1, '加芝士');
  assert.deepEqual(result.actions, [
    { op:'update', target:1, id:'app:8', opt:1, qty:0, zh:'', en:rows[1].note }
  ]);
  assert.deepEqual(rows, saved);
  rows[1].note = '番茄酱另放';
  assert.equal(focus.parse(menu, rows, 1, '加芝士').actions[0].zh, rows[1].note);
});

test('a pending kids side updates just that meal, without charging for a separate appetizer', () => {
  for (const [i, dish] of ['鸡翅', '鸡块', '炸带子', '鸡柳', '炸虾'].entries()) {
    for (const phrase of ['配芝士薯条', 'with cheese fries']) {
      const q = session('两份儿童餐' + dish, '加番茄酱', phrase);
      assert.deepEqual(q.state().unknown, [], phrase);
      assert.deepEqual(order.apply(menu, [], q.state().actions), order.apply(menu, [], [
        { ...add('kids:' + i, 2, 2), zh:'番茄酱', en:'Ketchup' }
      ]), dish + phrase);
    }
  }
});

test('a complete dish name remains a separate order and cheese alone never changes the bill', () => {
  const prior = lines(add('app:7', 0));
  for (const text of ['cheese fries', 'add cheese fries', '芝士薯条', 'one cheese steak', 'one large cheese fries']) {
    assert.equal(focus.parse(menu, prior, 0, text), null, text);
  }
  const q = session('小薯条', 'cheese fries');
  assert.deepEqual(q.state().actions.map(a => [a.id, a.opt]), [['app:7', 0], ['app:8', -1]]);
  for (const text of ['cheese', '芝士']) {
    assert.deepEqual(focus.parse(menu, prior, 0, text), { text, actions:[], unmatched:[text] });
  }
});

test('missing focus, a gap, another dish or an already selected side cannot redirect a cheese follow-up', () => {
  const single = lines(add('app:7', 1));
  for (const target of [-1, 1, '0', 0.5, null, undefined]) {
    assert.deepEqual(focus.parse(menu, single, target, 'with cheese').actions, []);
  }
  for (const [id, opt] of [['app:7', 1], ['kids:0', -1]]) {
    const text = id === 'app:7' ? 'with cheese' : '配芝士薯条';
    assert.deepEqual(focus.parse(menu, lines(add(id, opt)), 0, text, true), { text, actions:[], unmatched:[text] });
  }
  for (const phrase of ['with cheese', 'add cheese', '加芝士', '配芝士薯条', 'with cheese fries']) {
    for (const previous of ['五只鸡翅', '一杯可乐', '一份鸡翅配薯条', '一份儿童餐鸡翅配炒饭', '一份大芝士薯条']) {
      const q = session('小薯条', previous);
      const saved = structuredClone(q.state().actions);
      q.text(phrase, true);
      assert.deepEqual(q.state().actions, saved, previous + phrase);
      assert.deepEqual(q.state().unknown.map(u => u.text), [phrase], previous + phrase);
    }
  }
});

test('a failed intervening clip defers the upgrade until replay can identify the correct fries', () => {
  const uploads = [];
  const q = conversation((blob, name, done) => uploads.push(done));
  q.text('小薯条', true);
  q.audio(new Blob(['fixture']), 'order.wav');
  q.text('with cheese', true);
  uploads[0]('network');
  assert.deepEqual(q.state().actions.map(a => [a.id, a.opt]), [['app:7', 0]]);
  q.retry(q.state().errors[0].id);
  uploads[1](null, { text:'two large fries with ketchup' });
  assert.equal(q.state().busy, false);
  assert.deepEqual(q.state().unknown, []);
  assert.deepEqual(order.apply(menu, [], q.state().actions), order.apply(menu, [], [
    add('app:7', 0), { ...add('app:8', 1, 2), zh:'番茄酱', en:'Ketchup' }
  ]));
});
