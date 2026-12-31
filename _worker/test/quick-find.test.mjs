import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import find from '../../quick-find.js';
import local from '../../local-order.js';
import words from '../../words.js';
import names from '../../voice-names.js';
import soda from '../../voice-soda.js';

const read = file => readFileSync(new URL(file, import.meta.url), 'utf8');
const menu = JSON.parse(read('../../index.html').match(/<script id="menu"[^>]*>([\s\S]*?)<\/script>/)[1]);
const samples = JSON.parse(read('./short-names.json'));
const {ids} = find.create(menu);

test('menu search preserves every printed name and all bilingual voice examples', () => {
  const saved = JSON.stringify(menu);
  menu.forEach(c => c.items.forEach((dish,i) => {
    const id = c.id + ':' + i;
    for (const q of [dish.zh,dish.en,...samples[id]]) {
      const found = ids(q);
      assert.ok(found.includes(id),q + ' should include ' + id);
      assert.equal(new Set(found).size,found.length,q);
      assert.ok(found.every(value => Object.hasOwn(samples,value)),q);
    }
  }));
  assert.equal(JSON.stringify(menu),saved);
});

test('a short dish name can lead to every applicable category or an explicit section', () => {
  for (const text of ['chicken broc','芥蓝鸡','西兰花鸡','chikcen broc','鸡芥兰','芥鸡']) {
    assert.deepEqual(ids(text).sort(),['ck:0','combo:0','meal:0'],text);
  }
  assert.deepEqual(ids('鸡捞').sort(),['combo:9','lm:3','meal:2']);
  assert.equal(ids('鸡捞')[0],'lm:3');
  assert.equal(ids('鸡捞面')[0],'lm:3');
  for (const [text,id] of [
    ['午餐芥蓝鸡','combo:0'],['chicken broc combo','combo:0'],['芥兰鸡单点','ck:0'],
    ['芥蓝鸡盒饭','meal:0'],['饭盒鸡捞','meal:2'],['Chicken Broc Meal Box','meal:0'],
    ['鸡串拼盘','platter:15'],['小吃鸡串','app:11'],['platter chicken wings','platter:0'],
    ['chicken lo mein lunch','combo:9'],['虾捞套餐','combo:9'],['虾捞午餐','combo:16'],
    ['shrimp lo mein lunch','combo:16'],['shrimp egg foo young lunch','combo:17']
  ]) assert.deepEqual(ids(text),[id],text);
  assert.deepEqual(ids('chicken lo mein combo'),[]);
  assert.deepEqual(ids('pork egg foo young combo'),[]);
  assert.equal(ids('套餐').length,16);
  assert.equal(ids('午餐').length,18);
  assert.equal(ids('盒饭').length,3);
  assert.equal(ids('拼盘').length,16);
});

test('spelling slips and speech aliases rank the intended dish first', () => {
  for (const [text,id] of [
    ['七five','app:8'],['分 FIVE','app:7'],['Cheese Fry','app:8'],['chesse fries','app:8'],
    ['frise','app:7'],['芝薯条','app:8'],['Baby Shrimp','app:9'],['bby shrmp','app:9'],
    ['小虾串','app:9'],['chickn broc lunch','combo:0'],['Egg drop','soup:1'],['馄饨汤','soup:0']
  ]) assert.equal(ids(text)[0],id,text);
  assert.deepEqual(ids('Tayaki'),['app:9','app:10','platter:15']);
  assert.deepEqual(ids('分five'),['app:7']);
  assert.deepEqual(ids('七 Five'),['app:8']);
});

test('generic soda lists only the store brands and short keywords avoid unrelated items', () => {
  for (const q of ['汽水','soda','soft drinks']) assert.deepEqual(ids(q),soda.ids);
  assert.deepEqual(ids('可乐'),['drink:0']);
  assert.deepEqual(ids('tea'),['drink:6']);
  assert.ok(!ids('ice').some(id => id.startsWith('fr:')));
  for (const q of ['Diet Coke','pepsi zero',null,[],0,'',' \t ','?!','XXYZZ','x'.repeat(500)]) {
    assert.deepEqual(ids(q),[],String(q));
  }
});

test('search reflects confirmed corrections immediately and never writes to storage', () => {
  let value = null, writes = 0;
  const storage = {
    getItem() { return value; },
    setItem(k,v) { writes++; value = v; },
    removeItem() { writes++; value = null; }
  };
  const book = words.create(menu,local,storage);
  const search = find.create(menu,book,names.create(menu,book));
  const previous = search.ids('chicken broc');
  assert.equal(writes,0);
  book.replace([{id:'ck:0',alias:'chicken broc',ready:false}]);
  assert.deepEqual(search.ids('chicken broc'),previous);
  assert.equal(book.learn('chicken broc','ck:0',true),true);
  const result = search.ids('Chicken BROC');
  assert.equal(result[0],'ck:0');
  assert.equal(result.length,previous.length);
  assert.equal(book.forget('chicken broc'),true);
  assert.deepEqual(search.ids('chicken broc'),previous);
  assert.equal(writes,3);
});

test('the browser export uses existing register helpers without a network or storage API', () => {
  const window = {WcwLocal:local,WcwSoda:soda,WcwWords:words,WcwNames:names};
  runInNewContext(read('../../quick-find.js'),{window});
  assert.equal(window.WcwFind.create(menu).ids('baby shrimp')[0],'app:9');
});
