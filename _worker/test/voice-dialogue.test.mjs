import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import queue from '../../voice-queue.js';
import dialogue from '../../voice-dialogue.js';
import repeat from '../../voice-repeat.js';
import focus from '../../voice-focus.js';
import local from '../../local-order.js';
import spoken from '../../spoken.js';
import order from '../../order-engine.js';
const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const menu = JSON.parse(html.match(/<script id="menu"[^>]*>([\s\S]+?)<\/script>/)[1]);
function session(original = []) {
  let uploads = [];
  const q = queue.create({
    menu,original,split:dialogue.split,repeat:repeat.check,onChange(){},
    transcribe(blob,name,cb,phone){ uploads.push({blob,name,cb,phone}); },
    parse(text,ctx,localOnly,cb) {
      const clean = spoken.normalize(text);
      cb(null,dialogue.parse(menu,ctx,text) || focus.parse(menu,ctx.lines,ctx.focus,clean,ctx.blocked) ||
        local.parse(menu,ctx.lines,clean));
    }
  });
  function audio(...pairs) {
    q.audio(new Blob(['speech']),'voice.wav',true);
    const turns = pairs.map(([role,text])=>({role,text}));
    uploads[uploads.length-1].cb(null,{text:turns.map(t=>t.text).join('\n'),turns});
  }
  return {q,uploads,audio,lines:()=>order.apply(menu,original,q.state().actions).lines};
}

test('an unclear phrase in a full recording keeps clear dishes on either side, but blocks an ambiguous cancellation', () => {
  const {q,audio,uploads} = session();
  audio(['unknown','一份春卷。小云吞汤。[听不清]。那个不要了。Five chicken wings. Two Cokes.']);
  assert.equal(uploads.length,1);
  assert.equal(q.state().history.length,1);
  assert.deepEqual(q.state().unknown.map(u=>u.text),['[听不清]','那个不要了']);
  assert.deepEqual(q.state().actions.map(a=>[a.id,a.qty]),[['app:0',1],['soup:0',1],['wings:0',5],['drink:0',2]]);
});

test('a distant repeated dish in a single recording requires a decision', () => {
  const {q,audio} = session();
  audio(['unknown','一份春卷。一份虾卷。五只鸡翅。小云吞汤。两瓶可乐。一份春卷。']);
  assert.equal(q.state().repeats.length,1);
  assert.equal(q.state().repeats[0].review,true);
  assert.equal(q.state().actions.length,5);
});

test('long recordings with many acknowledgements preserve speaker labels and never charge background speech', () => {
  const {q,audio} = session();
  audio(['customer','谢谢。'.repeat(59)+'一份春卷。'],['background','三份小云吞汤']);
  assert.equal(q.state().history.length,1);
  assert.deepEqual(q.state().actions.map(a=>[a.id,a.qty]),[['app:0',1]]);
  assert.deepEqual(q.state().unknown.map(u=>u.text),['三份小云吞汤']);
});

test('a bilingual speakerphone order counts each item once and applies a spoken change of total once', () => {
  const {q,audio,lines} = session();
  audio(['customer','Two shrimp rolls.']);
  audio(['staff','两个虾卷。']);
  audio(['customer','One small wonton soup.'],['staff','一份小云吞汤，对吧？']);
  audio(['customer','Five chicken wings.']);
  audio(['staff','五只鸡翅。']);
  audio(['customer','With salt, pepper and ketchup.'],['staff','鸡翅加盐，胡椒，番茄酱。']);
  audio(['customer','Two Cokes.']);
  audio(['staff','两瓶可乐。']);
  audio(['customer','Actually, just one Coke.'],['staff','好，可乐改成一瓶。']);
  assert.equal(q.state().busy,false);
  assert.deepEqual(q.state().unknown,[]);
  assert.deepEqual(q.state().actions.map(a=>[a.id,a.qty]),[['app:3',2],['soup:0',1],['wings:0',5],['drink:0',1]]);
  assert.equal(lines()[2].note,'盐、胡椒、番茄酱 / Salt, Pepper, Ketchup');
  assert.equal(order.apply(menu,[],q.state().actions).subtotal,19);
  assert.equal(q.state().history.length,9);
  assert.equal(q.state().repeats.length,3);
  assert.equal(q.state().history[2].turns[1].role,'staff');
});

test('a repeat with a different count is reviewable and blocks ambiguous edits, an explicit addition survives', () => {
  const {q,audio,lines} = session();
  audio(['unknown','五只鸡翅'],['unknown','三只鸡翅']);
  assert.equal(q.state().repeats[0].review,true);
  assert.equal(q.state().blocked,true);
  q.text('那个不要了',true);
  assert.equal(q.state().unknown.length,1);
  audio(['staff','再来五只鸡翅']);
  assert.equal(lines()[0].n,10);
  assert.equal(q.state().blocked,false);
  assert.equal(q.state().repeats.length,1);
});

test('one shot with background talk never silently applies a reference to an old item', () => {
  const {q,audio,lines} = session();
  audio(['customer','小薯条'],['background','两瓶可乐'],['staff','那个不要了']);
  assert.deepEqual(lines().map(l=>[l.zh,l.n]),[['薯条',1]]);
  assert.deepEqual(q.state().unknown.map(u=>u.text),['两瓶可乐','那个不要了']);
  assert.equal(q.state().unknown[0].single,'');
  q.text('牛炒饭。那个改大的。',true);
  assert.equal(lines()[1].opt,'大 Qt');
  assert.equal(q.state().blocked,false);
});

test('a spoken request can match a committed or tapped dish without being suppressed', () => {
  const previous = session();
  previous.q.text('一份小云吞汤',true);
  const original = previous.lines();
  const {q,lines} = session(original);
  q.text('一份小云吞汤，对吧？',true);
  assert.equal(q.state().unknown.length,1);
  q.manual({op:'add',target:-1,id:'soup:0',opt:0,qty:1,en:'',zh:''});
  q.text('一份小云吞汤',true);
  assert.equal(lines()[0].n,3);
  assert.equal(original[0].n,1);
  assert.equal(q.state().repeats.length,0);
});

test('a failed upload retains the phone flag, replays ordered subphrases, and ignores late callbacks', () => {
  const {q,uploads,audio,lines} = session();
  const blob = new Blob(['x']);
  q.audio(blob,'voice.wav',true);
  audio(['staff','五只鸡翅'],['customer','加番茄酱']);
  uploads[0].cb('network');
  const [error] = q.state().errors;
  q.retry(error.id);
  assert.equal(uploads[2].phone,true);
  assert.equal(uploads[2].blob,blob);
  uploads[2].cb(null,{text:'Five chicken wings.'});
  uploads[0].cb(null,{text:'Two Cokes.'});
  assert.equal(lines()[0].n,5);
  assert.equal(lines()[0].note,'番茄酱 / Ketchup');
  assert.equal(q.state().repeats.length,1);
  const s = q.state();
  assert.equal(q.adopt(s.actions,s.focusKey,s.unknown),true);
  q.text('再来五只鸡翅',true);
  assert.equal(lines().reduce((sum,l)=>sum+l.n,0),10);
});

test('an incongruous topping on dumplings does not charge for either possible dish', () => {
  const {q} = session();
  q.text('三客小份水饺，加 cheese。',true);
  assert.equal(q.state().unknown.length,1);
  assert.equal(q.state().actions.length,0);
});

test('a one-portion size answer in a paragraph can only resolve one focused pending dish', () => {
  const {q} = session();
  q.text('一份小云吞汤。one beef fried rice。一个大的。一份芥兰鸡。combo, five chicken wings. Salt, pepper, ketchup.',true);
  assert.deepEqual(q.state().actions.map(a=>[a.id,a.qty,a.opt]),[['soup:0',1,0],['fr:4',1,1],['combo:0',1,0],['wings:0',5,0]]);
  assert.deepEqual(q.state().unknown,[]);
  q.text('一个大的',true);
  assert.equal(q.state().unknown.length,1);
  q.text('两份牛炒饭',true);
  q.text('一个大的',true);
  assert.equal(q.state().unknown.length,2);
  assert.equal(q.state().actions.find(a=>a.id==='fr:4').opt,1);
});
