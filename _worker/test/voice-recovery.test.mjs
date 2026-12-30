import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import voice from '../../voice-queue.js';
import local from '../../local-order.js';
import dialogue from '../../voice-dialogue.js';
import focus from '../../voice-focus.js';
import platter from '../../voice-platter.js';
import order from '../../order-engine.js';
import repeat from '../../voice-repeat.js';

const menu = JSON.parse(readFileSync(new URL('../../index.html',import.meta.url),'utf8')
  .match(/<script id="menu"[^>]*>([\s\S]+?)<\/script>/)[1]);
function session(original = []) {
  const uploads = [];
  const q = voice.create({
    menu, original, split:dialogue.split, repeat:repeat.check, onChange() {},
    transcribe(blob,name,done,phone) { uploads.push({blob,name,done,phone}); },
    parse(text,ctx,onlyLocal,done) {
      done(null, dialogue.parse(menu,ctx,text) || focus.parse(menu,ctx.lines,ctx.focus,text,ctx.blocked) ||
        platter.parse(menu,ctx,text) || local.parse(menu,ctx.lines,text));
    }
  });
  const say = (...phrases) => phrases.forEach(p => q.text(p,true));
  const record = () => q.audio(new Blob(['clip' + uploads.length]), 'order.wav', true);
  const bill = () => order.apply(menu,original,q.state().actions);
  return {q,uploads,say,record,bill};
}

test('retry only failed clips once, in capture order, without repeating successful audio', () => {
  const {q,uploads,record,bill} = session();
  record(); record(); record(); record();
  uploads[2].done('network');
  uploads[3].done(null,{text:'五只鸡翅'});
  uploads[1].done('ai_audio');
  uploads[0].done(null,{text:'一份小春卷'});
  const ids = q.state().errors.map(e => e.id);
  assert.equal(q.state().busy,true);
  assert.equal(q.clip(ids[0]),uploads[1].blob);
  assert.equal(q.clip(ids[1]),uploads[2].blob);
  q.retryAll(ids);
  q.retryAll(ids);
  assert.equal(uploads.length,6);
  for (const i of [1,2]) {
    assert.equal(uploads[i + 3].blob,uploads[i].blob);
    assert.equal(uploads[i + 3].phone,true);
  }
  uploads[5].done(null,{text:'改成大的'});
  assert.equal(q.state().busy,true);
  uploads[4].done(null,{text:'三份芝士薯条'});
  assert.equal(q.state().busy,false);
  assert.deepEqual(bill().lines.map(l=>[l.zh,l.n]).slice(-2),[['芝士薯条',3],['炸鸡翅（每只）',5]]);
  assert.equal(q.clip(ids[0]),null);
});

test('reviewed no-speech gaps cannot dismiss network failures or modify a preceding item', () => {
  const {q,uploads,say,record} = session();
  say('五只鸡翅');
  record(); record();
  uploads[0].done('ai_audio');
  uploads[1].done('network');
  say('那个不要了');
  const ids = q.state().errors.map(e=>e.id);
  q.excludeUnheard(ids);
  assert.equal(q.state().errors.length,2);
  q.excludeUnheard([ids[0]]);
  assert.equal(q.state().errors.length,1);
  assert.equal(q.state().busy,true);
  q.retry(ids[1],'谢谢');
  assert.equal(q.state().busy,false);
  assert.equal(q.state().actions[0].qty,5);
  assert.equal(q.state().unknown.length,1);
  assert.equal(q.state().history[1].excluded,true);
  assert.equal(q.clip(ids[0]),null);
});

test('a singular cheese fry, plural readback and second single are not three orders', () => {
  const {q,say,bill} = session();
  say('Cheese fry.', 'cheese fries', 'Cheese fry.');
  assert.equal(q.state().actions.length,1);
  assert.equal(q.state().actions[0].id,'app:8');
  assert.equal(q.state().actions[0].opt,-1);
  assert.equal(q.state().unknown.length,0);
  assert.throws(bill);
  say('large');
  assert.equal(bill().subtotal,6.75);
});

test('ambiguous phonetic hints require a choice, never a price or assumed quantity', () => {
  assert.equal(dialogue.suggestion('Cheese fire chicken wings.'),'wings');
  assert.equal(dialogue.suggestion('Cheese fryer chicken wings.'),'wings');
  assert.equal(dialogue.suggestion('Cheese fryer chicken wings and a Coke.'),'');
  assert.equal(dialogue.suggestion('funfai'),'fries');
  for (const t of ['two chicken wings','分five','七 five','fire chicken','cheese steak','funfai, five wings']) {
    assert.equal(dialogue.suggestion(t),'');
  }
  const {q,say,bill} = session();
  say('cheese fire chicken wings','funfai');
  const [first,second] = q.state().unknown;
  assert.equal(q.state().actions.length,0);
  q.resolveUnknown(first.key,first.text,[]);
  const picked = {op:'add',target:-1,id:'app:7',qty:1,opt:-1,en:'',zh:''};
  q.resolveUnknown(second.key,second.text,[picked]);
  q.resolveUnknown(second.key,second.text,[picked]);
  assert.equal(q.state().unknown.length,0);
  assert.equal(q.state().actions.length,1);
  assert.throws(bill);
  say('小份');
  assert.equal(bill().subtotal,2.75);
});

test('four individual wings change to one platter without disturbing earlier portions or notes', () => {
  const {q,say,bill} = session();
  say('鸡翅拼盘配薯条','四只鸡翅加番茄酱','改成拼盘配薯条');
  assert.deepEqual(q.state().actions.map(a=>[a.id,a.opt,a.qty]),[['platter:0',2,1],['platter:0',2,1]]);
  assert.equal(bill().subtotal,17.5);
  assert.match(bill().lines.at(-1).note,/Ketchup/);
  say('那个不要了');
  assert.equal(bill().subtotal,8.75);
  const independent = session();
  independent.say('四只鸡翅','鸡翅拼盘配虾炒饭');
  assert.deepEqual(independent.q.state().actions.map(a=>[a.id,a.qty]),[['wings:0',4],['platter:0',1]]);
  for (const n of [1,3,5,8]) {
    const s = session();
    s.say(n + '只鸡翅','改成拼盘配炒饭');
    assert.deepEqual(s.q.state().actions.map(a=>[a.id,a.qty]),[['wings:0',n]]);
    assert.equal(s.q.state().unknown.length,1);
  }
});
