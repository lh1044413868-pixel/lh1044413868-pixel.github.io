import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import clauses from '../../voice-clauses.js';
import dialogue from '../../voice-dialogue.js';
import local from '../../local-order.js';
import order from '../../order-engine.js';
import platter from '../../voice-platter.js';
import spoken from '../../spoken.js';

const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const menu = JSON.parse(html.match(/<script id="menu"[^>]*>([\s\S]+?)<\/script>/)[1]);
const item = (group, index) => menu.find(c => c.id === group).items[index];
function parts(text) {
  const segments = dialogue.split(text, [{role:'customer', text}]).map(p => p.text);
  assert.deepEqual(segments, clauses.split(text));
  return segments;
}
function actions(text) {
  return parts(text).flatMap(part => {
    const result = platter.parse(menu, {lines:[], focus:-1}, part) ||
      local.parse(menu, [], spoken.normalize(part));
    assert.deepEqual(result.unmatched, [], part);
    return result.actions;
  });
}

test('a pause between wings, platter and side never creates an extra side order', () => {
  for (const [text, opt, qty] of [
    ['鸡翅拼盘，配虾炒饭', 4, 1],
    ['两份鸡翅拼盘，配，虾炒饭', 4, 2],
    ['鸡翅，拼盘，配虾炒饭', 4, 1],
    ['鸡翅拼盘，搭配虾炒饭', 4, 1],
    ['Chicken wings platter, with fries', 2, 1],
    ['Chicken wings, platter, with fries', 2, 1],
    ['Chicken wings platter, w. fries', 2, 1],
    ['Chicken wings platter, with, shrimp fried rice', 4, 1]
  ]) {
    assert.equal(parts(text).length, 1, text);
    const rows = actions(text);
    assert.deepEqual(rows.map(a => [a.id, a.opt, a.qty]), [['platter:0', opt, qty]], text);
    assert.equal(order.apply(menu, [], rows).subtotal, qty * item('platter', 0).o[opt].p);
  }
  assert.deepEqual(parts('five chicken wings, platter, with fries'), ['five chicken wings', 'platter with fries']);
  assert.deepEqual(parts('Chicken wings platter, with fries and two sodas'),
    ['Chicken wings platter with fries', 'two sodas']);
});

test('cheese after a comma applies once to the complete standalone fries order', () => {
  for (const [text, qty, opt] of [
    ['two large fries, cheese', 2, 1], ['two small French fries, CHEESE.', 2, 0],
    ['three fries，cheese', 3, -1], ['两份大薯条，cheese', 2, 1]
  ]) {
    assert.equal(parts(text).length, 1, text);
    const rows = actions(text);
    assert.deepEqual(rows.map(a => [a.id, a.qty, a.opt]), [['app:8', qty, opt]], text);
    if (opt < 0) assert.throws(() => order.apply(menu, [], rows), /规格/);
    else assert.equal(order.apply(menu, [], rows).subtotal, qty * item('app', 8).o[opt].p);
  }
  const mixed = actions('one shrimp roll, two large fries, cheese, salt pepper ketchup, one spring roll');
  assert.deepEqual(mixed.map(a => [a.id, a.qty, a.en]),
    [['app:3', 1, ''], ['app:8', 2, 'Salt, Pepper, Ketchup'], ['app:0', 1, '']]);
});

test('a separate cheese dish, an existing side or another sentence is never treated as that shorthand', () => {
  for (const [name, id] of [['cheese steak', 'steak:2'], ['cheese steak roll', 'app:4'],
    ['cheese burger', 'steak:0'], ['cheese, fries', 'app:8']]) {
    assert.deepEqual(actions('two large fries, ' + name).map(a => [a.id, a.qty]), [['app:7', 2], [id, 1]]);
  }
  for (const separator of ['. ', '。', '; ', '\n', '! ']) {
    assert.deepEqual(parts('two large fries' + separator + 'cheese'), ['two large fries', 'cheese']);
  }
  assert.deepEqual(parts('two large fries, cheese, steak'), ['two large fries', 'cheese', 'steak']);
  assert.deepEqual(parts('Chicken wings platter, with fries, cheese'), ['Chicken wings platter with fries', 'cheese']);
  assert.deepEqual(parts('kids chicken wings with fries, cheese'), ['kids chicken wings with fries', 'cheese']);
  assert.deepEqual(dialogue.split('', [{text:'two large fries', role:'customer'}, {text:'cheese', role:'staff'}])
    .map(p => p.text), ['two large fries', 'cheese']);
});
