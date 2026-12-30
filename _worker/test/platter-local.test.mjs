import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {runInNewContext} from 'node:vm';
import local from '../../local-order.js';
import order from '../../order-engine.js';
import platter from '../../voice-platter.js';

const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const menu = JSON.parse(html.match(/<script id="menu"[^>]*>([\s\S]+?)<\/script>/)[1]);
const items = menu.find(c => c.id === 'platter').items;
const ctx = {lines:[], focus:-1};

function check(text, index, opt, qty = 1) {
  const proposal = platter.parse(menu, ctx, text);
  assert.ok(proposal, text);
  assert.equal(proposal.text, text);
  assert.deepEqual(proposal.unmatched, [], text);
  assert.deepEqual(proposal.actions.map(a => [a.op, a.target, a.id, a.opt, a.qty]),
    [['add', -1, 'platter:' + index, opt, qty]], text);
  if (opt < 0) assert.throws(() => order.apply(menu, [], proposal.actions), /规格/, text);
  else {
    const ticket = order.apply(menu, [], proposal.actions);
    assert.equal(ticket.lines[0].opt, items[index].o[opt].l, text);
    assert.equal(ticket.lines[0].p, items[index].o[opt].p, text);
    assert.match(ticket.lines[0].opt, /配/, text);
  }
  return proposal.actions[0];
}

test('a named platter never defaults to the first plain option, in either menu language', () => {
  assert.equal(items.length, 16);
  items.forEach((it, i) => {
    check(it.zh + '拼盘', i, -1);
    check(it.en + ' platter', i, -1);
    check(it.en.replace(/\s*\(\d+\)$/, '') + ' platter', i, -1);
  });
  for (const text of ['鸡翅拼盘', '一份鸡翅', 'Chicken wings platter', 'a platter of chicken wings']) {
    check(text, 0, -1);
  }
  for (const text of ['两份鸡翅拼盘', 'two orders of wings', 'two chicken wing platters']) check(text, 0, -1, 2);
});

test('every listed side maps to the option on its own platter, including skewers and two plain sizes', () => {
  items.forEach((it, i) => {
    it.o.forEach(({l}, opt) => {
      if (!l.includes('配')) return;
      const [zh, ...us] = l.slice(l.indexOf('配')).split(' ');
      const en = us.join(' ').replace('F.R.', 'Fried Rice').replace('L.M.', 'Lo Mein');
      check(it.zh + '拼盘' + zh, i, opt);
      check(it.en.replace(/\s*\(\d+\)$/, '') + ' platter with ' + en, i, opt);
    });
  });
  check('鸡翅拼盘，配虾炒饭', 0, 4);
  check('Chicken wings platter, with fries', 0, 2);
  check('两串鸡串配炒饭', 15, 1);
  check('鸡串配薯条', 15, 2);
  check('鸡串拼盘配叉烧炒饭', 15, 4);
  check('Teriyaki Chicken platter with shrimp fried rice', 15, 6);
});

test('a pack count is distinct from an order count and condiments never select a plain option', () => {
  check('一份鸡翅配炒饭', 0, 1);
  for (const text of ['4 chicken wings with fries', '四只鸡翅配薯条', 'four chicken wings platter with french fries']) {
    check(text, 0, 2);
  }
  check('四份鸡翅拼盘配薯条', 0, 2, 4);
  check('four orders of chicken wings with fries', 0, 2, 4);
  check('两份四只鸡翅拼盘配薯条', 0, 2, 2);
  check('two orders of four chicken wings with fries', 0, 2, 2);
  assert.equal(check('两份鸡翅拼盘配薯条加番茄酱', 0, 2, 2).en, 'Ketchup');
  assert.equal(check('chicken wings platter with salt and pepper', 0, -1).en, 'Salt, Pepper');
  assert.equal(check('chicken wings platter with fries, no salt', 0, 2).en, 'No Salt');
  assert.equal(check('一份鸡翅拼盘，少盐', 0, -1).zh, '少盐');
});

test('unsupported sides, single-order-only sizes and piece mismatches stay for review without an action', () => {
  for (const text of ['鸡翅拼盘配白饭', '鸡翅配芝士薯条', '一份鸡翅配七 five', '一串鸡串配炒饭',
    '鸡串拼盘配虾捞面', 'five chicken wings with fries', '五只鸡翅拼盘', '五只鸡翅配薯条',
    '一只鸡翅拼盘配炒饭', 'three fried fish with fries', '鸡米花拼盘小份', 'fried fish platter with cheese fry',
    '两份五只鸡翅配薯条', 'two orders of five chicken wings with fries', '三块炸虾配炒饭', '五个炸鸡肾配薯条']) {
    assert.deepEqual(platter.parse(menu, ctx, text), {text, actions:[], unmatched:[text]}, text);
  }
});

test('individual wings, regular combinations, follow-ups and multiple dishes fall through unchanged', () => {
  for (const text of ['五只鸡翅', 'five chicken wings', '五只鸡翅加番茄酱', '五只鸡翅配番茄酱',
    'five chicken wings with salt pepper ketchup', '炸鸡翅单点', '单点', 'chicken wings plain',
    'chicken broccoli Combo', 'Chicken with Broccoli Combination Platter', '一份芥兰鸡套餐',
    '一份鸡串', '一份排骨尾', '儿童餐鸡翅配薯条', '配炒饭', 'with fries', '那个改成拼盘',
    '鸡翅拼盘不要了', '取消鸡翅拼盘', '鸡翅拼盘和两瓶可乐', '鸡翅拼盘，炸鱼拼盘',
    'one chicken wings platter with fries and a Coke', 'chicken wings platter, one large wonton soup']) {
    assert.equal(platter.parse(menu, ctx, text), null, text);
  }
});

test('the browser API proposes an addition without changing the current bill or selected dish', () => {
  const window = {WcwLocal:local};
  runInNewContext(readFileSync(new URL('../../voice-platter.js', import.meta.url), 'utf8'), {window});
  const ticket = order.apply(menu, [], local.parse(menu, [], '五只鸡翅').actions);
  const current = {lines:ticket.lines, focus:0};
  const saved = structuredClone(current);
  const parsed = window.WcwPlatter.parse(menu, current, '两份鸡翅拼盘');
  assert.deepEqual(JSON.parse(JSON.stringify(parsed)), platter.parse(menu, ctx, '两份鸡翅拼盘'));
  assert.deepEqual(current, saved);
});
