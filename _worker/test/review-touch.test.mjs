import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../../review-touch.js',import.meta.url),'utf8');
function fixture() {
  const events = {}, frames = [], window = {};
  let time = 100, first, focused;
  const scroller = {scrollTop:960, clientHeight:280, getBoundingClientRect:()=>({top:450})};
  const jump = {addEventListener(type,fn){ this[type] = fn; }};
  const sheet = {
    contains:row => !row.gone,
    addEventListener(type,fn){ assert.ok(!events[type]); events[type] = fn; },
    querySelector(selector){
      if (selector === '#voiceScroll') return scroller;
      if (selector === '#unmatchedCount') return jump;
      if (selector === '#unknownList .unknown-line') return first;
    }
  };
  runInNewContext(source,{window,Date:{now:()=>time},requestAnimationFrame:fn=>frames.push(fn),
    setTimeout(){},clearTimeout(){}});
  window.WcwReviewTouch.bind(sheet);
  window.WcwReviewTouch.bind(sheet);
  function row(key,classes=[]) {
    const classList = new Set(classes);
    classList.contains = classList.has;
    return {
      classList, getAttribute:name=>name==='data-review-key' ? key : null,
      getBoundingClientRect(){return {top:this.top};}
    };
  }
  function control(card,kind) {
    return {
      closest(selector){return selector==='button' ? this : card;},
      matches:selector=>selector.split(',').includes(kind)
    };
  }
  function click(target,{x=200,y=600,wait=100,touch=false,keyboard=false}={}) {
    time += wait;
    const point = {clientX:x, clientY:y};
    if (touch) events.touchend({target,changedTouches:[point]});
    const ev = {target,...(touch||keyboard ? {detail:0} : {...point,detail:1}),
      preventDefault(){this.blocked=true;}, stopImmediatePropagation(){this.stopped=true;}};
    events.click(ev);
    assert.equal(ev.blocked,ev.stopped);
    return !ev.blocked;
  }
  return {row,control,click,scroller,frames,jump,first(row){first=row;},
    focus:{focus(){focused=true;}},focused:()=>focused};
}

test('a moved size choice cannot select the next dish at the same spot, including fast synthetic taps', () => {
  for (const touch of [false,true]) {
    const {row,control,click}=fixture();
    const a=row(null,['rv-needs-size']),b=row(null,['rv-needs-size']);
    const first=control(a,'.rv-opt'), next=control(b,'.rv-opt');
    assert.ok(click(first,{touch}));
    a.classList.delete('rv-needs-size');
    assert.equal(click(next,{touch,x:205,y:598,wait:160}),false);
    assert.ok(click(next,{touch,wait:180}));
  }
});

test('rerendered candidates and soda cards are protected across groups, not within a split group', () => {
  for (const kind of ['[data-candidate-id]','[data-separate-fries]','[data-soda-id]']) {
    const {row,control,click}=fixture();
    const first=row('a'), same=row('a'), other=row('b');
    assert.ok(click(control(first,kind)));
    first.gone=true;
    assert.ok(click(control(same,kind),{touch:true}));
    same.gone=true;
    assert.equal(click(control(other,kind),{touch:true}),false);
    assert.ok(click(control(other,kind),{touch:true,x:320}));
  }
});

test('a new position, keyboard navigation and repeated quantity taps remain available', () => {
  const {row,control,click}=fixture();
  const a=row(null,['rv-needs-size']),b=row(null,['rv-needs-size']);
  assert.ok(click(control(a,'.rv-opt')));
  a.classList.delete('rv-needs-size');
  assert.ok(click(control(b,'.rv-opt'),{x:320}));
  b.classList.delete('rv-needs-size');
  assert.ok(click(control(a,'.rv-opt'),{keyboard:true}));
  for (const kind of ['.rv-plus','.rv-minus']) {
    const same=control(a,kind);
    for (let n=0;n<4;n++) assert.ok(click(same,{touch:true,wait:70}));
  }
});

test('jump to an unmatched background phrase reveals it and focuses the correction', () => {
  const h=fixture(), details={open:false,getBoundingClientRect:()=>({top:-490})};
  h.first({closest:()=>details,querySelector:s=>s.includes('correct-name') ? h.focus : null});
  h.jump.click();
  assert.equal(details.open,true);
  assert.equal(h.focused(),true);
  assert.equal(h.scroller.scrollTop,12);
});

test('selecting a side near the bottom of a tall platter reveals only a clipped next title', () => {
  for (const top of [190,466]) {
    const {row,control,click,scroller,frames}=fixture();
    const platter=row(null,['rv-needs-size','rv-platter']),next=row(null,['rv-needs-size']);
    platter.offsetHeight=490;
    platter.nextElementSibling=next;
    next.top=top;
    assert.ok(click(control(platter,'.rv-opt')));
    platter.classList.delete('rv-needs-size');
    frames[0]();
    assert.equal(scroller.scrollTop,top<450 ? 692 : 960);
  }
});
