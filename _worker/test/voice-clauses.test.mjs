import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {runInNewContext} from 'node:vm';
import clauses from '../../voice-clauses.js';
import spoken from '../../spoken.js';
import local from '../../local-order.js';
import focus from '../../voice-focus.js';
import plan from '../../voice-plan.js';
import order from '../../order-engine.js';

const {split} = clauses;
const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const menu = JSON.parse(html.match(/<script id="menu"[^>]*>([\s\S]+?)<\/script>/)[1]);

// Feed the actual ordered parser and planner. Compare dish, quantity,
// option and note instead of treating well-formed strings as success.
function propose(source) {
  let state = {actions:[], focusKey:null};
  let segment = 0;
  for (const part of split(source)) {
    const ctx = plan.context(menu, [], state.actions, state.focusKey);
    const text = spoken.normalize(part);
    const result = focus.parse(menu, ctx.lines, ctx.focus, text) || local.parse(menu, ctx.lines, text);
    assert.deepEqual(result.unmatched, [], part);
    assert.ok(result.actions.length, part);
    state = plan.append(menu, [], state.actions, state.focusKey, result.actions, ++segment);
  }
  return state.actions;
}
const rows = text => propose(text).map(a => [a.id, a.opt, a.qty, a.zh]);

test('browser and Node expose the same standalone splitter', () => {
  const window = {};
  const code = readFileSync(new URL('../../voice-clauses.js', import.meta.url), 'utf8');
  runInNewContext(code, {window});
  for (const value of [null, undefined, 12, {}, '', ' \r\n ', '。 ，，!']) {
    assert.deepEqual(split(value), []);
  }
  const sample = ' 一份春卷。Five chicken wings!\r\n Salt, pepper, ketchup. ';
  assert.deepEqual(Array.from(window.WcwClauses.split(sample)), split(sample));
  assert.deepEqual(split(sample), ['一份春卷', 'Five chicken wings', 'Salt pepper ketchup']);
});

test('every printed menu name remains intact, including value meals and abbreviations', () => {
  for (const group of menu) for (const dish of group.items) {
    for (const label of [dish.zh, dish.en]) assert.deepEqual(split(label), [label], label);
  }
  assert.deepEqual(split('Chicken w. Broccoli, combo. Pepper steak w. onion, lunch.'),
    ['Chicken w. Broccoli combo', 'Pepper steak w. onion lunch']);
  assert.deepEqual(split('Chicken F.R., Beef L.M., Egg Roll'), ['Chicken F.R.', 'Beef L.M.', 'Egg Roll']);
  assert.deepEqual(rows('Sweet and sour chicken, combo; One large pepper steak.'),
    [['combo:5', 0, 1, ''], ['beef:2', 1, 1, '']]);
});

test('a long mixed transcript applies each follow-up to its most recent item', () => {
  const text = '一份小云吞汤。One beef fried rice. 那个改大的。\n' +
    '一份芥兰鸡，combo，five chicken wings。Salt, pepper, ketchup. ' +
    '三个小份薯条，加 cheese；One large French fries. 两瓶可乐，去冰。' +
    'Two shrimp rolls! 一份春卷。那个不要了。十个水饺。One shrimp lo mein lunch.';
  assert.deepEqual(rows(text), [
    ['soup:0', 0, 1, ''], ['fr:4', 1, 1, ''], ['combo:0', 0, 1, ''],
    ['wings:0', 0, 5, '盐、胡椒、番茄酱'], ['app:8', 0, 3, ''], ['app:7', 1, 1, ''],
    ['drink:0', 0, 2, '去冰'], ['app:3', 0, 2, ''], ['app:20', 0, 1, ''], ['combo:16', 0, 1, '']
  ]);
});

test('quantities survive punctuation, hesitations and numbered pack names', () => {
  assert.deepEqual(rows('三，三个小份薯条，加，cheese。Five, five, FIVE chicken wings. 2，2 shrimp rolls。'),
    [['app:8', 0, 3, ''], ['wings:0', 0, 5, ''], ['app:3', 0, 2, '']]);
  assert.deepEqual(rows('two, two orders of chicken wings, with fries。十个，蒸饺。'),
    [['platter:0', 2, 2, ''], ['app:20', 0, 1, '']]);
  assert.deepEqual(rows('一份春卷， 一份春卷。'), [['app:0', 0, 1, ''], ['app:0', 0, 1, '']]);
});

test('aliases, cheese and sides retain their original quantities and pending sizes', () => {
  const actions = propose('七，FiVe。分，five。三个薯条，加 cheese。五只鸡翅。');
  assert.deepEqual(actions.map(a => [a.id, a.opt, a.qty]),
    [['app:8', -1, 1], ['app:7', -1, 1], ['app:8', -1, 3], ['wings:0', 0, 5]]);
  assert.throws(() => order.apply(menu, [], actions), /请选择.*规格/);
  assert.deepEqual(rows('一份鸡翅，配薯条，盐、胡椒、番茄酱。两杯雪碧，少冰。'),
    [['platter:0', 2, 1, '盐、胡椒、番茄酱'], ['drink:1', 0, 2, '少冰']]);
});

test('punctuation between condiments does not create additional dishes', () => {
  for (const notes of ['salt pepper ketchup', 'Salt, pepper, ketchup', '盐、胡椒、番茄酱',
    'with salt, pepper and ketchup', 'Salt. Pepper. Ketchup.', '盐\n胡椒\n番茄酱']) {
    assert.equal(split(notes).length, 1, notes);
    assert.deepEqual(rows('一份春卷，五只鸡翅。' + notes),
      [['app:0', 0, 1, ''], ['wings:0', 0, 5, '盐、胡椒、番茄酱']], notes);
  }
});

test('portion assignments remain together for the existing whole-order parser', () => {
  for (const text of [
    '一份大薯条，一份不要salt，另一份加胡椒。',
    '两份大薯条，一份不要盐，一份番茄酱另放',
    '两份大牛炒饭，其中一份少油，另一份不要葱。',
    'two large cheese fries, one with no salt, one with ketchup on the side',
    'two large beef fried rice, one no scallions, and one less oil'
  ]) assert.deepEqual(split(text), [text]);
  assert.deepEqual(rows('两份大薯条，一份不要盐，一份番茄酱另放'),
    [['app:7', 1, 1, '不要盐'], ['app:7', 1, 1, '番茄酱另放']]);
});

test('ambiguous numbers and questions are not reinterpreted as ordinary orders', () => {
  for (const source of ['three, five chicken wings', '一份，两个虾卷', '一份春卷。两个。',
    '1.5 chicken wings, two Cokes', '1,000 chicken wings', '一份小云吞汤，对吧？',
    '分，five chicken wings', '不要，春卷', 'no, two Cokes']) {
    assert.deepEqual(split(source), [source]);
  }
  assert.deepEqual(split('春卷。One Coke, right? 两份虾卷。'), ['春卷', 'One Coke, right?', '两份虾卷']);
});
