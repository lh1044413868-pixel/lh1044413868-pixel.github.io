import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import soda from '../../voice-soda.js';
import voice from '../../voice-queue.js';
import local from '../../local-order.js';
import dialogue from '../../voice-dialogue.js';
import focus from '../../voice-focus.js';
import order from '../../order-engine.js';
import repeat from '../../voice-repeat.js';

const html = readFileSync(new URL('../../index.html',import.meta.url),'utf8');
const menu = JSON.parse(html.match(/<script id="menu"[^>]*>([\s\S]+?)<\/script>/)[1]);

function session(original = [], catalog = menu) {
  const uploads = [];
  const q = voice.create({
    original, menu:catalog, soda, split:dialogue.split, repeat:repeat.check,
    transcribe(blob,name,cb,phone) { uploads.push({blob,name,cb,phone}); },
    onChange() {},
    parse(text,c,localOnly,done) {
      const proposal = dialogue.parse(catalog,c,text) || focus.parse(catalog,c.lines,c.focus,text,c.blocked) ||
        local.parse(catalog,c.lines,text);
      done(null,proposal);
    }
  });
  function record(text) {
    q.audio(new Blob(['wav']),'order.wav',true);
    if (text) uploads.at(-1).cb(null,{text});
  }
  const say = (...texts) => texts.forEach(text=>q.text(text,true));
  const bill = ()=>order.apply(catalog,original,q.state().actions);
  const check = ()=>q.state().actions.map(a=>[a.id,a.qty,a.zh]);
  return {q,uploads,record,say,bill,check};
}
test('five real brands only, prices always from this register, no product for an unresolved request',()=>{
  const changed = structuredClone(menu);
  changed.find(c=>c.id==='drink').items[1].o[0].p=3.25;
  const {q,say,bill}=session([],changed);
  say('two cans of soda, no ice');
  assert.deepEqual(q.state().actions,[]);
  const [row]=q.state().sodas;
  assert.equal(row.qty,2);
  assert.equal(row.zh,'去冰');
  assert.equal('id' in row,false);
  assert.equal('price' in row,false);
  for (const id of ['drink:3','drink:6','drink:9','wings:0','drink:99','drink:-2']) q.chooseSoda(row.key,id);
  assert.equal(q.state().sodas.length,1);
  q.chooseSoda(row.key,'drink:1');
  q.chooseSoda(row.key,'drink:0');
  assert.equal(q.state().sodas.length,0);
  assert.equal(bill().subtotal,6.5);
  assert.equal(bill().lines[0].note,'去冰 / No Ice');
});
test('specifying a brand after a pause, retry or checkpoint keeps quantities and ice',()=>{
  const {q,uploads,record,check,bill}=session();
  record('五只鸡翅');
  record();
  record('雪碧');
  uploads[1].cb('network');
  assert.equal(q.state().busy,true);
  const id=q.state().errors[0].id;
  q.retry(id);
  assert.equal(uploads[3].blob,uploads[1].blob);
  uploads[3].cb(null,{text:'两瓶汽水去冰'});
  uploads[1].cb(null,{text:'可乐'});
  assert.deepEqual(check(),[['wings:0',5,''],['drink:1',2,'去冰']]);
  assert.equal(q.state().sodas.length,0);
  assert.equal(bill().subtotal,13);
  record('再来两瓶汽水');
  const s=q.state();
  assert.equal(q.adopt(s.actions,s.focusKey,s.unknown,s.repeats,s.blocked),true);
  record('少冰');
  record('两瓶都是雪碧');
  assert.deepEqual(check()[2],['drink:1',2,'少冰']);
});
test('generic and branded bilingual read-backs do not double a phone order',()=>{
  const {q,uploads,record,say,check}=session();
  record();
  record('雪碧');
  assert.equal(q.state().actions.length,0);
  const turns=[{role:'customer',text:'Two sodas.'},{role:'staff',text:'两瓶汽水，对吧？'}];
  uploads[0].cb(null,{text:'Two sodas. 两瓶汽水，对吧？',turns});
  say('Two Sprites.');
  assert.deepEqual(check(),[['drink:1',2,'']]);
  assert.equal(q.state().sodas.length,0);
  assert.equal(q.state().repeats.length,1);
  say('再来一瓶雪碧');
  assert.deepEqual(check().at(-1),['drink:1',1,'']);
});
test('a single total can be allocated across brands once in either language',()=>{
  for (const input of [
    ['两瓶汽水，一瓶可乐一瓶雪碧'],['two sodas, one Coke and one Sprite'],
    ['two sodas','two sodas, one Coke and one Sprite'],['两瓶汽水','可乐一瓶','雪碧一瓶'],
    ['两瓶汽水','一瓶可乐','一瓶雪碧'],['两瓶汽水，一瓶可乐','雪碧']
  ]) {
    const {say,q,check,bill}=session();
    say(...input);
    assert.deepEqual(check(),[['drink:0',1,''],['drink:1',1,'']],input.join('/'));
    assert.equal(bill().subtotal,5.5);
    assert.equal(q.state().sodas.length,0);
  }
  const {say,check}=session();
  say('两瓶汽水，去冰，一瓶可乐一瓶雪碧');
  assert.deepEqual(check(),[['drink:0',1,'去冰'],['drink:1',1,'去冰']]);
});
test('cancellation of the focused soda cannot remove or season a previous item',()=>{
  const {q,say,check}=session();
  say('小薯条','两瓶汽水','那个不要了','加番茄酱');
  assert.equal(q.state().sodas.length,0);
  assert.deepEqual(check(),[['app:7',1,'']]);
  assert.equal(q.state().unknown.length,1);
  say('两瓶汽水','加番茄酱','那个不要了');
  assert.equal(q.state().sodas.length,1);
  assert.equal(q.state().unknown.length,3);
  assert.deepEqual(check(),[['app:7',1,'']]);
  q.chooseSoda(q.state().sodas[0].key,'');
  assert.equal(q.state().sodas.length,0);
});
test('split button applies a single choice and preserves the remaining notes',()=>{
  const {q,say,check}=session();
  say('两瓶汽水少冰');
  const key=q.state().sodas[0].key;
  q.chooseSoda(key,'drink:4',true);
  assert.equal(q.state().sodas[0].qty,1);
  q.chooseSoda(key,'drink:5',true);
  assert.deepEqual(check(),[['drink:4',1,'少冰'],['drink:5',1,'少冰']]);
  assert.deepEqual(q.state().sodas,[]);
});
test('unavailable brands do not substitute regular soda and conflicting totals require review',()=>{
  for(const input of ['Diet Coke','无糖汽水','一瓶苏打水','orange soda','三瓶雪碧']) {
    const {q,say,check}=session();
    say('两瓶汽水',input);
    assert.deepEqual(check(),[],input);
    assert.equal(q.state().sodas[0].qty,2,input);
    assert.ok(q.state().unknown.length,input);
  }
});
test('an explicit additional soda or brand is still a separate order',()=>{
  const {q,say,check}=session();
  say('两瓶汽水','再来一瓶可乐');
  assert.deepEqual(check(),[['drink:0',1,'']]);
  assert.equal(q.state().sodas[0].qty,2);
  say('两瓶汽水','再加一瓶汽水');
  assert.deepEqual(q.state().sodas.map(s=>s.qty),[2,2,1]);
});
