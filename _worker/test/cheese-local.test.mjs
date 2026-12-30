import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import local from '../../local-order.js';
import order from '../../order-engine.js';
import spoken from '../../spoken.js';

const html = readFileSync(new URL('../../index.html',import.meta.url),'utf8');
const menu = JSON.parse(html.match(/<script id="menu"[^>]*>([\s\S]+?)<\/script>/)[1]);
const fries = menu.find(c => c.id === 'app').items[8];

function actions(text) {
  const parsed = local.parse(menu,[],text);
  assert.equal(parsed.text,text);
  assert.deepEqual(parsed.unmatched,[],text);
  assert.deepEqual(local.parse(menu,[],spoken.normalize(text)).actions,parsed.actions,text);
  return parsed.actions;
}

test('standalone cheese fries requests resolve locally without assuming a size', () => {
  for (const [text,qty] of [
    ['cheese fries',1], ['a cheese fry',1], ['cheese fries please',1], ['Cheese fries, please.',1],
    ['I want three cheese fries',3], ['Can I get cheese fries',1], ['Can I get cheese fries?',1],
    ['Could I have two orders of cheese fries, please?',2], ['an order of cheese fries',1]
  ]) {
    const rows = actions(text);
    assert.deepEqual(rows.map(a => [a.id,a.qty,a.opt]),[['app:8',qty,-1]],text);
    assert.throws(() => order.apply(menu,[],rows),/规格/,text);
  }
});

test('the size may precede or follow the order unit and keeps the menu price', () => {
  for (const [text,qty,opt] of [
    ['a large order of cheese fries',1,1], ['one order of small cheese fries',1,0],
    ['I would like a small order of cheese fries please.',1,0],
    ['Can I get two large orders of cheese fries?',2,1],
    ['I want 3 orders of large cheese fries',3,1],
    ['Please give me a small order of fries with cheese',1,0],
    ['a large order of cheese fry',1,1], ['Can I get two cheese fries small?',2,0]
  ]) {
    const rows = actions(text);
    assert.deepEqual(rows.map(a=>[a.id,a.qty,a.opt]),[['app:8',qty,opt]],text);
    assert.equal(order.apply(menu,[],rows).subtotal,qty*fries.o[opt].p,text);
  }
});

test('cheese fries keep bilingual notes, split portions, and other dishes separate', () => {
  for (const text of ['three large cheese fries with ketchup',
    'Can I get three large orders of cheese fries with ketchup, please?',
    'I want three large cheese fries with ketchup']) {
    assert.deepEqual(actions(text).map(a => [a.id,a.qty,a.opt,a.zh,a.en]),
      [['app:8',3,1,'番茄酱','Ketchup']],text);
  }
  const rows = actions('I want two small orders of cheese fries, one with no salt, one with ketchup on the side, and a Sprite');
  assert.deepEqual(rows.map(a=>[a.id,a.qty,a.opt,a.en]),[
    ['app:8',1,0,'No Salt'], ['app:8',1,0,'Ketchup on the Side'], ['drink:1',1,0,'']
  ]);
});

test('a request wrapper never promotes a side or an unrelated dish to cheese fries', () => {
  for (const [text,id,opt] of [
    ['Kids Chicken Wings with cheese fries','kids:0',2],
    ['one order of chicken wings with fries','platter:0',2],
    ['one cheese steak','steak:2',0], ['one large French fries','app:7',1]
  ]) {
    assert.deepEqual(actions(text).map(a=>[a.id,a.qty,a.opt]),[[id,1,opt]],text);
  }
  for (const text of ['one order of chicken wings with cheese fries','I want a burger with cheese fries',
    'fries with cheese steak','Can I get cheese fries with a steak','I do not want cheese fries',
    'Can I get two three cheese fries','I want zero cheese fries','I want a large order of small cheese fries',
    'Do you have cheese fries?','I want orders of cheese fries','I want three spring rolls']) {
    const proposal = local.parse(menu,[],text);
    assert.deepEqual(proposal.actions,[],text);
    assert.ok(proposal.unmatched.length,text);
  }
});

test('a stored exact correction retains its existing precedence with a request prefix', () => {
  const dictionary = {
    rows:[{alias:'cheese fries', id:'app:7'}],
    item:() => menu.find(c=>c.id==='app').items[7],
    matched:false
  };
  const result = local.parse(menu,[],'I want two large orders of cheese fries',dictionary);
  assert.equal(dictionary.matched,true);
  assert.deepEqual(result.actions.map(a=>[a.id,a.qty,a.opt]),[['app:7',2,1]]);
});
