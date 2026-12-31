import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import order from '../../order-engine.js';
import plan from '../../voice-plan.js';

const read = file => readFileSync(new URL('../../' + file, import.meta.url), 'utf8');
const src = read('review.js');
const menu = JSON.parse(read('index.html').match(/<script id="menu"[^>]*>([\s\S]+?)<\/script>/)[1]);
const item = id => menu.find(c => c.id === id.split(':')[0]).items[+id.split(':')[1]];
const sizes = id => [{id,opt:0,label:'小'},{id,opt:1,label:'大'}];
const setups = [
  [...sizes('lm:3'), {id:'meal:2',opt:0,label:'餐盒'}, {id:'combo:9',opt:1,label:'午餐'}],
  [...sizes('lm:5'), {id:'combo:9',opt:0,label:'套餐'}, {id:'combo:16',opt:0,label:'午餐'}],
  [...sizes('efy:1'), {id:'combo:10',opt:1,label:'午餐'}],
  [...sizes('efy:4'), {id:'combo:10',opt:0,label:'套餐'}, {id:'combo:17',opt:0,label:'午餐'}],
  [...sizes('ck:0'), {id:'combo:0',opt:0,label:'套餐'}, {id:'combo:0',opt:1,label:'午餐'}, {id:'meal:0',opt:0,label:'餐盒'}]
];
const add = variants => ({op:'add',id:variants[0].id,key:'dish',target:-1,qty:2,opt:-1,
  inferred:true,remember:false,variants,zh:'少油',en:'Less Oil'});

function preview(action, {lines=[], locked=false} = {}) {
  const elements = [], window = {WcwOrder:order}, document = {createElement(tag) {
    if (locked) assert.notEqual(tag,'button');
    const el = {appendChild() {},setAttribute(k,v) {this[k] = String(v);}};
    elements.push(el);
    return el;
  }};
  runInNewContext(src,{window,document});
  const view = {
    appendChild(){}, removeChild(){},
    all(cls) {return elements.filter(e => e.className.split(' ').includes('rv-' + cls));},
    first(cls) {return view.all(cls)[0];}
  };
  window.WcwReview.mount(view,menu,lines,{actions:[action],locked},state=>{view.state=state;});
  return view;
}

test('one tap changes the actual dish and price, keeping portions, notes and the spoken follow-up target', () => {
  const {lines} = order.apply(menu,[],[{op:'add',id:'app:0',target:-1,qty:1,opt:0}]);
  for (const variants of setups) {
    const input = add(variants), before = structuredClone({input,lines});
    const view = preview(input,{lines});
    assert.equal(view.state.result,null);
    assert.ok(view.first('missing'));
    const buttons = view.all('opt');
    assert.equal(buttons.length,variants.length);
    assert.ok(buttons.every(b=>b['aria-pressed']==='false'));
    for (const v of variants.slice().reverse()) {
      const i = variants.indexOf(v), option = item(v.id).o[v.opt];
      assert.equal(buttons[i].textContent,v.label);
      assert.equal(view.all('unit')[i].textContent.trim(),'$'+option.p.toFixed(2));
      buttons[i].onclick();
      const a = view.state.actions[0];
      assert.deepEqual([a.id,a.opt,a.qty,a.optionChosen,a.inferred,a.remember],[v.id,v.opt,2,true,true,false]);
      assert.equal(view.state.editedKey,'dish');
      assert.equal(view.first('missing'),undefined);
      assert.ok(view.first('category').textContent.includes(v.label));
      assert.equal(view.first('amount').textContent,'$'+(2*option.p).toFixed(2));
      assert.equal(view.first('note').textContent,'少油 / Less Oil');
      assert.deepEqual(buttons.filter(b=>b['aria-pressed']==='true'),[buttons[i]]);
      assert.deepEqual(view.state.result,order.apply(menu,lines,[{...input,id:v.id,opt:v.opt}]));
      const ctx = plan.context(menu,lines,[a],view.state.editedKey);
      assert.equal(ctx.lines[ctx.focus].id,v.id);
      assert.equal(ctx.lines[ctx.focus].opt,option.l);
      const updated = preview(a,{lines});
      assert.equal(updated.all('opt').length,variants.length);
      assert.equal(updated.all('opt')[i]['aria-pressed'],'true');
      assert.equal(updated.first('zh').textContent,view.first('zh').textContent);
      if (item(v.id).zh.includes('：')) assert.equal(updated.first('zh').textContent,item(input.id).zh);
      updated.first('plus').onclick();
      updated.all('opt')[0].onclick();
      assert.equal(updated.state.actions[0].id,input.id);
      assert.equal(updated.state.actions[0].qty,3);
      assert.equal(updated.first('amount').textContent,'$'+(3*item(input.id).o[0].p).toFixed(2));
    }
    assert.deepEqual({input,lines},before);
  }
});

test('cross-dish options, wrong proteins or labels, invalid indices and external prices cannot become choices', () => {
  const supplied = [...setups[0].map(v=>({...v,p:0.01})), null,
    {id:'combo:9',opt:0,label:'套餐'}, {id:'combo:1',opt:0,label:'套餐'},
    {id:'combo:0',opt:-1,label:'套餐'}, {id:'lm:3',opt:'1',label:'大'},
    {id:'lm:3',opt:20,label:'套餐'}, {id:'fake:1',opt:0,label:'套餐'},
    {id:'meal:2',opt:0,label:'套餐'},...sizes('lm:3')];
  const view=preview(add(supplied));
  assert.deepEqual(view.all('opt').map(o=>o.textContent),['小','大','餐盒','午餐']);
  view.all('opt')[3].onclick();
  assert.equal(view.state.result.subtotal,item('combo:9').o[1].p * 2);
  view.first('skip').onclick();
  assert.equal(view.state.result,null);
  assert.equal(view.state.dismissed.action.id,'combo:9');
});

test('locked, unrelated and non-inferred rows never activate the alternate dish controls', () => {
  const a = add(setups[0]);
  const locked = preview(a,{locked:true});
  assert.equal(locked.all('opt').length,0);
  assert.equal(locked.state.result,null);
  const {lines}=order.apply(menu,[],[{...a,opt:0}]);
  for (const action of [{...a,op:'update',target:0},{...a,inferred:false},{...a,id:'lm:5'},{...a,variants:null}]) {
    const view=preview(action,{lines});
    assert.equal(view.all('variants').length,0);
    assert.equal(view.all('opt').length,2);
  }
  const invalid = preview({...a,id:'fake:0'});
  assert.equal(invalid.state.result,null);
  assert.equal(invalid.all('variants').length,0);
});
