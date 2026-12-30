import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import local from '../../local-order.js';
import order from '../../order-engine.js';

const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const menu = JSON.parse(html.match(/<script id="menu"[^>]*>([\s\S]+?)<\/script>/)[1]);
const drinks = menu.find(c => c.id === 'drink')?.items;

function ticket(text, expected) {
  const proposal = local.parse(menu, [], text);
  assert.deepEqual(proposal.unmatched, [], text);
  assert.deepEqual(proposal.actions.map(a => [a.id, a.qty]), expected, text);
  return order.apply(menu, [], proposal.actions);
}

function cents(item) {
  return Math.round(item.o[0].p * 100);
}

test('each drink can be ordered by either menu name at its own menu price', () => {
  const names = [
    ['可口可乐', 'Coke'], ['雪碧', 'Sprite'], ['激浪', 'Mountain Dew'],
    ['瓶装水', 'Water'], ['加拿大干姜汽水', 'Canada Dry'], ['瓶装百事', 'Pepsi (Bottle)'],
    ['冰红茶', 'Iced Tea'], ['粉色柠檬水', 'Pink Lemonade'], ['蓝色柠檬水', 'Blue Lemonade'],
    ['黄色柠檬水', 'Yellow Lemonade'], ['水果宾治', 'Fruit Punch']
  ];
  assert.ok(drinks, 'drink category missing from the live menu');
  names.forEach(([zh, en], i) => {
    const [{ l, p }] = drinks[i].o;
    for (const text of [zh, en]) {
      assert.deepEqual(ticket(text, [['drink:' + i, 1]]), {
        lines: [{ zh, en, opt: l, p, n: 1, note: '' }], subtotal: p
      }, text);
    }
  });
});

test('spoken quantities, bottle and cup units and English plurals preserve counts', () => {
  for (const [text, i, qty] of [
    ['两瓶可乐', 0, 2], ['two cokes', 0, 2], ['一罐雪碧', 1, 1],
    ['2 bottles of water', 3, 2], ['one ginger ale', 4, 1], ['两瓶百事', 5, 2],
    ['一杯冰茶', 6, 1], ['三杯水果宾治', 10, 3]
  ]) {
    const receipt = ticket(text, [['drink:' + i, qty]]);
    assert.equal(receipt.lines[0].n, qty, text);
    assert.equal(receipt.subtotal, cents(drinks[i]) * qty / 100, text);
  }
  ticket('two Canada Dry, a Pepsi and two Cokes', [['drink:4', 2], ['drink:5', 1], ['drink:0', 2]]);
  ticket('两瓶百事可乐一罐可乐', [['drink:5', 2], ['drink:0', 1]]);
  ticket('雪碧可乐冰茶', [['drink:1', 1], ['drink:0', 1], ['drink:6', 1]]);
});

test('lemonade colors stay separate and unknown or ambiguous drinks are left for review', () => {
  const expected = [['drink:7', 2], ['drink:8', 1], ['drink:9', 3]];
  const receipt = ticket('两杯粉色柠檬水，一杯蓝色柠檬水，三杯黄色柠檬水', expected);
  assert.deepEqual(ticket('two pink lemonade, one blue lemonade and three yellow lemonade', expected), receipt);
  for (const text of [
    '两杯柠檬水', 'a lemonade', 'pink or blue lemonade', 'green lemonade', '饮料', 'soda',
    '零度可乐', '0瓶可乐', '100 cups of water'
  ]) {
    const proposal = local.parse(menu, [], text);
    assert.deepEqual(proposal.actions, [], text);
    assert.ok(proposal.unmatched.length, text);
  }
  const partial = local.parse(menu, [], '两瓶可乐，一杯柠檬水');
  assert.deepEqual(partial.unmatched, ['一杯柠檬水']);
  assert.deepEqual(partial.actions.map(a => [a.id, a.qty]), [['drink:0', 2]]);
});

test('ketchup stays on the individual wings and drinks are billed separately', () => {
  const expected = [['wings:0', 5], ['drink:0', 2]];
  const wings = menu.find(c => c.id === 'wings').items[0];
  for (const text of ['五只鸡翅加番茄酱两瓶可乐', 'five chicken wings with ketchup and two cokes', '五只鸡翅，两瓶可乐，番茄酱']) {
    const receipt = ticket(text, expected);
    assert.deepEqual(receipt.lines.map(l => [l.zh, l.n, l.note]), [
      [wings.zh, 5, '番茄酱 / Ketchup'], [drinks[0].zh, 2, '']
    ], text);
    assert.equal(receipt.subtotal, (5 * cents(wings) + 2 * cents(drinks[0])) / 100, text);
  }
  const draft = ticket('两瓶可乐，五只鸡翅', [['drink:0', 2], ['wings:0', 5]]);
  const update = local.parse(menu, draft.lines, '番茄酱');
  assert.deepEqual(update.unmatched, []);
  const updated = order.apply(menu, draft.lines, update.actions);
  assert.deepEqual(updated.lines.map(l => l.note), ['', '番茄酱 / Ketchup']);
  assert.equal(updated.subtotal, draft.subtotal);
});

test('seasoning without one clear food target stays unresolved, including on existing drinks', () => {
  for (const text of ['两瓶可乐，番茄酱', '五只鸡翅，一份大薯条，两瓶可乐，番茄酱']) {
    const { actions, unmatched } = local.parse(menu, [], text);
    assert.match(unmatched.join(' '), /番茄酱/, text);
    assert.ok(actions.every(a => !a.zh && !a.en), text);
  }
  const { lines } = ticket('一杯冰茶', [['drink:6', 1]]);
  const proposal = local.parse(menu, lines, 'ketchup');
  assert.deepEqual(proposal.actions, []);
  assert.deepEqual(proposal.unmatched, ['ketchup']);
});

test('repeated names merge at the menu price and partial removal leaves the original draft intact', () => {
  const draft = ticket('两瓶可乐，one Coke', [['drink:0', 2], ['drink:0', 1]]);
  assert.deepEqual(draft.lines.map(l => l.n), [3]);
  const original = structuredClone(draft);
  const change = local.parse(menu, draft.lines, '取消一瓶可乐');
  assert.deepEqual(change.unmatched, []);
  assert.deepEqual(order.apply(menu, draft.lines, change.actions), ticket('two cokes', [['drink:0', 2]]));
  assert.deepEqual(draft, original);
});

test('a drink does not turn regular lo mein into a meal box or supply a missing size', () => {
  ticket('鸡捞面特惠餐盒，一罐雪碧', [['meal:2', 1], ['drink:1', 1]]);
  const { actions, unmatched } = local.parse(menu, [], '鸡捞面，一罐雪碧');
  assert.deepEqual(unmatched, []);
  assert.deepEqual(actions.map(a => [a.id, a.opt]), [['lm:3', -1], ['drink:1', 0]]);
  assert.throws(() => order.apply(menu, [], actions), /规格/);
});

test('meal boxes, drinks and individual wings keep separate notes and prices', () => {
  const result = ticket('芥兰鸡特惠餐盒，两瓶可乐去冰，三只鸡翅加番茄酱',
    [['meal:0', 1], ['drink:0', 2], ['wings:0', 3]]);
  assert.deepEqual(result.lines.map(l => l.note), ['', '去冰 / No Ice', '番茄酱 / Ketchup']);
  assert.equal(result.subtotal, 20);
});

test('a piece count selects one matching appetizer pack and cannot multiply the price', () => {
  const result = ticket('十个水饺，八个煎饺，21只蒸虾', [['app:20', 1], ['app:18', 1], ['app:19', 1]]);
  assert.equal(result.subtotal, 27.50);
  const unknown = local.parse(menu, [], '九个水饺');
  assert.deepEqual(unknown.actions, []);
  assert.deepEqual(unknown.unmatched, ['九个水饺']);
});

test('Bonbon and Bourbon Chicken stay separate and both need an explicit size', () => {
  for (const [name, id] of [['Bonbon Chicken', 'ck:12'], ['Bourbon Chicken', 'ck:11']]) {
    const {actions} = local.parse(menu, [], name);
    assert.deepEqual(actions.map(a => [a.id, a.opt]), [[id, -1]]);
    assert.throws(() => order.apply(menu, [], actions), /规格/);
  }
});
