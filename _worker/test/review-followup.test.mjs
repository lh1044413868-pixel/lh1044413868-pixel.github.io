import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import test from 'node:test';
import order from '../../order-engine.js';
import plan from '../../voice-plan.js';
import focus from '../../voice-focus.js';

const read = file => readFileSync(new URL('../../' + file, import.meta.url), 'utf8');
const menu = JSON.parse(read('index.html').match(/<script id="menu"[^>]*>([\s\S]+?)<\/script>/)[1]);
const fries = {op:'add',key:'a',target:-1,id:'app:7',opt:0,qty:1,zh:'',en:''};

test('an explicit size, quantity or seasoning edit identifies the row for a spoken follow-up', () => {
  const nodes = [], window = {WcwOrder:order};
  const document = {createElement() {
    const el = {appendChild(){},removeChild(){},setAttribute(){}};
    nodes.push(el);
    return el;
  }};
  runInNewContext(read('review.js'), {window,document});
  const actions = [{...fries,opt:-1},{...fries,id:'wings:0',key:'b',qty:5}];
  let state, season;
  window.WcwReview.mount(document.createElement(), menu, [], {actions}, next => { state = next; },
    (tools,row,a,changed) => { if (a.key === 'a') season = changed; });
  assert.equal(state.editedKey,undefined);
  const press = cls => nodes.find(el => el.className === cls).onclick;
  for (const edit of [press('rv-opt'),press('rv-plus'),press('rv-minus'),season]) {
    edit();
    assert.equal(state.editedKey,'a');
    const ctx = plan.context(menu,[],state.actions,state.editedKey);
    const result = focus.parse(menu,ctx.lines,ctx.focus,'加番茄酱');
    assert.equal(result.actions[0].target,0);
    assert.equal(result.actions[0].en,'Ketchup');
  }
  press('rv-skip')();
  assert.equal(state.editedKey,undefined);
  assert.equal(state.dismissed.action.key,'a');
});

test('undo cannot claim portions already edited by a later request, but can restore a pending add', () => {
  const original = order.apply(menu,[],[fries]).lines;
  const first = {...fries,op:'update',target:0,opt:1};
  const later = {...first,key:'b',opt:0,zh:'番茄酱',en:'Ketchup'};
  const proposal = {actions:[later], focusKey:'b'};
  const dismissed = [{action:first,index:0}];
  const button = {}, notices = [];
  const undo = read('staff.js').match(/^  \$\('undoDismiss'\)\.onclick = function \(\) \{[\s\S]*?^  \};/m)[0];
  runInNewContext(undo,{
    $:()=>button,window:{WcwPlan:plan},conversation:{},proposal,dismissed,original,
    till:{menu},mountReview(){},notice(message){notices.push(message);}
  });
  button.onclick();
  assert.equal(notices.length,1);
  assert.deepEqual(proposal.actions,[later]);
  assert.equal(proposal.focusKey,'b');
  const pending = {...fries,key:'c',opt:-1};
  dismissed.push({action:pending,index:0});
  button.onclick();
  assert.deepEqual(proposal.actions,[pending,later]);
  assert.equal(proposal.focusKey,'c');
  const ctx = plan.context(menu,original,proposal.actions,proposal.focusKey);
  assert.equal(ctx.lines[ctx.focus].pending,true);
  assert.equal(ctx.lines[1].note,'番茄酱 / Ketchup');
});
