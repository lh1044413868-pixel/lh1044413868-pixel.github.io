import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {runInNewContext} from 'node:vm';
import local from '../../local-order.js';
import clauses from '../../voice-clauses.js';
import dialogue from '../../voice-dialogue.js';
import soda from '../../voice-soda.js';
import order from '../../order-engine.js';

const read = name => readFileSync(new URL('../../' + name, import.meta.url), 'utf8');
const menu = JSON.parse(read('index.html').match(/<script id="menu"[^>]*>([\s\S]+?)<\/script>/)[1]);
const window = {WcwLocal:local};
runInNewContext(read('voice-clauses.js'), {window});

function pieces(text, expected) {
  assert.deepEqual(clauses.split(text), expected, text);
  assert.deepEqual(Array.from(window.WcwClauses.split(text)), expected, text);
  assert.deepEqual(dialogue.split(text).map(p => p.text), expected, text);
}

test('independent menu items stay separate from a single unpriced soda request', () => {
  for (const [text, food, drink, id, qty] of [
    ['五只鸡翅，再来两瓶汽水', '五只鸡翅', '再来两瓶汽水', 'wings:0', 5],
    ['五只鸡翅再来两瓶汽水', '五只鸡翅', '再来两瓶汽水', 'wings:0', 5],
    ['一份春卷和两罐汽水', '一份春卷', '两罐汽水', 'app:0', 1],
    ['一份春卷两瓶汽水去冰', '一份春卷', '两瓶汽水去冰', 'app:0', 1],
    ['五只鸡翅加两瓶汽水', '五只鸡翅', '两瓶汽水', 'wings:0', 5],
    ['five chicken wings with two sodas', 'five chicken wings', 'two sodas', 'wings:0', 5],
    ['one spring roll plus two sodas', 'one spring roll', 'two sodas', 'app:0', 1],
    ['one shrimp roll and two sodas', 'one shrimp roll', 'two sodas', 'app:3', 1],
    ['sweet and sour chicken combo AND two soft drinks', 'sweet and sour chicken combo', 'two soft drinks', 'combo:5', 1],
    ['one spring roll and two cans of soda', 'one spring roll', 'two cans of soda', 'app:0', 1]
  ]) {
    pieces(text, [food, drink]);
    const main = local.parse(menu, [], food);
    assert.deepEqual(main.unmatched, []);
    assert.deepEqual(main.actions.map(a => [a.id, a.qty]), [[id, qty]]);
    const request = soda.parse(menu, {}, drink, 1);
    assert.deepEqual(request.actions, []);
    assert.equal(request.soda.next.qty, 2);
    assert.equal('price' in request.soda.next, false);
  }
  pieces('two sodas and one shrimp roll', ['two sodas', 'one shrimp roll']);
  pieces('两瓶汽水和一份春卷', ['两瓶汽水', '一份春卷']);
});

test('a soda total plus brand allocations reaches the parser once and bills only the named drinks', () => {
  for (const [text, ids] of [
    ['两瓶汽水，一瓶雪碧一瓶可乐', ['drink:1', 'drink:0']],
    ['两瓶汽水，一瓶可乐、一瓶雪碧', ['drink:0', 'drink:1']],
    ['two sodas, one Coke and one Sprite', ['drink:0', 'drink:1']],
    ['two sodas, one Coke, one Sprite', ['drink:0', 'drink:1']],
    ['two soft drinks, one Pepsi and one Canada Dry', ['drink:5', 'drink:4']]
  ]) {
    pieces(text, [text]);
    const result = soda.parse(menu, {}, text, 1);
    assert.deepEqual(result.unmatched, []);
    assert.deepEqual(result.actions.map(a => [a.id, a.qty]), ids.map(id => [id, 1]));
    const receipt = order.apply(menu, [], result.actions);
    assert.equal(receipt.lines.reduce((sum, line) => sum + line.n, 0), 2);
    assert.equal(receipt.subtotal, ids.reduce((sum, id) => sum + soda.item(menu, id).o[0].p, 0));
  }
  pieces('春卷，两瓶汽水，一瓶可乐、一瓶雪碧，五只鸡翅', ['春卷', '两瓶汽水，一瓶可乐、一瓶雪碧', '五只鸡翅']);
  pieces('one shrimp roll and two sodas, one Coke and one Sprite',
    ['one shrimp roll', 'two sodas, one Coke and one Sprite']);
});

test('ice stays on the entire unbranded quantity and cannot open another request', () => {
  for (const text of ['two sodas no ice', '两瓶汽水，去冰', 'two soft drinks, without ice']) {
    pieces(text, [text]);
    const request = soda.parse(menu, {}, text, 1);
    assert.deepEqual(request.actions, []);
    assert.deepEqual([request.soda.next.qty, request.soda.next.zh, request.soda.next.en], [2, '去冰', 'No Ice']);
  }
  pieces('one shrimp roll and two sodas, no ice', ['one shrimp roll', 'two sodas, no ice']);
  pieces('两瓶汽水，一瓶去冰，一瓶少冰', ['两瓶汽水，一瓶去冰，一瓶少冰']);
  for (const text of ['两瓶汽水，去冰，一瓶可乐一瓶雪碧', 'two sodas no ice, one Coke and one Sprite']) {
    pieces(text, [text]);
    const result = soda.parse(menu, {}, text, 1);
    assert.deepEqual(result.actions.map(a => [a.id, a.qty, a.en]),
      [['drink:0', 1, 'No Ice'], ['drink:1', 1, 'No Ice']]);
  }
});

test('an unsupported flavor on either side of a pause never detaches from the brand', () => {
  for (const text of ['Diet, Coke', '雪碧，无糖', 'no sugar, Sprite soda', 'Pepsi, Zero Sugar',
    '两瓶可乐，零度', 'soda, sugar-free', '一瓶无糖，雪碧', 'Diet. Coke.', 'a Diet, Coke',
    'two sodas, Diet, Coke', 'Sprite, no sugar please']) {
    const parts = clauses.split(text);
    assert.equal(parts.length, 1, text);
    pieces(text, parts);
    assert.equal(local.soda(parts[0]), null, text);
    const result = local.parse(menu, [], parts[0]);
    assert.deepEqual(result.actions, [], text);
    assert.ok(result.unmatched.length, text);
  }
  pieces('五只鸡翅，雪碧，无糖', ['五只鸡翅', '雪碧 无糖']);
  pieces('one spring roll, Diet, Coke', ['one spring roll', 'Diet Coke']);
});

test('a named soda, an explicit extra drink, a question and a correction retain their meaning', () => {
  pieces('一瓶加拿大干姜汽水，一瓶可乐', ['一瓶加拿大干姜汽水', '一瓶可乐']);
  pieces('two Sprite sodas, one Coke', ['two Sprite sodas', 'one Coke']);
  pieces('两瓶汽水，再来一瓶可乐', ['两瓶汽水', '再来一瓶可乐']);
  pieces('two sodas, add one Coke', ['two sodas', 'add one Coke']);
  for (const text of ['cancel one shrimp roll and two sodas', 'one shrimp roll and two sodas?',
    '一份春卷和两瓶汽水不要了', 'two large cheese fries, one no salt, one less salt']) {
    pieces(text, [text]);
  }
});
