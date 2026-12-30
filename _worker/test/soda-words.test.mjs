import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import words from '../../words.js';
import local from '../../local-order.js';
import sync from '../../word-sync.js';
import { prepareWords } from '../words.mjs';

const source = name => readFileSync(new URL('../../' + name, import.meta.url), 'utf8');
const menu = JSON.parse(source('index.html').match(/<script id="menu"[^>]*>([\s\S]+?)<\/script>/)[1]);
const ids = new Set(menu.flatMap(c => c.items.map((_, i) => c.id + ':' + i)));

function register(dictionary = words, parser = local) {
  const data = new Map();
  const storage = {
    getItem: k => data.get(k) ?? null,
    setItem: (k,v) => data.set(k,v),
    removeItem: k => data.delete(k)
  };
  const open = () => dictionary.create(menu, parser, storage);
  return {book:open(), open, storage};
}

test('a generic soda can be chosen per order but never taught as the selected brand', () => {
  const {book} = register();
  for (const text of ['两罐汽水', '两瓶汽水儿', '两杯碳酸飲料', '两瓶冰镇汽水', '两罐少冰的汽水',
    '汽水两个', '汽水两瓶去冰', '两瓶汽水少放冰块', 'two soft-drinks', 'two cans of soda pop', 'two soda pops', '2 cold sodas',
    'two sodas no ice', 'two soft drinks with less ice']) {
    const part = book.extract(text);
    assert.equal(part?.qty, 2, text);
    assert.equal(book.action(part, 'drink:5').qty, 2);
    assert.equal(book.learnable(part.alias, true), false, text);
    assert.equal(book.learn(part.alias, 'drink:5', true), false, text);
    assert.equal(book.resolve(text, []), null, text);
  }
  assert.deepEqual(book.list(), []);
});

test('new learning stays guarded if the cached local parser does not export soda()', () => {
  const parser = {...local};
  delete parser.soda;
  const window = {WcwLocal:parser};
  runInNewContext(source('words.js'), {window});
  const {book} = register(window.WcwWords, parser);
  for (const alias of [
    '汽水', '汽水兒', '气水', '碳酸饮料', '碳酸飲料', '软饮料', '軟飲', '苏打水', '气泡水',
    '普通汽水', '汽水少冰', '去冰汽水', '无糖汽水', '常温碳酸饮料', '冰的汽水儿', '橙味汽水',
    '汽水两个', '再帮我汽水', '还要碳酸饮料',
    'soda', 'SODAS', 'Soft drinks', 'Soft-Drink', 'softdrink', 'soda-pop', 'Soda Pops', 'sodapop',
    'pop', 'pops', 'cold soda', 'another soda', 'regular soda', 'diet soda', 'soft drink light ice',
    'fountain soda', 'carbonated drinks', 'fizzy drink', 'sugar-free soda', 'soda water', 'orange soda'
  ]) {
    assert.equal(book.learn(alias, 'drink:0', false), false, alias);
    assert.equal(book.learn(alias, 'drink:0', false), false, alias);
    assert.equal(book.learn(alias, 'drink:1', true), false, alias);
  }
  assert.equal(book.list().length, 0);
});

test('brands still anchor a list, and one correction of an actual nickname still works', () => {
  const {book,open} = register();
  for (const [name,id] of [['激浪汽水','drink:2'], ['姜汁汽水','drink:4'], ['Coke soda','drink:0'],
    ['雪碧汽水','drink:1'], ['Pepsi soft drink','drink:5']]) {
    const actions = [book.action({qty:1},'fr:2'),book.action({qty:2},id)];
    const parts = book.parts('一份叉休凡，两瓶' + name, actions);
    assert.equal(parts[1]?.alias, name, name);
    assert.equal(book.learnable(name, false), false, name);
    assert.equal(book.learnable(name, true), true, name);
  }
  for (const alias of ['Popcorn Chicken','Chicken Pop','Soda Crackers','苏打饼干','酷可']) {
    assert.equal(book.learnable(alias, true), true, alias);
  }
  assert.equal(book.learn('酷可', 'drink:0', true), true);
  const [next] = open().resolve('三罐酷可', []).actions;
  assert.deepEqual([next.id,next.qty], ['drink:0',3]);
});

test('old generic mappings still sync and can be deleted without supplying a brand', async t => {
  const {book,storage,open} = register(), requests = [];
  const channel = sync.create(book,storage,(body,done) => requests.push({body,done}), () => {}, words);
  t.after(channel.stop);
  const rows = ['soda pop','碳酸饮料','cold soda','酷可'].map(alias => ({alias,id:'drink:0',ready:true}));
  channel.refresh();
  requests.shift().done(null, {version:4, rows});
  const reloaded = open();
  assert.deepEqual(reloaded.list().map(r => r.alias), rows.map(r => r.alias));
  for (const text of ['two soda pops','two soda pop','一罐碳酸饮料','cold soda']) {
    assert.equal(reloaded.resolve(text, []), null, text);
  }
  const mixed = reloaded.resolve('一罐酷可，碳酸饮料', []);
  assert.equal(mixed.actions.length,1);
  assert.deepEqual(mixed.unmatched,['碳酸饮料']);
  channel.forget('soda pop');
  const deletion = requests.shift();
  assert.deepEqual(deletion.body.changes, [{op:'forget',alias:'soda pop',base:4}]);
  await prepareWords(deletion.body, ids, s => s);
  deletion.done(null, {version:5, rows:rows.slice(1)});
  assert.deepEqual(open().list().map(r => r.alias),rows.slice(1).map(r => r.alias));
  assert.equal(open().resolve('一罐酷可', []).actions[0].id,'drink:0');
  channel.learn([{alias:'soda pop', id:'drink:1', corrected:true}, {alias:'春娟', id:'app:0', corrected:true}]);
  const update = requests.shift();
  assert.deepEqual(update.body.changes,[{op:'correct',alias:'春娟',id:'app:0',base:5}]);
  update.done(null,{version:6,rows:[{alias:'春娟',id:'app:0',ready:true},...rows.slice(1)]});
  assert.equal(open().resolve('两份春娟', []).actions[0].qty,2);
});
