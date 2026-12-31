import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import queue from '../../voice-queue.js';
import plan from '../../voice-plan.js';
import words from '../../words.js';
import local from '../../local-order.js';
import names from '../../voice-names.js';

const html = readFileSync(new URL('../../index.html',import.meta.url),'utf8');
const menu = JSON.parse(html.match(/<script id="menu"[^>]*>([\s\S]+?)<\/script>/)[1]);
const catalog = names.create(menu, words.create(menu,local,null,{cloud:true}));
const spring = {id:'app:0',op:'add',target:-1,qty:1,opt:0,zh:'',en:''};
const guess = {...spring,id:'lm:3',qty:2,opt:-1,inferred:true,remember:false,
  phrase:{alias:'鸡老面',qty:2,size:''},variants:[{id:'lm:3',opt:0,label:'小'},{id:'lm:3',opt:1,label:'大'},
    {id:'combo:9',opt:1,label:'午餐'},{id:'meal:2',opt:0,label:'餐盒'}]};
const box = target => ({id:'meal:2',op:'update',target,qty:0,opt:0,zh:'',en:'',inferred:true});
const old = {zh:'春卷',en:'Spring Roll',opt:'',n:1,note:''};

// Use a small stand-in for the cloud matcher so each follow-up tests the
// queue's actual checkpoint, target selection and stale-context rules.
function session(initial = {}, original = []) {
  const calls = [], requests = [];
  let fail = true;
  const q = queue.create({
    menu,original,onChange(){},
    split(text,parts) {
      return parts || text.split('|').map(text=>({text,role:'',turn:0}));
    },
    transcribe(parts,name,done) { done(null,{text:parts.map(p=>p.text).join('|'),turns:parts}); },
    review(parts,ctx,done,turns) {
      requests.push({parts,ctx,turns});
      if (parts[0].text==='断网' && fail) { fail=false;done('network');return; }
      done(null,parts.map(p=>({actions:[],unmatched:[p.text],ideas:[]})));
    },
    parse(text,ctx,localOnly,done,part) {
      calls.push({text,ctx,stale:part.stale});
      const empty = {actions:[],unmatched:[text],nameMatch:true};
      if (text==='两份鸡老面') return done(null,{actions:[{...guess,...initial}],unmatched:[],reviewName:true});
      if (text==='餐盒' && !part.stale && ctx.nameStart && ctx.nameStart.inferred) {
        return done(null,{actions:[box(ctx.nameStart.target)],unmatched:[],nameMatch:true});
      }
      if (text==='春卷' || text==='断网') return done(null,{actions:[spring],unmatched:[]});
      if (text==='候选') empty.nameChoices=initial;
      done(null,empty);
    }
  });
  function checkpoint(change = ()=>{}) {
    const s = JSON.parse(JSON.stringify(q.state()));
    change(s);
    assert.equal(q.adopt(s.actions,s.focusKey,s.unknown,s.repeats,s.blocked),true);
  }
  return {q,calls,requests,checkpoint};
}

test('an inferred addition can be replaced once in the same recording or after a checkpoint', () => {
  for (const together of [true,false]) {
    const {q,calls,requests,checkpoint} = session({},[old]);
    q.text('春卷|两份鸡老面'+(together?'|餐盒':''),false);
    if (!together) {
      checkpoint();
      q.text('餐盒',false);
      const prev = requests[1].ctx.nameStart;
      assert.equal(prev.target,2);
      assert.equal(prev.text,'两份鸡老面');
      assert.deepEqual(prev.unsized,['lm:3']);
      assert.equal(prev.qty,2);
    }
    assert.equal(calls.at(-1).ctx.nameStart.target,2);
    const s = q.state();
    assert.deepEqual(s.errors,[]);
    assert.deepEqual(s.unknown,[]);
    assert.deepEqual(s.actions.map(a=>[a.id,a.qty,a.opt]),[['app:0',1,0],['meal:2',2,0]]);
    const row=s.actions[1];
    assert.equal(row.op,'add');
    assert.equal(row.target,-1);
    assert.equal(row.inferred,true);
    assert.equal(row.remember,false);
    assert.equal(row.phrase,undefined);
    assert.deepEqual(row.variants,guess.variants);
    assert.equal(s.focusKey,row.key);
    assert.equal(requests.length,together?1:2);
    checkpoint();
    q.text('餐盒',false);
    assert.equal(requests.at(-1).ctx.nameStart,undefined);
    assert.equal(q.state().actions.length,2);
  }
});

test('edits, new dishes, an explicit size, or a note invalidate the earlier inference', () => {
  for (const patch of [{id:'lm:5'},{qty:1},{opt:0},{optionChosen:true},{zh:'免葱'},
    {en:'No salt'},{corrected:true},{remember:true},{inferred:false}]) {
    const {q,checkpoint,requests} = session();
    q.text('两份鸡老面',false);
    checkpoint(s=>Object.assign(s.actions[0],patch));
    q.text('餐盒',false);
    assert.equal(requests.at(-1).ctx.nameStart,undefined,JSON.stringify(patch));
    assert.equal(q.state().unknown[0].text,'餐盒');
  }
  for (const patch of [{opt:0},{zh:'免葱'},{inferred:false}]) {
    const {q,calls} = session(patch);
    q.text('两份鸡老面|餐盒',false);
    assert.equal(calls.at(-1).ctx.nameStart,undefined);
  }
  for (const change of [s=>s.actions.shift(),s=>s.actions.pop(),s=>{s.blocked=true;},s=>{s.focusKey=s.actions[0].key;}]) {
    const {q,checkpoint,requests} = session();
    q.text('春卷|两份鸡老面',false);
    checkpoint(change);
    q.text('餐盒',false);
    assert.equal(requests.at(-1).ctx.nameStart,undefined);
  }
  const {q,requests} = session();
  q.text('两份鸡老面',false);
  q.manual(spring);
  q.text('餐盒',false);
  assert.equal(requests.at(-1).ctx.nameStart,undefined);
});

test('speaker boundaries remain separate from review text and never redirect an inferred correction', () => {
  for (const patch of [{role:'staff'},{turn:1},{newDish:true}]) {
    const {q,calls,requests} = session();
    q.audio([{text:'两份鸡老面',multi:true,role:'customer',turn:0},
      {text:'餐盒',multi:true,role:'customer',turn:0,...patch}],'test.wav');
    assert.deepEqual(requests[0].turns,[0,patch.turn || 0]);
    assert.equal(Object.hasOwn(requests[0].parts[0],'turn'),false);
    assert.equal(calls.at(-1).ctx.nameStart,undefined);
    assert.deepEqual(q.state().actions.map(a=>a.id),['lm:3']);
  }
});

test('an earlier gap invalidates a category cue and retry cannot use the old review on a new ticket', () => {
  const {q,requests,calls} = session();
  q.text('两份鸡老面',false);
  q.text('断网',false);
  q.text('餐盒',false);
  assert.equal(requests.at(-1).ctx.nameStart,undefined);
  assert.equal(q.state().busy,true);
  q.retry(q.state().errors[0].id);
  assert.equal(calls.at(-1).stale,true);
  assert.equal(q.state().busy,false);
  assert.deepEqual(q.state().actions.map(a=>a.id),['lm:3','app:0']);
  assert.deepEqual(q.state().unknown.map(u=>u.text),['餐盒']);
  assert.equal(requests.length,4);
});

test('ordinary exact-name alternatives and same-product packs carry into a second turn', () => {
  function prior(c) {
    const {q,checkpoint,requests} = session(c);
    q.text('候选',false);
    checkpoint();
    q.text('补充',false);
    return requests[1].ctx.nameStart;
  }
  assert.deepEqual(prior(catalog.parse('Chicken broccoli').nameChoices).unsized,['combo:0','ck:0']);
  for (const [text,ids,qty] of [
    ['两份水饺',['app:17','app:20'],2],['煎饺',['app:18','app:21'],1],
    ['steamed shrimp',['app:14','app:19'],1],['水矫',['app:17','app:20'],1]
  ]) {
    const exact = catalog.parse(text);
    const choices = exact && exact.nameChoices || catalog.matcher.suggest(text);
    const next = prior(choices);
    assert.deepEqual(next.packs,ids);
    assert.equal(next.qty,qty);
    assert.equal(prior({...choices,separate:[spring]}),undefined);
    assert.equal(prior({...choices,size:'大'}),undefined);
    assert.equal(prior({...choices,qty:qty+1}),undefined);
  }
  const a=catalog.parse('水饺').nameChoices,b=catalog.parse('煎饺').nameChoices;
  assert.equal(prior({...a,ids:['app:17','app:21'],actions:{...a.actions,...b.actions}}),undefined);
});

test('a forced inferred replacement cannot change a committed, unfocused or manually chosen item', () => {
  const a = {...guess,key:'a'}, b={...spring,key:'b'};
  assert.throws(()=>plan.append(menu,[old],[],'original-0',[box(0)],1));
  assert.throws(()=>plan.append(menu,[],[a,b],'b',[box(0)],1));
  for (const patch of [{corrected:true},{inferred:false},{optionChosen:true},{opt:0},{zh:'不要辣'}]) {
    assert.throws(()=>plan.append(menu,[],[{...a,...patch}],'a',[box(0)],1));
  }
  assert.throws(()=>plan.append(menu,[],[a],'a',[{...box(0),qty:1}],1));
  assert.throws(()=>plan.append(menu,[],[a],'a',[{...box(0),id:'meal:1'}],1));
  assert.throws(()=>plan.append(menu,[],[a],'a',[{...box(0),opt:1}],1));
  const lunch = plan.append(menu,[],[a],'a',[{...box(0),id:'combo:9',opt:1}],1);
  assert.deepEqual(lunch.actions[0].variants,a.variants);
  assert.throws(()=>plan.append(menu,[],[a],'a',[{...box(0),id:'combo:9',opt:0}],1));
  const changed = plan.append(menu,[],[a],'a',[{...box(0),id:'meal:1',inferred:false}],1);
  assert.equal(changed.actions[0].variants,undefined);
});
