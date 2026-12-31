import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import dialogue from '../../voice-dialogue.js';
import queue from '../../voice-queue.js';
import repeat from '../../voice-repeat.js';
import focus from '../../voice-focus.js';
import local from '../../local-order.js';
import spoken from '../../spoken.js';
import names from '../../voice-names.js';
import words from '../../words.js';
import order from '../../order-engine.js';

const html = readFileSync(new URL('../../index.html',import.meta.url),'utf8');
const menu = JSON.parse(html.match(/<script id="menu"[^>]*>([\s\S]+?)<\/script>/)[1]);
const book = words.create(menu,local,{});
const hints = names.create(menu,book);
function hear(text,turns) {
  const q = queue.create({
    menu,original:[],split:dialogue.split,repeat:repeat.check,onChange(){},
    transcribe(blob,name,done){done(null,{text,turns});},
    parse(input,ctx,localOnly,done) {
      const clean = spoken.normalize(input);
      const direct = dialogue.parse(menu,ctx,input) || focus.parse(menu,ctx.lines,ctx.focus,clean,ctx.blocked);
      const hit = direct || local.parse(menu,ctx.lines,clean);
      const partial = !direct && hit.unmatched.length && hints.parse(clean,ctx.nameStart);
      done(null,partial || hit);
    }
  });
  q.audio(new Blob(['order']),'voice.wav',!!turns);
  const s = q.state();
  assert.deepEqual(s.errors,[],text);
  assert.equal(s.history[0].text,text);
  assert.deepEqual(s.history[0].turns,turns);
  return s;
}
const rows = s => s.actions.map(a=>[a.id,a.qty,a.opt]);

test('a paused Chinese size resolves a short name without sizing the next item',()=>{
  for (const [text,expected] of [
    ['两份鸡捞，大的',[['lm:3',2,1]]],
    ['两份 chicken broc，小的',[['ck:0',2,0]]],
    ['一份春卷，两份鸡捞，大的，虾卷',[['app:0',1,0],['lm:3',2,1],['app:3',1,0]]],
    ['两份鸡捞，大的，改成小的',[['lm:3',2,0]]]
  ]) {
    const s = hear(text);
    assert.deepEqual(rows(s),expected,text);
    assert.deepEqual(s.unknown,[],text);
  }
});

test('two unsized orders split only at explicit one-of-each instructions',()=>{
  for (const [text,id,first] of [
    ['两份薯条，一大一小','app:7',1],
    ['两份芝士薯条，一份大的一份小的','app:8',1],
    ['两份虾炒饭，一个小的，一个大的','fr:5',0],
    ['两份鸡捞一小一大','lm:3',0],
    ['Two fries, one small one large.','app:7',0],
    ['two cheese fries, one large, one small','app:8',1],
    ['two chicken fried rice one small and one large','fr:3',0],
    ['两份薯条，one large and one small','app:7',1]
  ]) {
    const s = hear(text);
    assert.deepEqual(rows(s),[[id,1,first],[id,1,1-first]],text);
    assert.deepEqual(s.unknown,[],text);
    assert.deepEqual(s.repeats,[],text);
    assert.ok(s.actions.every(a=>a.op==='add' && !a.phrase && !a.remember && !('price' in a)));
    const item = book.item(id);
    const lines = order.apply(menu,[],s.actions).lines;
    assert.deepEqual(lines.map(l=>l.opt).sort(),item.o.map(o=>o.l).sort());
    assert.equal(lines.reduce((sum,l)=>sum+l.n*l.p,0),item.o[0].p+item.o[1].p);
  }
  const mixed = hear('一份春卷，两份薯条，一大一小，two cokes');
  assert.deepEqual(rows(mixed),[['app:0',1,0],['app:7',1,1],['app:7',1,0],['drink:0',2,0]]);
});

test('contradictory or incomplete allocations do not multiply quantities or pick the last size',()=>{
  for (const [text,qty] of [
    ['两份薯条，大的，小的',2],['两份薯条，小的，大的',2],
    ['三份薯条，一大一小',3],['one fries, one small one large',1]
  ]) {
    const s = hear(text);
    assert.deepEqual(rows(s),[['app:7',qty,-1]],text);
    assert.equal(s.unknown.length,1,text);
    assert.equal(s.blocked,true);
  }
});

test('size assignment never repackages meals, guesses edits, or crosses speakers',()=>{
  for (const text of [
    '两份鸡翅拼盘，一大一小','两份芥兰鸡套餐，一大一小','两份小虾串，一大一小',
    '两份薯条不要了，一大一小','改成两份薯条，一大一小','不要两份薯条，一大一小',
    '两份大薯条，一大一小','两份薯条加番茄酱，一大一小','两份薯条，一大一小？'
  ]) {
    const result = dialogue.parse(menu,{lines:[],focus:-1},text);
    assert.ok(!result || !result.actions.length,text);
  }
  for (const role of ['background','staff']) {
    const turns = [{role:'customer',text:'两份薯条'},{role,text:'一大一小'}];
    const s = hear('两份薯条。一大一小。',turns);
    assert.deepEqual(rows(s),[['app:7',2,-1]]);
    assert.ok(s.unknown.some(u=>u.text==='一大一小'));
  }
  const bg = hear('两份薯条，一大一小',[{role:'background',text:'两份薯条，一大一小'}]);
  assert.deepEqual(rows(bg),[]);
  assert.equal(bg.unknown.length,1);
});
