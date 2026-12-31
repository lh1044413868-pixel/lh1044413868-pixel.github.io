import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import mixed from '../../fuzzy-mixed.js';
import catalog from '../../voice-catalog.js';

const read = file => readFileSync(new URL('../../' + file, import.meta.url),'utf8');
const menu = JSON.parse(read('index.html').match(/<script id="menu"[^>]*>([\s\S]+?)<\/script>/)[1]);
const index = catalog.create(menu);

function choices(text) {
  const list = mixed.variants(text);
  assert.ok(list.length && list.length <= 6,text);
  assert.equal(new Set(list).size,list.length,text);
  assert.ok(list.every(x=>typeof x==='string'),text);
  return list.flatMap(name=>{
    const hit=index.lookup(name,true);
    return hit ? Object.values(hit.choices.actions) : [];
  });
}

test('a single mixed dish supplies Chinese and English search names, even without spaces', () => {
  for(const [text,zh,en] of [
    ['芝士 fries','芝士薯条','cheese fries'],['起司Fry','芝士薯条','cheese fries'],
    ['CHEESE 薯條','芝士薯条','cheese fries'],['chicken 芥兰','芥兰鸡','chicken broccoli'],
    ['鸡 with Broccoli','芥兰鸡','chicken broccoli'],['chicken 炒饭','鸡炒饭','chicken fried rice'],
    ['虾 fried rice','虾炒饭','shrimp fried rice'],['SHRIMP捞面','虾捞面','shrimp lo mein'],
    ['提拉雅ki baby shrimp','小虾串','teriyaki baby shrimp'],['特力雅奇 jumbo 虾','大虾串','teriyaki jumbo shrimp'],
    ['beef 芥蓝','芥兰牛','beef broccoli'],['黄 lemonade','黄色柠檬水','yellow lemonade']
  ]) assert.deepEqual(mixed.variants(text),[zh,en],text);
});

test('mixed rice, noodles and egg dishes use the same item IDs as the menu', () => {
  for(const group of menu.filter(c=>['fr','lm','mf','cm','efy','ygm'].includes(c.id))) {
    const zh = {fr:'炒饭',lm:'捞面',mf:'米粉',cm:'炒面',efy:'芙蓉蛋',ygm:'酱汁面'}[group.id];
    const en = {fr:'fried rice',lm:'lo mein',mf:'mei fun',cm:'chow mein',efy:'egg foo young',ygm:'yat gaw mein'}[group.id];
    for(const [i,dish] of group.items.entries()) {
      const id = group.id + ':' + i;
      const latin = dish.en.slice(0,-en.length);
      const han = dish.zh.slice(0,-zh.length);
      for(const text of [latin + zh,han + ' ' + en]) {
        assert.ok(choices(text).some(a=>a.id===id),text+' -> '+id);
      }
    }
  }
});

test('alternatives retain every matching category and any spoken meal type', () => {
  const options=choices('chicken 芥兰');
  for(const id of ['combo:0','meal:0','ck:0']) assert.ok(options.some(a=>a.id===id),id);
  for(const [text,id,opt] of [
    ['芥蓝 chicken Meal Box','meal:0',0],['虾 lo mein combo','combo:9',0],
    ['chicken 捞面 lunch','combo:9',1],['虾 lo mein 午餐','combo:16',0],
    ['拼盘提拉雅ki Chicken','platter:15',-1],['单点芥兰chicken','ck:0',-1],
    ['cheese 薯条','app:8',-1],['提拉雅ki baby shrimp','app:9',0]
  ]) assert.ok(choices(text).every(a=>a.id===id && a.opt===opt) && choices(text).length,text);
});

test('another dish, quantity, correction, allergy, size or seasoning cannot be silently dropped', () => {
  for(const text of [
    '不要 Chicken 炒饭','no 芝士 fries','没有虾 fried rice','虾 fried rice allergy','chicken芥兰不加盐',
    '虾fried rice extra ketchup','芝士fries加番茄酱','虾fried rice，芝士 fries','虾fried rice\n鸡lo mein',
    'chicken fried 大虾串','鸡翅 and fries','chicken with 炒饭','鸡翅配虾fried rice','cheese 薯条 鸡翅',
    '宫保 chicken 改大的','chicken 炒饭改虾','把虾fried rice去掉','另放虾 fried rice','一份芝士fries',
    'two shrimp 捞面','chicken 炒饭三份','2个鸡fried rice','-2牛lo mein','鸡lo mein大份',
    'fried大虾串','虾 fried rice?','薯条','chicken fried rice','unknown','constructor','',null,{},'牛'.repeat(1000)
  ]) assert.deepEqual(mixed.variants(text),[],String(text).slice(0,65));
});

test('browser script exposes only the candidate helper and needs no registry or network', () => {
  const window = {};
  runInNewContext(read('fuzzy-mixed.js'),{window});
  assert.deepEqual(Object.keys(window),['WcwFuzzyMixed']);
  assert.deepEqual(Array.from(window.WcwFuzzyMixed.variants('鸡lo main')),['鸡捞面','chicken lo mein']);
});
