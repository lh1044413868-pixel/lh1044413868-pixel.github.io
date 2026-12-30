import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import spoken from '../../spoken.js';
import local from '../../local-order.js';
import order from '../../order-engine.js';

const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const menu = JSON.parse(html.match(/<script id="menu"[^>]*>([\s\S]+?)<\/script>/)[1]);
const variants = [
  'cheese fry', 'Cheese Frys', 'CHEESE FRIES', 'cheese-fry', 'cheese-fries', 'cheesy fries',
  'cheese french fries', 'cheese 薯条', 'cheese薯條', 'fries with cheese',
  'cheese, fries', 'cheese，fries', 'cheese. Fries', 'cheese five'
];
function parse(text, expected) {
  const proposal = local.parse(menu, [], text);
  assert.deepEqual(proposal.unmatched, [], text);
  assert.deepEqual(proposal.actions.map(a => [a.id, a.qty, a.opt]), expected, text);
  assert.deepEqual(local.parse(menu, [], spoken.normalize(text)).actions, proposal.actions, text);
  return proposal.actions;
}

test('single fry, plural fries and pauses identify one unsized Cheese Fries order', () => {
  for (const phrase of variants) {
    assert.equal(spoken.normalizeFries(phrase), 'cheese fries', phrase);
    assert.equal(spoken.normalize(phrase + '.'), 'cheese fries.', phrase);
    const actions = parse(phrase + '.', [['app:8', 1, -1]]);
    assert.throws(() => order.apply(menu, [], actions), /规格/);
    parse('three ' + phrase, [['app:8', 3, -1]]);
  }
});

test('quantities, sizes and notes survive the shared normalization and menu pricing', () => {
  const dish = menu.find(c => c.id === 'app').items[8];
  for (const [phrase, opt] of [['three large cheese fry', 1], ['三份小cheese 薯条', 0],
    ['three small cheese five', 0], ['three cheese fries large', 1], ['three small cheese. Fries', 0]]) {
    const actions = parse(phrase + ' with ketchup', [['app:8', 3, opt]]);
    const result = order.apply(menu, [], actions);
    assert.equal(result.lines[0].note, '番茄酱 / Ketchup');
    assert.equal(result.subtotal, 3 * dish.o[opt].p);
  }
  parse('five cheese fry', [['app:8', 5, -1]]);
  parse('three, three cheese fry', [['app:8', 3, -1]]);
});

test('separate dishes and an explicitly selected kids side retain their own identities', () => {
  parse('three cheese, fries, five chicken wings and two small french fries',
    [['app:8', 3, -1], ['wings:0', 5, 0], ['app:7', 2, 0]]);
  parse('one cheese steak, two small cheese fry, one large fries',
    [['steak:2', 1, 0], ['app:8', 2, 0], ['app:7', 1, 1]]);
  parse('kids chicken wings with cheese fry', [['kids:0', 1, 2]]);
  parse('three fries with cheese, five chicken wings', [['app:8', 3, -1], ['wings:0', 5, 0]]);
  const unavailable = local.parse(menu, [], 'one order of chicken wings with cheese fry');
  assert.deepEqual(unavailable.actions, []);
  assert.ok(unavailable.unmatched.length);
});

test('whole words only, and five still counts the following dish', () => {
  for (const text of [
    'five', 'five chicken wings', 'cheese five chicken wings', 'cheese, five fries',
    'cheese five orders of chicken wings', 'cheese rice', 'cheese price', 'cheese fried rice',
    'cheese fryer', 'cheese frybread', 'cheese flies', 'cheese steak', 'cheese burger',
    'fries with cheese steak', 'fries with cheese burger', 'no cheese, fries', 'Mozzarella Cheese, fries',
    'cheese\nfries', 'French fries', 'two large fries', '三份普通薯条', '七 five', '分 five'
  ]) assert.equal(spoken.normalizeFries(text), text, text);
});
