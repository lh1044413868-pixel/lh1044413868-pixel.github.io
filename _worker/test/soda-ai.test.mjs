import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { understand } from '../ai.mjs';
import order from '../../order-engine.js';

const html = readFileSync(new URL('../../index.html',import.meta.url),'utf8');
const menu = JSON.parse(html.match(/<script id="menu"[^>]*>([\s\S]+?)<\/script>/)[1]);
const drinks = menu.find(c=>c.id==='drink').items;
function add(id,source,qty=1) {
  return {op:'add',target:-1,id,opt:0,spoken:'',qty,source,zh:'',en:''};
}
function simulated(t) {
  const provider = {calls:[],actions:[]};
  t.mock.method(globalThis,'fetch',async (url,{body})=>{
    provider.calls.push(body);
    if (url.endsWith('/audio/transcriptions')) return Response.json({text:'两瓶汽水'});
    const text = JSON.stringify({actions:provider.actions,unmatched:[]});
    return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text}]}]});
  });
  return provider;
}
function parse(text,lines=[]) { return understand({key:'mock',menu,text,lines}); }

test('ordinary transcription hints include five named sodas and keep the 20 menu terms', async t => {
  const provider = simulated(t);
  const audio = new File(['mock'],'voice.wav',{type:'audio/wav'});
  const result = await understand({key:'mock',menu,audio});
  assert.equal(provider.calls.length,1);
  const form = provider.calls[0];
  assert.equal(form.get('model'),'gpt-transcribe');
  assert.equal(form.getAll('keywords[]').length,20);
  for (const name of ['汽水','soda','Coke','Sprite','Mountain Dew','Canada Dry','Pepsi','Diet','Zero']) {
    assert.ok(form.get('prompt').includes(name),name);
  }
  assert.deepEqual(result,{text:'两瓶汽水',actions:[],unmatched:['两瓶汽水']});
});

test('unspecified soda keeps its original quantity and notes for review without guessing a brand', async t => {
  const provider = simulated(t);
  provider.actions = [add('drink:0','汽水')];
  for (const text of ['汽水','一瓶汽水','两罐汽水去冰','one soda','two sodas','3 soft drinks','a soda no ice']) {
    assert.deepEqual(await parse(text),{text,actions:[],unmatched:[text]},text);
  }
  assert.equal(provider.calls.length,0);
});

test('a brand, including plural or bilingual variants, retains the original menu price', async t => {
  const provider = simulated(t);
  for (const [n,text,qty] of [
    [0,'Coca-Cola',1],[0,'two Cokes',2],[0,'一罐可口可樂汽水',1],
    [1,'一瓶雪碧汽水',1],[1,'Two Sprite sodas',2],[1,'一杯 Sprite',1],
    [2,'激浪汽水',1],[2,'Two Mtn. Dews',2],[2,'Mountain Dew',1],
    [4,'加拿大干姜汽水',1],[4,'乾薑汽水',1],[4,'姜汁汽水',1],[4,'two Ginger Ales',2],[4,'Canada Dry',1],
    [5,'一瓶百事可乐',1],[5,'Pepsi Cola',1],[5,'Pepsi-Cola bottle',1],[5,'两瓶百事',2]
  ]) {
    provider.actions = [add('drink:'+n,text,qty)];
    const result = await parse(text);
    assert.deepEqual(result.unmatched,[],text);
    const receipt = order.apply(menu,[],result.actions);
    assert.deepEqual(receipt.lines.map(l=>[l.en,l.n]),[[drinks[n].en,qty]],text);
    assert.equal(receipt.subtotal,drinks[n].o[0].p * qty,text);
  }
});

test('a truncated quote cannot turn an unsupported variant or another brand into a menu drink', async t => {
  const provider = simulated(t);
  for (const [text,source,n] of [
    ['两瓶百事可乐','可乐',0],['Pepsi Cola','Cola',0],['一罐百事可樂',undefined,0],
    ['one Sprite','Sprite',2],['Coca Cola','Coca Cola',5],['Mtn Dew','Mtn Dew',1],
    ['two cans of soda water','water',3],['one club soda','soda',4],['一杯苏打水','水',3],
    ['干姜汽水','水',3],['Ginger Ale','Ginger Ale',3],['水饺','水',3],['watermelon','water',3],
    ['one Diet Coke','Coke',0],['雪碧无糖','雪碧',1],['Mountain Dew Zero Sugar','Mountain Dew',2],
    ['一瓶无糖百事可乐','百事可乐',5],['一罐零度激浪汽水','激浪汽水',2],['Diet Canada Dry','Canada Dry',4],
    ['Sugar-free Pepsi','Pepsi',5],['a cherry Coke','Coke',0],['Ginger Beer','Ginger Beer',4],
    ['Coke or Sprite','Coke',0],['可乐还是百事','百事',5],['一杯橘子汽水','汽水',2]
  ]) {
    provider.actions = [add('drink:'+n,source)];
    const result = await parse(text);
    assert.deepEqual(result.actions,[],text);
    assert.ok(result.unmatched.length,text);
  }
});

test('mixed language orders keep valid food, drinks and ice even if the model invents a soda', async t => {
  const provider = simulated(t);
  const text = '一份春卷，two sodas，one Diet Coke and one Sprite no ice，再来一瓶可乐。';
  provider.actions = [add('app:0','一份春卷'),add('drink:4','two sodas',2),add('drink:0','Diet Coke'),
    {...add('drink:1','one Sprite'),zh:'去冰',en:'No ice'},add('drink:0','一瓶可乐')];
  const result = await parse(text);
  assert.deepEqual(result.actions.map(a=>[a.id,a.qty,a.zh]),[['app:0',1,''],['drink:1',1,'去冰'],['drink:0',1,'']]);
  assert.ok(result.unmatched.includes('two sodas'));
  assert.match(result.unmatched.join(' '),/菜单没有/);
  provider.actions = [add('app:0','一份春卷')];
  const omitted = await parse('一份春卷，两瓶汽水。');
  assert.deepEqual(omitted.actions.map(a=>a.id),['app:0']);
  assert.deepEqual(omitted.unmatched,['两瓶汽水']);
});

test('adjacent requests and repeated brand names retain only the supported drinks', async t => {
  const provider = simulated(t);
  for (const [text,first,second] of [
    ['一瓶无糖可乐一瓶雪碧',add('drink:0','可乐'),add('drink:1','一瓶雪碧')],
    ['Coke Zero and one Coke',add('drink:0','Coke'),add('drink:0','one Coke')],
    ['a soda-water, a plain water',add('drink:3','soda-water'),add('drink:3','plain water')]
  ]) {
    provider.actions = [first,second];
    const result = await parse(text);
    assert.deepEqual(result.actions.map(a=>a.id),[second.id],text);
    assert.ok(result.unmatched.length,text);
  }
  for (const [text,actions] of [
    ['两瓶百事可乐一罐可乐',[add('drink:5','两瓶百事可乐',2),add('drink:0','一罐可乐')]],
    ['一罐干姜汽水一瓶水',[add('drink:4','干姜汽水'),add('drink:3','一瓶水')]],
    ['Pepsi and Cola',[add('drink:5','Pepsi'),add('drink:0','Cola')]],
    ['two sodas, one Coke and one Sprite',[add('drink:0','one Coke'),add('drink:1','one Sprite')]]
  ]) {
    provider.actions = actions;
    const result = await parse(text);
    assert.deepEqual(result.actions.map(a=>[a.id,a.qty]),actions.map(a=>[a.id,a.qty]),text);
    assert.deepEqual(result.unmatched,[],text);
  }
  provider.actions = [add('drink:0','一瓶可乐')];
  const extra = await parse('一瓶可乐再来两罐汽水');
  assert.deepEqual(extra.unmatched,['两罐汽水']);
});

test('an ambiguous or unsupported replacement does not remove or convert an existing beverage', async t => {
  const provider = simulated(t);
  const original = order.apply(menu,[],[add('drink:1','Sprite')]).lines;
  for (const text of ['雪碧换成一瓶汽水','雪碧换成无糖可乐']) {
    for (const op of ['update','remove']) {
      provider.actions = [{...add(op==='update' ? 'drink:0' : '',text),op,target:0,qty:0}];
      const result = await parse(text,original);
      assert.deepEqual(result.actions,[]);
      assert.ok(result.unmatched.length);
    }
  }
  provider.actions = [{...add('drink:0','雪碧换成可乐'),op:'update',target:0,qty:0}];
  const changed = await parse('雪碧换成可乐',original);
  assert.deepEqual(changed.actions.map(a=>[a.op,a.target,a.id]),[['update',0,'drink:0']]);
});
