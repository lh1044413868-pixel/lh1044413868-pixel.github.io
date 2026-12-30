import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import local from '../../local-order.js';
import order from '../../order-engine.js';

const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const menu = JSON.parse(html.match(/<script id="menu"[^>]*>([\s\S]+?)<\/script>/)[1]);
const drinks = menu.find(cat => cat.id === 'drink').items;

function generic(text, qty, zh = '', en = '') {
  assert.deepEqual(local.soda(text), {qty, zh, en}, text);
  const plain = local.parse(menu, [], text);
  assert.deepEqual(plain.actions, [], text);
  assert.ok(plain.unmatched.length, text);
}

test('an unbranded soda gives a quantity for review, never a menu item or a default price', () => {
  for (const text of [
    '汽水', '汽水儿', '汽水兒', '碳酸饮料', '碳酸飲料', 'soda', 'SODAS', 'soft drink',
    'Soft Drinks', 'soda pop', 'soda pops', 'soft-drink'
  ]) {
    assert.equal(local.drinkId(text), '');
    generic(text, 1);
  }
  for (const [text, qty] of [
    ['来瓶汽水', 1], ['再加一听汽水儿', 1], ['帮我来两罐汽水', 2], ['我要三个汽水', 3], ['要两瓶汽水', 2],
    ['再给我五杯碳酸饮料，谢谢！', 5], ['加2瓶 soda', 2], ['two cans of 汽水', 2],
    ['a can of soda', 1], ['another soft drink', 1], ['Please add two bottles of soda.', 2],
    ['two more sodas', 2], ["I'd like a soda, please", 1], ['3 cups of soda pop', 3]
  ]) generic(text, qty);
});

test('ice instructions keep the same bilingual notes as named drinks', () => {
  for (const text of [
    '两杯汽水，不要冰', '两罐汽水去冰', '再来两瓶汽水不加冰块', 'two soft drinks with no ice',
    'two sodas, without ice, please', '两杯 soda pop，去冰'
  ]) generic(text, 2, '去冰', 'No Ice');
  for (const text of ['一杯少冰的汽水', '汽水少放冰块', 'one soda, light ice', 'a soft drink with less ice']) {
    generic(text, 1, '少冰', 'Less Ice');
  }
});

test('an explicit measure may follow the soda, without guessing which of two counts to use', () => {
  for (const text of ['汽水两瓶', '汽水 两罐', '汽水，两听', '再来汽水2杯', 'soda two cans']) generic(text, 2);
  generic('汽水一瓶去冰', 1, '去冰', 'No Ice');
  generic('碳酸饮料三杯，少冰', 3, '少冰', 'Less Ice');
  for (const text of ['汽水两', '汽水瓶', '汽水0瓶', '汽水01瓶', '汽水100瓶', '两瓶汽水一瓶', '汽水两瓶，一瓶去冰']) {
    assert.equal(local.soda(text), null, text);
  }
});

test('restarts never inflate quantities and conflicting or invalid numbers stay unresolved', () => {
  for (const text of ['two two sodas', '2 two sodas', 'two 2 sodas', '两瓶，两瓶汽水', 'two cans, two cans of soda']) {
    generic(text, 2);
  }
  generic('22 sodas', 22);
  generic('ninety-nine sodas', 99);
  for (const text of [
    'two three sodas', '2 3 sodas', '两瓶三瓶汽水', '三，四杯汽水', 'two or three sodas',
    '-1 soda', '0 soda', '00 sodas', 'zero soda', '零瓶汽水', '1.5 sodas', '2-3 sodas',
    '100 sodas', '一百瓶汽水', '一碗汽水', '3 pieces of soda'
  ]) assert.equal(local.soda(text), null, text);
});

test('unlisted flavors, questions, edits, mixed orders and incomplete modifiers cannot open a soda choice', () => {
  for (const text of [
    null, undefined, 1, {}, '', ' ', '饮料', '水', '苏打水', '气泡水', 'soda water', 'club soda',
    '无糖汽水', '汽水零糖', 'Diet soda', 'sugar free soda', 'soda, no sugar', '橙味汽水',
    'orange soda', 'Fanta soda', 'Dr Pepper', 'root beer', '7 Up', '芬达', 'ginger beer',
    '汽水？', '来两瓶汽水吗', '汽水还是水', 'two sodas?', 'do you have soda', 'can I get a soda?',
    '换成汽水', '改成两杯汽水', '不要汽水', '汽水不要了', '取消一瓶汽水', 'cancel soda',
    'remove two sodas', 'make that a soda', '汽水和可乐', '一瓶汽水，一份春卷', 'soda and soda',
    'two sodas, one no ice', '汽水少冰去冰', '一瓶汽水加番茄酱', 'large soda', 'soda with'
  ]) assert.equal(local.soda(text), null, String(text));
});

test('a spoken brand plus soda still resolves to the exact menu item, price and ice preference', () => {
  for (const [name, i] of [
    ['可乐汽水', 0], ['可口可乐汽水', 0], ['Coca-Cola soda', 0], ['Coke sodas', 0],
    ['雪碧汽水', 1], ['Sprite soda', 1], ['Sprite soft drinks', 1], ['雪碧 soda', 1],
    ['激浪汽水', 2], ['Mtn. Dew sodas', 2], ['Mountain Dew汽水', 2],
    ['加拿大干姜汽水', 4], ['姜汁汽水', 4], ['Canada Dry soda', 4], ['Ginger Ale Soda', 4],
    ['百事可乐汽水', 5], ['百事汽水', 5], ['Pepsi soda', 5], ['Pepsi-Cola sodas', 5]
  ]) {
    assert.equal(local.drinkId(name), 'drink:' + i, name);
    const text = '两瓶' + name + '少冰';
    assert.equal(local.soda(text), null, text);
    const { actions, unmatched } = local.parse(menu, [], text);
    assert.deepEqual(unmatched, [], text);
    assert.deepEqual(actions.map(a => [a.id, a.qty, a.opt]), [['drink:' + i, 2, 0]], text);
    const result = order.apply(menu, [], actions);
    assert.equal(result.lines[0].note, '少冰 / Less Ice', text);
    assert.equal(result.subtotal, drinks[i].o[0].p * 2, text);
  }
  const mixed = local.parse(menu, [], '两瓶百事汽水，再来一瓶可乐汽水，two Sprite sodas');
  assert.deepEqual(mixed.unmatched, []);
  assert.deepEqual(mixed.actions.map(a => [a.id, a.qty]), [['drink:5', 2], ['drink:0', 1], ['drink:1', 2]]);
});

test('unlisted brand qualifiers separated by a pause do not add a regular soda', () => {
  for (const text of [
    'Diet, Coke soda', '雪碧汽水，无糖', 'Pepsi soda, Zero', 'no sugar, Sprite soda',
    'two Diet, Cokes', 'two Coke sodas, no sugar please', 'Coke, Zero please', '雪碧，无糖的', 'Coke, no ice, no sugar'
  ]) {
    const { actions, unmatched } = local.parse(menu, [], text);
    assert.deepEqual(actions, [], text);
    assert.ok(unmatched.length, text);
  }
  const mixed = local.parse(menu, [], '五只鸡翅，雪碧汽水，无糖');
  assert.deepEqual(mixed.actions.map(a => [a.id, a.qty]), [['wings:0', 5]]);
  assert.ok(mixed.unmatched.length);
});

test('the browser exports the same soda parser without a module loader', () => {
  const window = {};
  runInNewContext(readFileSync(new URL('../../local-order.js', import.meta.url), 'utf8'), {window});
  for (const text of ['soda', '再来两瓶汽水少冰', 'two two sodas', 'Pepsi soda', 'orange soda']) {
    assert.deepEqual(JSON.parse(JSON.stringify(window.WcwLocal.soda(text))), local.soda(text), text);
  }
});
