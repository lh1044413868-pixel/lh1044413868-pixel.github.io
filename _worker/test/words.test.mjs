import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import local from '../../local-order.js';
import order from '../../order-engine.js';
import words from '../../words.js';
import sync from '../../word-sync.js';
import { prepareWords, syncWords } from '../words.mjs';

const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const menu = JSON.parse(html.match(/<script id="menu"[^>]*>([\s\S]+?)<\/script>/)[1]);
const dishIds = new Set(menu.flatMap(c => c.items.map((_, i) => c.id + ':' + i)));

function device() {
  const data = new Map();
  const storage = {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: key => data.delete(key)
  };
  return { storage, open: () => words.create(menu, local, storage), saved: () => [...data.values()].join('') };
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

test('speakerphone greetings, read-backs and changes of mind cannot become dish names', () => {
  const d = device(), book = d.open();
  for (const phrase of [
    '喂你好', '您好', '好嘞', '好的', '没错', '请稍等', '稍等一下', '谢谢', '再见', '不好意思',
    '一份春卷没错', '春卷对吗', '春卷對嗎', '春卷对吧', '叉休凡对不对', '春卷等一下', '我确认一下',
    '我重复一遍', '再说一遍', '春卷说错了', '不是春卷', '我是说春卷', '春卷换虾卷', '春卷改虾卷',
    'Hello', 'OK', 'Yeah', 'All right', 'thanks', 'Thank you', 'Sounds good', 'please hold', 'Go ahead',
    'Spring roll right', 'char fan okay', 'Is that correct', 'sorry Kook', 'I mean Kook', 'Kook instead'
  ]) {
    assert.equal(book.extract(phrase), null, phrase);
    assert.equal(book.learn(phrase, 'app:0', false), false, phrase);
    assert.equal(book.learn(phrase, 'app:0', true), false, phrase);
  }
  assert.equal(d.saved(), '');
  assert.deepEqual(book.extract('请来一份小叉休凡谢谢'), {alias:'叉休凡', qty:1, size:'小'});
});

test('a repeated name is not a new alias, even if the model collapses it into one item', () => {
  const book = device().open(), row = book.action({qty:1}, 'app:0');
  for (const phrase of ['春卷春卷', '一份春卷 春卷', '叉休凡叉休凡叉休凡', '大春卷小春卷',
    'Kook KOOK', 'char-Faan CHAR FAAN', '春卷，春卷']) {
    assert.deepEqual(book.parts(phrase, [row]), [], phrase);
    assert.equal(book.learn(phrase, row.id, true), false, phrase);
  }
  assert.deepEqual(book.parts('春娟，春娟', [row, row]), []);
  for (const alias of ['可可', 'Coco', 'Kook']) {
    assert.equal(book.learn(alias, 'drink:0', true), true, alias);
    assert.deepEqual(choices(book.resolve('两瓶' + alias, [])), [['drink:0',2,0]]);
  }
  assert.equal(book.learn('Bonbon', 'ck:12', true), true);
  assert.deepEqual(choices(book.resolve('small Bonbon', [])), [['ck:12',1,0]]);
});

test('the spoken count must match even for one action, before a correction is associated', () => {
  const book = device().open(), a = book.action({qty:2, size:'小'}, 'fr:2');
  for (const text of ['叉休凡', '一份小叉休凡', 'three small char faan', '三瓶酷可', '两份叉休凡？']) {
    assert.deepEqual(book.parts(text, [a]), [], text);
  }
  for (const edit of [{op:'update'}, {op:'remove'}, {zh:'少油', en:'Less Oil'}]) {
    assert.deepEqual(book.parts('两份小叉休凡', [{...a, ...edit}]), []);
  }
  assert.deepEqual(book.parts('两份小叉休凡', [a]), [{alias:'叉休凡',qty:2,size:'小'}]);
  assert.deepEqual(book.parts('two small char faan', [a]), [{alias:'char faan',qty:2,size:'小'}]);
});

test('new learning filters do not invalidate, erase or prevent deletion of old shared rows', async t => {
  const d = device(), book = d.open(), requests = [];
  const remote = [{alias:'稍等一下', id:'app:0', ready:true}, {alias:'叉休凡', id:'fr:2', ready:true}];
  const channel = sync.create(book, d.storage, (body, done) => requests.push({body, done}), () => {}, words);
  t.after(channel.stop);
  channel.refresh();
  requests.shift().done(null, {version:3, rows:remote});
  assert.deepEqual(d.open().list().map(r => r.alias), ['稍等一下', '叉休凡']);
  assert.deepEqual(choices(d.open().resolve('两份小叉休凡', [])), [['fr:2',2,0]]);
  channel.learn([{alias:'稍等一下', id:'app:1', corrected:true}, {alias:'Spring roll right', id:'app:0'}]);
  assert.deepEqual(requests[0].body, {});
  requests.shift().done(null, {version:3, rows:remote});
  assert.equal(book.list()[0].id, 'app:0');
  channel.forget('稍等一下');
  const deletion = requests.shift();
  assert.deepEqual(deletion.body.changes, [{op:'forget', alias:'稍等一下', base:3}]);
  await prepareWords(deletion.body, dishIds, s => s);
  deletion.done(null, {version:4, rows:remote.slice(1)});
  assert.deepEqual(d.open().list().map(r => r.alias), ['叉休凡']);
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

test('a learned plain fries name accepts cheese without changing its size, count or platter rules', () => {
  const book = device().open();
  book.learn('薯调','app:7',true);
  book.learn('fren fry','app:7',true);
  assert.deepEqual(choices(book.resolve('三个薯调加 cheese',[])),[['app:8',3,-1]]);
  assert.deepEqual(choices(book.resolve('three small fren fry with cheese',[])),[['app:8',3,0]]);
  const large = book.resolve('两份大薯调加芝士加番茄酱',[]);
  assert.deepEqual(choices(large),[['app:8',2,1]]);
  assert.equal(large.actions[0].en,'Ketchup');
  assert.equal(order.apply(menu,[],large.actions).subtotal,13.50);
  assert.deepEqual(choices(book.resolve('三个薯调',[])),[['app:7',3,-1]]);
  for (const phrase of ['四只鸡翅配薯调加芝士','one chicken wing platter with fren fry with cheese','不要薯调加芝士']) {
    assert.equal(book.resolve(phrase,[]),null,phrase);
  }
});

test('a learned name plus a note is scoped to a single prior line unless the customer orders more', () => {
  const book = device().open();
  book.learn('知识薯条','app:8',true);
  book.learn('chiz fries','app:8',true);
  book.learn('雪毕','drink:1',true);
  const ticket = order.apply(menu, [], local.parse(menu, [], '一份春卷，小芝士薯条，雪碧').actions);
  const copy = JSON.stringify(ticket.lines);
  for (const phrase of ['知识薯条不要番茄酱','CHIZ FRIES no ketchup']) {
    const parsed = book.resolve(phrase,ticket.lines);
    assert.deepEqual(parsed.actions.map(a=>[a.op,a.target,a.qty,a.en]),[['update',1,0,'No Ketchup']]);
    const updated = order.apply(menu,ticket.lines,parsed.actions);
    assert.equal(updated.subtotal,ticket.subtotal);
    assert.equal(updated.lines[1].note,'不要番茄酱 / No Ketchup');
    assert.equal(book.resolve('知识薯条加番茄酱',updated.lines).actions.length,0);
    const both = ticket.lines.concat({...ticket.lines[1],opt:'大 Lg'});
    assert.deepEqual(book.resolve(phrase,both).unmatched,[phrase]);
  }
  assert.equal(JSON.stringify(ticket.lines),copy);
  assert.deepEqual(choices(book.resolve('知识薯条加番茄酱',[])),[['app:8',1,-1]]);
  assert.deepEqual(choices(book.resolve('再来一份小知识薯条加番茄酱',ticket.lines)),[['app:8',1,0]]);
  assert.deepEqual(choices(book.resolve('two large chiz fries with ketchup',ticket.lines)),[['app:8',2,1]]);
  assert.deepEqual(book.resolve('雪毕去冰',ticket.lines).actions.map(a=>[a.op,a.target,a.zh]),[['update',2,'去冰']]);
  for (const phrase of ['知识薯条？','chiz fries?', '取消知识薯条？']) {
    assert.deepEqual(book.resolve(phrase,ticket.lines).unmatched,[phrase]);
  }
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

test('drink corrections reuse just the short alias with the new spoken amount', () => {
  const d = device(), book = d.open();
  const phrase = '请给我两听酷可', part = book.extract(phrase);
  assert.deepEqual(part, {alias:'酷可', qty:2, size:''});
  const correction = book.action(part, 'drink:0');
  assert.equal(correction.opt, 0);
  assert.equal(correction.qty, 2);
  assert.deepEqual(book.list(), []); // Selecting a drink alone has no side effects.
  assert.equal(book.learn(part.alias, correction.id, true), true);
  assert.ok(!d.saved().includes(phrase));
  const next = d.open();
  for (const [text, qty] of [
    ['一瓶酷可',1], ['两听酷可',2], ['3罐酷可',3], ['来十二杯酷可',12],
    ['a bottle of 酷可',1], ['two cans of 酷可',2], ['three cups 酷可',3],
    ['four 瓶酷可',4], ['五 bottles of 酷可',5], ['十二罐酷可',12]
  ]) {
    assert.deepEqual(next.extract(text), {alias:'酷可', qty, size:''}, text);
    assert.deepEqual(choices(next.resolve(text, [])), [['drink:0', qty, 0]], text);
  }
  assert.deepEqual(choices(next.resolve('一份大七five，三罐酷可', [])), [['app:8', 1, 1], ['drink:0', 3, 0]]);
});

test('menu drinks anchor a list without teaching their official names or abbreviations', () => {
  const book = device().open(), drinks = menu.find(c => c.id === 'drink').items;
  assert.equal(drinks.length, 11);
  drinks.forEach(({zh,en}, i) => {
    for (const text of [zh, en]) {
      const actions = [book.action({qty:1}, 'fr:2'), book.action({qty:2}, 'drink:' + i)];
      const parts = book.parts('一份叉休凡，两杯' + text, actions);
      assert.deepEqual(parts.map(p => [p.alias,p.qty]), [['叉休凡',1],[text,2]], text);
      assert.equal(book.learnable(text, false), false, text);
    }
  });
  const rows = [book.action({qty:1}, 'fr:2'), book.action({qty:2}, 'drink:0')];
  assert.equal(book.parts('一份叉休凡，two Cokes', rows).length, 2);
  assert.deepEqual(book.parts('一份叉休凡，two Sprites', rows), []);
  assert.deepEqual(book.parts('一份叉休凡，两瓶酷可', rows), []);
  assert.equal(book.learnable('Cokes', false), false);
});

test('an unspecified drink can be selected this time without assigning a permanent flavor', () => {
  const book = device().open();
  for (const text of ['两杯柠檬水', 'two lemonades', '两罐汽水', 'two soft drinks']) {
    const part = book.extract(text);
    assert.equal(book.action(part, 'drink:8').qty, 2, text);
    assert.equal(book.learnable(part.alias, true), false, text);
    assert.equal(book.learn(part.alias, 'drink:8', true), false, text);
    assert.equal(book.resolve(text, []), null, text);
  }
});

test('the register and Worker reject units, drink instructions and joined orders as aliases', async () => {
  const book = device().open();
  for (const alias of [
    '酷可两瓶', '瓶酷可', '一听酷可', '罐酷可', '酷可杯', 'two 酷可', 'thirteen Kook',
    'a Kook', 'a bottle of Kook', 'can Kook', 'cups of Kook', 'Kook cans', 'Kook plus rice',
    '酷可少冰', '酷可去冰', '饮料', '柠檬水', 'lemonade', 'soda', '春卷可乐', '雪碧薯条',
    '鸡翅可乐虾卷', '可乐雪碧', 'Coke fries', 'wings Pepsi', 'wings Sprite rice', '水饺百事'
  ]) {
    assert.equal(book.learn(alias, 'drink:0', true), false, alias);
    const change = {op:'correct', alias, id:'drink:0', base:0};
    await assert.rejects(prepareWords({changes:[change]}, dishIds, s => s), /invalid/, alias);
  }
  for (const text of ['一瓶可乐一份春卷', '两听雪碧鸡翅', 'one Coke fries', '零瓶酷可', '100 cans of Kook']) {
    assert.equal(book.extract(text), null, text);
  }
  assert.equal(book.extract('一份水饺').alias, '水饺');
  assert.deepEqual(book.list(), []);
});

test('one correction overrides a known drink on another register until it is forgotten', async t => {
  // Exercise both sides of the sync boundary with an in-memory vocabulary.
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec('CREATE TABLE vocabulary (fingerprint TEXT PRIMARY KEY, version INTEGER UNIQUE, alias TEXT, id TEXT, ready INTEGER)');
  const sql = {exec(query, ...args) {
    const rows = db.prepare(query).all(...args);
    return {one: () => rows[0], toArray: () => rows};
  }};
  const first = device(), book = first.open(), tablet = device().open();
  const requests = [];
  const register = sync.create(book, first.storage, (body, done) => requests.push({body, done}), () => {}, words);
  t.after(register.stop);
  async function transfer() {
    const {body, done} = requests.shift();
    const changes = await prepareWords(body, dishIds, s => s);
    done(null, syncWords(sql, changes, dishIds));
    tablet.replace(syncWords(sql, [], dishIds).rows);
  }
  const part = book.extract('两罐可乐');
  assert.deepEqual(choices(local.parse(menu, [], '两罐可乐')), [['drink:0',2,0]]);
  register.learn([{...part, id:'drink:5', corrected:true}]);
  assert.deepEqual(requests[0].body, {changes:[{op:'correct', alias:'可乐', id:'drink:5', base:0}]});
  await transfer();
  assert.deepEqual(choices(tablet.resolve('三瓶可乐', [])), [['drink:5',3,0]]);
  register.forget(part.alias);
  await transfer();
  assert.equal(tablet.resolve('一瓶可乐', []), null);
});
