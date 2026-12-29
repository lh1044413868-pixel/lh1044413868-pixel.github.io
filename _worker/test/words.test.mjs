import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import local from '../../local-order.js';
import order from '../../order-engine.js';
import words from '../../words.js';

const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const menu = JSON.parse(html.match(/<script id="menu"[^>]*>([\s\S]+?)<\/script>/)[1]);

function device() {
  const data = new Map();
  const storage = {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: key => data.delete(key)
  };
  return { open: () => words.create(menu, local, storage), saved: () => [...data.values()].join('') };
}

function choices(proposal) {
  assert.deepEqual(proposal.unmatched, []);
  return proposal.actions.map(a => [a.id, a.qty, a.opt]);
}

test('fries aliases distinguish cheese and plain, never treating 七 or five as a quantity', () => {
  const book = device().open();
  for (const [name, id] of [['七 five', 'app:8'], ['分 five', 'app:7']]) {
    for (const text of [name, name.replace(' ', ''), name.replace('five', 'FiVE'), name.replace(' five', 'FIVE')]) {
      const parsed = local.parse(menu, [], text);
      assert.deepEqual(choices(parsed), [[id, 1, -1]]);
      assert.throws(() => order.apply(menu, [], parsed.actions), /规格/);
      assert.deepEqual(choices(book.resolve(text, [])), [[id, 1, -1]]);
    }
  }
  const mixed = book.resolve('一份大七five，两份小分 FIVE', []);
  assert.deepEqual(choices(mixed), [['app:8', 1, 1], ['app:7', 2, 0]]);
  assert.equal(order.apply(menu, [], mixed.actions).subtotal, 12.25);
});

test('only a plain fries side is on the chicken wing platter menu', () => {
  const book = device().open();
  book.learn('叉休凡', 'fr:2', true);
  const plain = book.resolve('一份鸡翅配分 Five', []);
  assert.deepEqual(choices(plain), [['platter:0', 1, 2]]);
  const cheese = book.resolve('一份鸡翅配七five', []);
  assert.equal(cheese.actions.length, 0);
  assert.ok(cheese.unmatched.length);
  assert.equal(book.extract('一份鸡翅配叉休凡'), null);
  assert.equal(book.resolve('一份鸡翅配叉休凡', []), null);
});

test('one confirmed correction persists, follows the new quantity and size, and can be replaced', () => {
  const d = device(), book = d.open();
  const phrase = '来一份大叉休凡';
  const { alias, qty, size } = book.extract(phrase);
  assert.deepEqual([alias, qty, size], ['叉休凡', 1, '大']);
  assert.deepEqual(book.extract('两大叉休凡'), {alias:'叉休凡', qty:2, size:'大'});
  assert.equal(book.extract('两叉休凡'), null);
  book.learn(alias, 'fr:4', true);
  assert.ok(!d.saved().includes(phrase));
  const reloaded = d.open();
  assert.deepEqual(choices(reloaded.resolve('两份小叉休凡', [])), [['fr:4', 2, 0]]);
  assert.deepEqual(choices(reloaded.resolve(alias, [])), [['fr:4', 1, -1]]);
  reloaded.learn(alias, 'fr:2', true);
  reloaded.learn(alias, 'fr:4', false);
  reloaded.learn(alias, 'fr:4', false);
  assert.deepEqual(choices(d.open().resolve(phrase, [])), [['fr:2', 1, 1]]);
  assert.deepEqual(choices(d.open().resolve('两份小叉休凡，分 five', [])), [['fr:2', 2, 0], ['app:7', 1, -1]]);
  assert.equal(d.open().list().filter(row => row.alias === alias).length, 1);
});

test('uncorrected proposals need two matching confirmations on the same device', () => {
  const d = device(), book = d.open(), alias = '叉休凡';
  book.learn(alias, 'fr:4', false);
  book.learn(alias, 'fr:2', false);
  assert.ok(!book.list().some(row => row.alias === alias && row.ready));
  assert.equal(book.resolve(alias, []), null);
  d.open().learn(alias, 'fr:2', false);
  const ready = d.open();
  assert.deepEqual(choices(ready.resolve(alias, [])), [['fr:2', 1, -1]]);
  assert.equal(device().open().resolve(alias, []), null);
  ready.forget(alias);
  assert.equal(d.open().resolve(alias, []), null);
  assert.ok(!d.open().list().some(row => row.alias === alias));
});

test('cancelling multiple items cannot add a dish through its alias', () => {
  const book = device().open();
  book.learn('叉休凡', 'fr:2', true);
  const { lines } = order.apply(menu, [], local.parse(menu, [], '小薯条，小叉烧炒饭').actions);
  const text = '取消小薯条和小叉休凡';
  const proposal = book.resolve(text, lines) ?? local.parse(menu, lines, text);
  assert.ok(proposal.actions.every(a => a.op === 'remove'));
  assert.ok(proposal.unmatched.length || proposal.actions.length === 2);
});

test('a wing count cannot be learned as one dish', () => {
  const book = device().open(), text = '两只鸡翅';
  assert.equal(book.extract(text), null);
  assert.equal(book.learn(text, 'wings:0', true), false);
  const proposal = book.resolve(text, []) ?? local.parse(menu, [], text);
  assert.deepEqual(choices(proposal), [['wings:0', 2, 0]]);
});

test('a correction in a list is paired only with an unambiguous phrase', () => {
  const book = device().open();
  const rows = local.parse(menu, [], '两份大虾炒饭，一份小云吞汤').actions;
  const parts = book.parts('两份大叉休凡，一份小云吞汤', rows);
  assert.deepEqual(parts.map(p => [p.alias,p.qty]), [['叉休凡',2],['云吞汤',1]]);
  assert.deepEqual(book.parts('两份大叉休凡，一份小咕咕', rows), []);
  assert.deepEqual(book.parts('两份大叉休凡，来一份给测试甲', rows), []);
  assert.deepEqual(book.parts('两份大叉休凡，其中一份不要葱', rows), []);
  assert.deepEqual(book.parts('两份大叉休凡，一份小云吞汤', rows.slice().reverse()), []);
});

test('kitchen notes stay with the correct portions and outside the dictionary', () => {
  const book = device().open();
  book.learn('叉休凡', 'fr:2', true);
  assert.equal(book.extract('大叉休凡免葱'), null);
  assert.equal(book.learn('叉休凡免葱', 'fr:2', true), false);
  const single = book.resolve('大叉休凡免葱', []);
  assert.deepEqual(choices(single), [['fr:2', 1, 1]]);
  assert.equal(single.actions[0].zh, '不要葱');
  const split = book.resolve('两份大叉休凡，一份不要葱，一份少油', []);
  assert.deepEqual(choices(split), [['fr:2', 1, 1], ['fr:2', 1, 1]]);
  assert.deepEqual(split.actions.map(a => [a.zh, a.en]), [['不要葱', 'No Scallions'], ['少油', 'Less Oil']]);
});

test('extra dishes and side instructions cannot become a single alias', () => {
  const book = device().open();
  for (const [alias, id] of [['叉休凡再要可乐', 'fr:2'], ['鸡翅带薯条', 'platter:0'], ['鸡翅搭薯条', 'platter:0']]) {
    assert.equal(book.extract('一份' + alias), null);
    assert.equal(book.learn(alias, id, true), false);
  }
  book.learn('叉休凡', 'fr:2', true);
  const mixed = book.resolve('一份大叉休凡再要一份小分five', []);
  assert.deepEqual(choices(mixed), [['fr:2', 1, 1], ['app:7', 1, 0]]);
});

test('personal data and entire utterances are not retained as aliases', () => {
  const d = device(), book = d.open();
  for (const text of ['电话 0000000000', 'staff@example.invalid', '叉休凡给测试甲', 'for Test Person',
    '取货人测试甲', '这是一段不应该作为菜名保存的很长的测试句子']) {
    assert.equal(book.extract(text), null);
    assert.equal(book.learn(text, 'fr:2', true), false);
    assert.ok(!d.saved().includes(text));
  }
  assert.equal(book.list().length, 0);
});
