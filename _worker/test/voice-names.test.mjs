import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import names from '../../voice-names.js';
import words from '../../words.js';
import local from '../../local-order.js';
import platter from '../../voice-platter.js';
import queue from '../../voice-queue.js';
import dialogue from '../../voice-dialogue.js';
import repeat from '../../voice-repeat.js';
import order from '../../order-engine.js';

const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const menu = JSON.parse(html.match(/<script id="menu"[^>]*>([\s\S]+?)<\/script>/)[1]);
function setup() {
  const book = words.create(menu,local,{});
  const hints = names.create(menu,book);
  const replies = [];
  const q = queue.create({
    menu,original:[],split:dialogue.split,repeat:repeat.check,onChange(){},
    transcribe(blob,file,cb) { replies.push(cb); },
    parse(text,ctx,localOnly,done) {
      const exact = book.resolve(text,ctx.lines) || local.parse(menu,ctx.lines,text);
      const match = !exact.actions.length && exact.unmatched.length === 1 && hints.parse(text,ctx.nameStart);
      done(null,match || exact);
    }
  });
  function adopt() {
    const s=q.state();
    assert.equal(q.adopt(s.actions,s.focusKey,s.unknown,s.repeats,s.blocked),true);
  }
  function upload() {
    q.audio(new Blob(['speech']),'order.wav');
    return replies.at(-1);
  }
  function rows() {return q.state().actions.map(a=>[a.id,a.qty,a.opt]);}
  return {hints,book,q,adopt,upload,rows,replies};
}

test('a short name specific to one shrimp skewer keeps the spoken count and store price', () => {
  for (const [text,id,qty,price] of [
    ['baby shrimp','app:9',1,2],['Two BABY SHRIMP','app:9',2,4],
    ['Two Tayaki baby shrimp','app:9',2,4],['Teriyaki Baby Shrimp on a Stick','app:9',1,2],
    ['照烧小虾串','app:9',1,2],['两串大虾串','app:10',2,8.5],
    ['two teriyaki jumbo shrimp','app:10',2,8.5],['chicken on a stick','app:11',1,3.25]
  ]) {
    const {q,rows}=setup();
    q.text(text,true);
    assert.deepEqual(rows(),[[id,qty,0]],text);
    assert.equal(order.apply(menu,[],q.state().actions).subtotal,price);
    assert.equal(q.state().unknown.length,0);
  }
});

test('partial or uncertain names offer choices, do not set a price or train a permanent alias', () => {
  for (const [text,ids,qty] of [
    ['Tayaki',['app:9','app:10','platter:15'],1],
    ['two teriyaki',['app:9','app:10','platter:15'],2],
    ['海阿给被冰',['app:9'],1],['两份海阿给被冰',['app:9'],2],
    ['虾串',['app:9','app:10'],1],['teriyaki shrimp',['app:9','app:10'],1],
    ['Jumbo shrimp',['app:10','app:15','app:16'],1],
    ['Chicken broc',['ck:0','combo:0','meal:0'],1],
    ['一份芥兰鸡',['ck:0','combo:0','meal:0'],1],
    ['鸡串',['platter:15','app:11'],1]
  ]) {
    const {q,rows}=setup();
    q.text(text,true);
    const [u]=q.state().unknown;
    assert.deepEqual(rows(),[],text);
    assert.equal(q.state().blocked,true);
    assert.deepEqual(u.choices.ids.slice().sort(),ids.slice().sort(),text);
    assert.equal(u.choices.qty,qty);
    assert.equal(u.single,'');
  }
});

test('choosing a partial name is one draft action and does not invent a size or teach a generic word', () => {
  for (const [phrase,id,qty,opt] of [['两份小炒饭','fr:4',2,0],['two egg drop','soup:1',2,-1],
    ['Tayaki','platter:15',1,-1],['two large chicken broc','ck:0',2,1]]) {
    const {q,hints,rows,adopt}=setup();
    q.text(phrase,true);
    const [u]=q.state().unknown;
    assert.ok(u.choices.ids.includes(id),phrase);
    adopt();
    const choose=()=>q.resolveUnknown(u.key,u.text,[hints.choice(u.choices,id)]);
    choose(); choose();
    assert.deepEqual(rows(),[[id,qty,opt]]);
    assert.deepEqual(q.state().unknown,[]);
    assert.ok(!q.state().actions[0].remember);
    assert.equal(q.state().actions[0].phrase,undefined);
  }
});

test('a printed piece count cannot multiply a pack price or override a size', () => {
  for (const [text,id] of [
    ['8 steamed jumbo. shrimp','app:15'], ['ten onion. rings','app:6'], ['ten sugar. biscuits','app:13'],
    ['ten chicken. nugget','platter:6'], ['ten steamed. dumpling','app:20']
  ]) {
    const {q,rows}=setup();
    q.text(text,true);
    assert.deepEqual(rows(),[[id,1,id === 'platter:6' ? -1 : 0]],text);
  }
  for (const [text,id,qty] of [
    ['10 steamed dumpl','app:20',1], ['十个洋葱','app:6',1], ['两份洋葱','app:6',2]
  ]) {
    const {hints}=setup(), choices=hints.parse(text).nameChoices;
    assert.ok(choices.ids.includes(id));
    assert.equal(hints.choice(choices,id).qty,qty);
  }
  for (const text of ['nine steamed jumbo. shrimp','two large shrimp. roll']) {
    const {q,rows}=setup();
    q.text(text,true);
    assert.deepEqual(rows(),[],text);
  }
});

test('one recording can pause in a name, continue with other food, and keep the original transcript', () => {
  for (const [text,expected] of [
    ['Two Tayaki. Baby shrimp. Five chicken wings.',[['app:9',2,0],['wings:0',5,0]]],
    ['Two teriyaki. Baby shrimp on a stick.',[['app:9',2,0]]],
    ['Teriyaki, baby, shrimp.',[['app:9',1,0]]],
    ['Two teriyaki。Jumbo shrimp。',[['app:10',2,0]]],
    ['Two shrimp. Fried rice.',[['fr:5',2,-1]]],
    ['Three egg. Drop soup.',[['soup:1',3,-1]]]
  ]) {
    const {q,upload,rows}=setup();
    upload()(null,{text});
    assert.deepEqual(rows(),expected,text);
    assert.deepEqual(q.state().unknown,[],text);
    assert.equal(q.state().history[0].text,text);
    assert.equal(q.state().history.length,1);
    assert.ok(!q.state().actions[0].phrase);
  }
});

test('speakerphone can finish a name in a single turn and keep background speech out', () => {
  const {q,upload,rows}=setup();
  const turns=[{role:'customer',text:'Two tayaki. Baby shrimp.'},{role:'background',text:'Five orders of fries'}];
  upload()(null,{text:turns.map(t=>t.text).join('\n'),turns});
  assert.deepEqual(rows(),[['app:9',2,0]]);
  assert.deepEqual(q.state().unknown.map(u=>u.text),['Five orders of fries']);
});

test('a suffix after Continue or a repaired earlier upload inherits the original count just once', () => {
  for (const retry of [false,true]) {
    const {q,adopt,upload,rows,replies}=setup();
    const first=upload();
    if (retry) first('network');
    else {first(null,{text:'Two Tayaki'});adopt();}
    upload()(null,{text:'Baby shrimp'});
    if (retry) {
      assert.equal(q.state().busy,true);
      q.retry(q.state().errors[0].id);
      // Retry has a new callback. Ignore the failed upload's late response.
      first(null,{text:'One teriyaki'});
      assert.equal(q.state().busy,true);
      replies.at(-1)(null,{text:'Two Tayaki'});
    }
    assert.equal(q.state().busy,false);
    assert.deepEqual(rows(),[['app:9',2,0]]);
    assert.deepEqual(q.state().unknown,[]);
  }
});

test('different speakers, another item, a new number, a manual tap or an excluded word break a continuation', () => {
  for (const kind of ['role','unclear','manual','other','excluded','quantity','explicit']) {
    const {q,adopt,upload,book,rows}=setup();
    if (kind==='role') {
      upload()(null,{text:'Two teriyaki. Baby shrimp.',turns:[{text:'Two teriyaki',role:'customer'},{text:'Baby shrimp',role:'staff'}]});
    } else {
      q.text('Two Tayaki',true);
      const [u]=q.state().unknown;
      if (kind==='manual') q.manual(book.action({qty:1},'app:0'));
      if (kind==='unclear') q.text('[听不清]',true);
      if (kind==='other') q.text('One spring roll',true);
      if (kind==='excluded') q.resolveUnknown(u.key,u.text,[]);
      adopt();
      q.text(kind==='quantity'?'Three baby shrimp':kind==='explicit'?'Add baby shrimp':'Baby shrimp',true);
    }
    assert.deepEqual(rows().at(-1),['app:9',kind==='quantity'?3:1,0],kind);
    assert.equal(q.state().unknown.some(u=>/^Two /i.test(u.text)),kind!=='excluded',kind);
  }
});

test('ingredient references, unclear edits, address-like words, split orders and condiments are not skewer orders', () => {
  const {hints}=setup();
  for (const s of ['no baby shrimp','without baby shrimp','not baby shrimp','two bottles of baby shrimp',
    'baby shrimp fried rice','baby shrimp lo mein','chicken with baby shrimp','shrimp roll and baby shrimp',
    'cancel teriyaki','三份炒饭配小虾串','不要虾串','海阿给被冰给我','pepper','salt','cheese','ketchup','100 baby shrimp']) {
    assert.equal(hints.parse(s),null,s);
  }
});

test('a previously corrected alias wins, while explicit chicken platter sides use their menu options', () => {
  const {book,q,rows}=setup();
  book.learn('baby shrimp','app:3',true);
  q.text('Two baby shrimp',true);
  assert.deepEqual(rows(),[['app:3',2,0]]);
  for (const [phrase,opt] of [['chicken teriyaki platter',-1],['Tayaki chicken with fried rice',1]]) {
    const result=platter.parse(menu,{lines:[]},phrase);
    assert.equal(result.actions[0].id,'platter:15');
    assert.equal(result.actions[0].opt,opt);
  }
});
