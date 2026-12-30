import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import clauses from '../../voice-clauses.js';
import dialogue from '../../voice-dialogue.js';
import local from '../../local-order.js';
import spoken from '../../spoken.js';
import order from '../../order-engine.js';

const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const menu = JSON.parse(html.match(/<script id="menu"[^>]*>([\s\S]+?)<\/script>/)[1]);

function segments(source, expected) {
  assert.deepEqual(clauses.split(source), expected, source);
  assert.deepEqual(dialogue.split(source, [{role:'customer', text:source}]).map(p => p.text), expected, source);
}

function dishes(source) {
  return clauses.split(source).flatMap(text => {
    const result = local.parse(menu, [], spoken.normalize(text));
    assert.deepEqual(result.unmatched, [], text);
    return result.actions;
  });
}

test('punctuation within cheese fries keeps the original words, quantity and size in one clause', () => {
  for (const [source, phrase, qty, opt] of [
    ['cheese, fries', 'cheese fries', 1, -1],
    ['three cheese. Fries.', 'three cheese Fries', 3, -1],
    ['Cheesy, fries', 'Cheesy fries', 1, -1],
    ['one large, cheese fry', 'one large cheese fry', 1, 1],
    ['one large, cheese, fries', 'one large cheese fries', 1, 1],
    ['two small cheese。Fries!', 'two small cheese Fries', 2, 0],
    ['三个小份 cheese，fries', '三个小份 cheese fries', 3, 0],
    ['fries, with cheese', 'fries with cheese', 1, -1],
    ['fries with, cheese', 'fries with cheese', 1, -1],
    ['two small, French fries, with cheese', 'two small French fries with cheese', 2, 0]
  ]) {
    segments(source, [phrase]);
    const actions = dishes(source);
    assert.deepEqual(actions.map(a => [a.id, a.qty, a.opt]), [['app:8', qty, opt]], source);
    if (opt === -1) assert.throws(() => order.apply(menu, [], actions), /规格/);
    else assert.equal(order.apply(menu, [], actions).lines[0].n, qty);
  }
});

test('the size and a pause do not absorb another dish, a second serving, or a soda allocation', () => {
  segments('beef fried rice. Large, cheese fries.', ['beef fried rice', 'Large cheese fries']);
  segments('one large, cheese fry and two sodas', ['one large cheese fry', 'two sodas']);
  segments('cheese, fries, two sodas, one Coke and one Sprite',
    ['cheese fries', 'two sodas, one Coke and one Sprite']);
  segments('two sodas, one Coke and one Sprite, three cheese. Fries.',
    ['two sodas, one Coke and one Sprite', 'three cheese Fries']);
  segments('cheese, fries. Cheese, fries.', ['cheese fries', 'Cheese fries']);
  const mixed = dishes('one cheese steak roll, fries, small cheese, fries, large cheese. Fries.');
  assert.deepEqual(mixed.map(a => [a.id, a.opt]), [['app:4', 0], ['app:7', -1], ['app:8', 0], ['app:8', 1]]);
});

test('other cheese dishes, counted wings and separate phone turns never form cheese fries', () => {
  for (const first of ['Cheese Burger', 'cheese steak', 'one mozzarella cheese', 'no cheese']) {
    segments(first + ', fries', [first, 'fries']);
  }
  segments('cheese, five chicken wings', ['cheese', 'five chicken wings']);
  segments('cheese\nfries', ['cheese', 'fries']);
  segments('cheese; fries', ['cheese', 'fries']);
  for (const role of ['customer', 'staff']) {
    const parts = dialogue.split('cheese fries', [{role:'customer', text:'cheese'}, {role, text:'fries'}]);
    assert.deepEqual(parts.map(p => [p.role, p.text]), [['customer', 'cheese'], [role, 'fries']]);
  }
});
