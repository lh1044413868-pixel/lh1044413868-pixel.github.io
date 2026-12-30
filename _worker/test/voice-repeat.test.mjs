import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import local from '../../local-order.js';
import plan from '../../voice-plan.js';
import repeat from '../../voice-repeat.js';

const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const menu = JSON.parse(html.match(/<script id="menu"[^>]*>([\s\S]+?)<\/script>/)[1]);
const add = (id, qty = 1, opt = -1) => ({ op:'add', id, target:-1, opt, qty, zh:'', en:'' });
const lines = (...actions) => plan.context(menu, [], actions, null).lines;
const wings = add('wings:0', 5, 0);
const same = { target:0, reason:'repeat' };
const changed = { target:0, reason:'quantity' };

test('direct, bilingual and question read-backs work even with unreliable speaker labels', () => {
  const prior = lines(wings);
  for (const text of ['五只鸡翅', '五只鸡翅？', 'five chicken wings', 'Five chicken wings?']) {
    const { actions } = local.parse(menu, prior, text);
    assert.equal(actions.length, 1);
    for (const [a, b] of [['B', 'A'], ['A', 'A'], [undefined, undefined]]) {
      assert.deepEqual(repeat.check(menu, prior, actions[0], text, a, b), same, text);
    }
  }
  for (const text of ['五只鸡翅，对吗？', 'five chicken wings, right?', 'You said five chicken wings?',
    '再加五只鸡翅，对吗？', 'Another five chicken wings, right?']) {
    assert.deepEqual(repeat.check(menu, prior, wings, text), same, text);
  }
});

test('two mentions split out of one segment are reviewed without modifying either action', () => {
  const text = '五只鸡翅，five chicken wings?';
  const { actions } = local.parse(menu, [], text);
  assert.equal(actions.length, 2);
  const prior = lines(actions[0]);
  const before = structuredClone({ prior, actions });
  assert.deepEqual(repeat.check(menu, prior, actions[1], text), same);
  assert.deepEqual({ prior, actions }, before);
});

test('uncertain quantities and corrections ask for review rather than assuming addition', () => {
  const prior = lines(wings);
  for (const text of ['三只鸡翅', '三只鸡翅？', '不是五只，是三只鸡翅', 'three chicken wings instead']) {
    assert.deepEqual(repeat.check(menu, prior, add('wings:0', 3), text), changed, text);
  }
  for (const text of ['加到七只鸡翅', '鸡翅再加到七只', '七只鸡翅，一共七只']) {
    assert.deepEqual(repeat.check(menu, prior, add('wings:0', 7), text), changed, text);
  }
});

test('explicit additions are allowed, including an extra order of the same quantity', () => {
  const prior = lines(wings);
  for (const text of ['再来五只鸡翅', '另外五只鸡翅', '再要五只鸡翅', '再加五只鸡翅',
    'another five chicken wings', 'Five MORE chicken wings', 'please add 5 chicken wings']) {
    assert.equal(repeat.check(menu, prior, wings, text, 'B', 'A'), null, text);
  }
  for (const text of ['再加两只鸡翅', '加两只', '另外两只', 'two more', '2 more chicken wings', 'Can I get two more?']) {
    assert.equal(repeat.check(menu, prior, add('wings:0', 2), text), null, text);
  }
  const roll = add('app:0');
  for (const text of ['再来一份', '另外一份春卷', 'another one', 'one more spring roll']) {
    assert.equal(repeat.check(menu, lines(roll), roll, text), null, text);
  }
});

test('a condiment or an addition on another named dish does not suppress the warning', () => {
  for (const text of ['五只鸡翅加番茄酱', '五只鸡翅再加番茄酱', 'five chicken wings, add ketchup',
    '五只鸡翅，再加两瓶可乐', 'five chicken wings and two more Cokes']) {
    assert.deepEqual(repeat.check(menu, lines(wings), wings, text), same, text);
  }
  assert.equal(repeat.check(menu, lines(wings), wings, '两瓶可乐，再加五只鸡翅'), null);
});

test('menu IDs and options distinguish fries, sides, similar names and individual wings', () => {
  for (const [previous, next] of [
    [add('app:7'), add('app:8')], [add('app:8', 1, 0), add('app:8', 1, 1)],
    [add('platter:0', 1, 1), add('platter:0', 1, 2)], [add('platter:0'), wings],
    [add('drink:0'), add('drink:5')], [add('drink:7'), add('drink:8')]
  ]) {
    assert.equal(repeat.check(menu, lines(previous), next, '同样的吗？'), null);
  }
});

test('pending sizes can be checked but are never filled in by a suggestion', () => {
  const pending = add('app:8'), large = add('app:8', 1, 1);
  for (const [a, b] of [[pending, pending], [pending, large], [large, pending]]) {
    const prior = lines(a);
    const before = structuredClone(prior);
    assert.deepEqual(repeat.check(menu, prior, b, '七 five？'), same);
    assert.deepEqual(prior, before);
  }
  assert.deepEqual(repeat.check(menu, lines(wings), add('wings:0', 5), '五只鸡翅'), same);
});

test('different customizations remain separate and a matching bilingual note can be repeated', () => {
  const rice = add('fr:4', 1, 1);
  const first = { ...rice, zh:'不要葱', en:'No scallions' };
  const second = { ...rice, zh:'少油', en:'Less oil' };
  assert.equal(repeat.check(menu, lines(first), second, '一个不要葱，一个少油'), null);
  assert.deepEqual(repeat.check(menu, lines(first), { ...rice, en:'no scallions' }, 'No scallions?'), same);
  assert.deepEqual(repeat.check(menu, lines(first), rice, '一份大牛炒饭？'), same);
});

test('a split into plain and seasoned portions is not a conflicting quantity', () => {
  for (const text of ['两份大牛炒饭，其中一份不要葱', 'two large beef fried rice, one no scallions',
    '五只鸡翅，两只加番茄酱', '一份大牛炒饭，一份大牛炒饭不要葱']) {
    const { actions } = local.parse(menu, [], text);
    assert.equal(actions.length, 2, text);
    assert.equal(repeat.check(menu, lines(actions[0]), actions[1], text), null, text);
  }
});

test('targets refer to the supplied context and cancelled or non-add actions cannot recur', () => {
  const prior = lines(wings, add('soup:0', 1, 0), wings, add('wings:0', 2));
  assert.deepEqual(repeat.check(menu, prior, wings, '五只鸡翅'), { target:2, reason:'repeat' });
  assert.deepEqual(repeat.check(menu, prior, add('wings:0', 3), '三只鸡翅'), { target:3, reason:'quantity' });
  const cancelled = plan.append(menu, [], [wings], null, [{ op:'remove', target:0, qty:0 }], 2);
  assert.equal(repeat.check(menu, lines(...cancelled.actions), wings, '五只鸡翅'), null);
  for (const action of [null, { ...wings, op:'update' }, { ...wings, op:'remove' },
    { ...wings, id:'wings:91' }, { ...wings, opt:5 }, { ...wings, qty:0 }]) {
    assert.equal(repeat.check(menu, prior, action, '五只鸡翅'), null);
  }
});

test('browser export matches the CommonJS interface without external dependencies', () => {
  const window = {};
  runInNewContext(readFileSync(new URL('../../voice-repeat.js', import.meta.url), 'utf8'), { window });
  const result = window.WcwRepeat.check(menu, lines(wings), wings, '五只鸡翅？');
  assert.deepEqual({ ...result }, same);
});
