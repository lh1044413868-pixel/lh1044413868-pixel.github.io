import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import context from '../../voice-context.js';
import names from '../../voice-names.js';
import local from '../../local-order.js';
import words from '../../words.js';

const read = name => readFileSync(new URL('../../' + name,import.meta.url),'utf8');
const menu = JSON.parse(read('index.html').match(/<script id="menu"[^>]*>([\s\S]+?)<\/script>/)[1]);
const matcher = names.create(menu,words.create(menu,local,null,{cloud:true})).matcher;
const part = text => ({text,role:'customer',turn:0,chatter:false,uncertain:false,hints:matcher.hints(text)});
const groups = (...texts) => context.groups(texts.map(part));

test('regional styles require independent agreement on both sides, with no fixed protein', () => {
  for (const [first,last,group] of [
    ['garlic chicken','Kung Pao','ck'],['Beef curry','hot spicy beef','beef'],
    ['辣虾','Shrimp curry','sea'],['鱼香虾','garlic shrimp','sea'],['芥兰牛','咖喱牛','beef']
  ]) {
    assert.deepEqual(groups(first,'two Hunan','Szechuan',last),['',group,group,''],first);
    assert.deepEqual(groups(last,'四川','湖南',first),['',group,group,''],first);
  }
  assert.deepEqual(groups('hot spicy beef','Beef curry','Hunan','shrimp broccoli'),['','','','']);
  assert.deepEqual(groups('Garlic chicken','Hunan','shrimp curry'),['','','']);
  assert.deepEqual(groups('Garlic chicken','Hunan','hunan chicken combo'),['','','']);
  assert.deepEqual(groups('Hunan','Chicken curry','Garlic chicken'),['','','']);
  assert.deepEqual(groups('Moo Goo','General Tso','sweet and sour','Bourbon'),['','ck','ck','']);
  assert.deepEqual(groups('Shrimp curry','General Tso','Garlic shrimp'),['','','']);
});

test('explicit drink names support a run of colours but a colour cannot anchor another', () => {
  assert.deepEqual(groups('Pepsi','Iced tea','two pink','blue','yellow','Punch','Wonton'),
    ['','','drink','drink','drink','drink','']);
  assert.deepEqual(groups('雪碧','两杯蓝色','Pepsi'),['','drink','']);
  assert.deepEqual(groups('Pink','Blue','Yellow','Punch'),['','','','']);
  assert.deepEqual(groups('Iced tea','blue','pink'),['','','']);
  assert.deepEqual(groups('sprite','Pepsi','blue or pink','diet coke'),['','','','']);
});

test('the same clipped dish follows a soup, fried rice or lo mein series', () => {
  assert.deepEqual(groups('Shrimp fried rice','two chicken rice','beef rice','vegetable fried rice'),
    ['','fr','fr','']);
  assert.deepEqual(groups('蛋花汤','两份鸡面','虾饭汤'),['','soup','']);
  assert.deepEqual(groups('Veggie soup','Shrimp noodle','Chicken noodle','Hot and sour','Seafood'),
    ['','soup','soup','','soup']);
  assert.deepEqual(groups('veg lo mein','pork lo mein','chicken noodles'),['','','lm']);
  assert.deepEqual(groups('Chicken noodle','House lo mein'),['','']);
  assert.deepEqual(groups('Beef lo mein','Chicken noodle','Wonton soup'),['','','']);
  assert.deepEqual(groups('House soup','Chicken rice','Veg fried rice'),['','','']);
  assert.deepEqual(groups('House soup','Chicken broth','Wonton soup'),['','','']);
  assert.deepEqual(groups('Egg drop','Wonton','Steamed dumplings','broccoli','fried rice','lo mein'),['','','','','','']);
});

test('a change of role or turn, an uncertain clause or a non-order breaks the context', () => {
  const base = ['Curry chicken','Hunan','garlic chicken'].map(part);
  assert.deepEqual(context.groups(base),['','ck','']);
  for (const change of [
    {turn:1},{turn:undefined},{turn:'0'},{role:'staff'},{role:'unknown'},{role:'background'},
    {role:''},{uncertain:true},{chatter:true},{stale:true},{hints:[]},{text:''}
  ]) {
    for(let i=0;i<3;i++) {
      const parts = base.map((p,n)=>n===i?{...p,...change}:p);
      assert.deepEqual(context.groups(parts),['','',''],JSON.stringify(change));
    }
  }
  for (const text of ['Chicken curry?','不要咖喱鸡','no chicken curry','can I get chicken curry?',
    'Chicken curry combo','cancel garlic chicken','I am allergic to chicken']) {
    assert.deepEqual(context.groups([{...base[0],text},base[1],base[2]]),['','',''],text);
  }
  for (const text of ['取消湖南','Szechuan?','Hunan？','Hunan or Szechuan','Hunan combo','Hunan two',
    '2.5 hunan','10 12 Hunan','call 12345','我对虾过敏']) {
    assert.deepEqual(context.groups([base[0],{...base[1],text},base[2]]),['','',''],text);
  }
  assert.deepEqual(context.groups([base[0],null,base[1],base[2]]),['','','','']);
  assert.deepEqual(context.groups([base[0],{...base[1],hints:['ck:4','ck:5']},base[2]]),['','','']);
});

test('browser and worker expose the same category-only API, without writing back to parts', () => {
  const browser = {window:{}};
  runInNewContext(read('voice-context.js'),browser);
  const parts = ['Beef lo mein','Shrimp noodles','Vegetable lo mein'].map(part)
    .map(p=>Object.freeze({...p,role:'',turn:undefined,hints:Object.freeze(p.hints)}));
  const actual = browser.window.WcwContext.groups(Object.freeze(parts));
  assert.deepEqual(Array.from(actual),['','lm','']);
  assert.deepEqual(context.groups(parts),Array.from(actual));
  assert.deepEqual(context.groups(null),[]);
});
