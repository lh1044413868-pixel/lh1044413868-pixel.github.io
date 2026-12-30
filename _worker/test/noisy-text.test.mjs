import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import local from '../../local-order.js';
import order from '../../order-engine.js';
import spoken from '../../spoken.js';

const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const menu = JSON.parse(html.match(/<script id="menu"[^>]*>([\s\S]+?)<\/script>/)[1]);

function actions(text, lines = []) {
  const result = local.parse(menu, lines, text);
  assert.equal(result.text, text);
  assert.deepEqual(result.unmatched, [], text);
  return result.actions;
}

function check(text, expected) {
  assert.deepEqual(actions(text).map(a => [a.id, a.qty, a.opt]), expected, text);
}

function pending(text, lines = []) {
  const result = local.parse(menu, lines, text);
  assert.deepEqual(result.actions, [], text);
  assert.ok(result.unmatched.length, text);
  assert.equal(result.text, text);
}

test('only identical repeated counts collapse, including mixed English and numerals', () => {
  for (const phrase of [
    'two two cokes', 'two 2 cokes', '2 two Cokes', 'TWO, two, 2 cokes',
    '两，两瓶可乐', '两瓶，两瓶可乐', '2 2 可乐', '两瓶，2瓶可乐'
  ]) check(phrase, [['drink:0', 2, 0]]);
  check('two bottles, two bottles of water', [['drink:3', 2, 0]]);
  check('five five chicken wings，two two cokes', [['wings:0', 5, 0], ['drink:0', 2, 0]]);
  check('22 cokes', [['drink:0', 22, 0]]);
  check('twenty-two cokes', [['drink:0', 22, 0]]);
  check('two Four Seasons', [['chef:1', 2, -1]]);
  check('two cokes, add two cokes', [['drink:0', 2, 0], ['drink:0', 2, 0]]);
  check('两瓶可乐，再来两瓶可乐', [['drink:0', 2, 0], ['drink:0', 2, 0]]);
});

test('the number on a value meal is distinct from the piece count that follows it', () => {
  menu.find(c => c.id === 'kids').items.forEach(({ en }, index) => {
    if (!/^Value #/.test(en)) return;
    check(en, [['kids:' + index, 1, 0]]);
    check('two orders of ' + en, [['kids:' + index, 2, 0]]);
  });
});

test('conflicting counts stay visible and cannot silently change a quantity or a cancellation', () => {
  for (const phrase of ['two three cokes', 'two, 3 cokes', '2 three cokes', 'two-three cokes',
    'a two cokes', 'two 3 chicken wings', '0 2 cokes', '2.3 cokes', '两，三瓶可乐', '三份，四份薯条']) pending(phrase);
  const partial = local.parse(menu, [], '五只鸡翅，two three cokes，一杯冰茶');
  assert.deepEqual(partial.actions.map(a => [a.id, a.qty]), [['wings:0', 5], ['drink:6', 1]]);
  assert.deepEqual(partial.unmatched, ['two three cokes']);
  const { lines } = order.apply(menu, [], actions('30 cokes'));
  pending('cancel two three cokes', lines);
  const result = order.apply(menu, lines, actions('cancel two 2 cokes', lines));
  assert.equal(result.lines[0].n, 28);
  assert.equal(lines[0].n, 30);
});

test('menu piece counts select one pack at its listed price, including spoken Mandarin units', () => {
  for (const [phrase, id] of [
    ['八个蟹角', 'app:5'], ['十个洋葱圈', 'app:6'], ['ten onion rings', 'app:6'],
    ['五个芝士条', 'app:12'], ['ten sugar biscuits', 'app:13'], ['八只蒸大虾', 'app:15'],
    ['eight fried jumbo shrimp', 'app:16'], ['八颗蒸饺', 'app:17'], ['十颗水饺', 'app:20'],
    ['十颗煎饺', 'app:21'], ['21只蒸虾', 'app:19'], ['twenty one steamed shrimp', 'app:19'],
    ['twenty-three steamed shrimp', 'app:14'], ['23 steamed shrimp', 'app:14']
  ]) {
    const parsed = actions(phrase);
    assert.deepEqual(parsed.map(a => [a.id, a.qty]), [[id, 1]], phrase);
    const [cat, index] = id.split(':');
    const item = menu.find(c => c.id === cat).items[index];
    assert.equal(order.apply(menu, [], parsed).subtotal, item.o[0].p, phrase);
  }
  for (const phrase of ['十克蒸饺', '九颗水饺', '九个洋葱圈', 'six fried jumbo shrimp', '七个蟹角']) pending(phrase);
});

test('orders can multiply packs and cancelling by piece count removes exactly one pack', () => {
  for (const phrase of ['两份十个洋葱圈', '两份 十个洋葱圈', 'two orders of ten onion rings', 'two orders of onion rings']) {
    check(phrase, [['app:6', 2, 0]]);
  }
  check('两份十颗水饺', [['app:20', 2, 0]]);
  check('十份洋葱圈', [['app:6', 10, 0]]);
  check('十个洋葱圈两份小牛炒饭', [['app:6', 1, 0], ['fr:4', 2, 0]]);
  const { lines } = order.apply(menu, [], actions('三份洋葱圈'));
  pending('取消九个洋葱圈', lines);
  for (const phrase of ['取消十个洋葱圈', 'cancel ten onion rings']) {
    assert.equal(order.apply(menu, lines, actions(phrase, lines)).lines[0].n, 2);
  }
});

test('a platter side keeps its own price and cannot turn a piece count into multiple meals', () => {
  for (const phrase of ['four chicken wings with fries', '四只鸡翅配薯条', 'one order of chicken wings with fries']) {
    check(phrase, [['platter:0', 1, 2]]);
  }
  check('four orders of chicken wings with fries', [['platter:0', 4, 2]]);
  check('four chicken wings', [['wings:0', 4, 0]]);
  check('五只鸡翅', [['wings:0', 5, 0]]);
  pending('five chicken wings with fries');
  pending('五只鸡翅配薯条');
});

test('cheese belongs to fries and does not supply a missing size or replace steak', () => {
  for (const phrase of ['三个薯条加cheese', '三，三个薯条，加芝士', 'three 3 fries with cheese', 'three, three five with cheese']) {
    check(phrase, [['app:8', 3, -1]]);
    assert.deepEqual(actions(phrase), actions(spoken.normalize(phrase)));
    assert.throws(() => order.apply(menu, [], actions(phrase)), /规格/);
  }
  check('three large fries with cheese, five chicken wings, two cokes', [
    ['app:8', 3, 1], ['wings:0', 5, 0], ['drink:0', 2, 0]
  ]);
  check('two small fries', [['app:7', 2, 0]]);
  check('one cheese steak', [['steak:2', 1, 0]]);
  pending('fries with cheese steak');
  pending('一份鸡翅配薯条加cheese');
});
