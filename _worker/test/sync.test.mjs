import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import order from '../../order-engine.js';
import local from '../../local-order.js';
import spoken from '../../spoken.js';
import words from '../../words.js';
import sync from '../../word-sync.js';

const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const menu = JSON.parse(html.match(/<script id="menu"[^>]*>([\s\S]+?)<\/script>/)[1]);

function register(data = new Map(), cloud = false) {
  const storage = {
    getItem: k => data.get(k) ?? null,
    setItem: (k,v) => data.set(k,v),
    removeItem: k => data.delete(k)
  };
  const requests = [], states = [];
  const book = words.create(menu, local, storage, {cloud});
  const device = sync.create(book, storage, (body, done) => {
    requests.push({body:structuredClone(body), done});
  }, s => states.push(s.status), words);
  return {device, data, book, requests, states};
}

test('cloud-only registers import a legacy word once and never give an old disk entry priority', () => {
  const old = register();
  old.book.learn('叉休凡','fr:2',true);
  old.data.delete('wcw-word-sync-v1');
  const legacy = old.data.get('wcw-words-v1');
  const tablet = register(old.data,true);
  const resolve = () => tablet.book.resolve('叉休凡',[]);
  assert.equal(resolve(),null);
  tablet.device.refresh();
  let seen;
  tablet.device.beforeReview(()=>{seen = resolve().actions[0].id;});
  assert.equal(seen,undefined);
  assert.equal(tablet.requests.length,1);
  assert.deepEqual(tablet.requests[0].body.changes,[{op:'import',alias:'叉休凡',base:0,id:'fr:2',ready:true}]);
  tablet.requests[0].done(null,{version:5,rows:[{alias:'叉休凡',id:'fr:4',ready:true}],conflict:true});
  assert.equal(seen,'fr:4');
  assert.equal(old.data.get('wcw-words-v1'),legacy);
  tablet.device.refresh();
  tablet.device.beforeReview(()=>{seen = resolve();});
  tablet.requests[1].done('network');
  assert.equal(seen,null);
  const reopen = register(old.data,true);
  assert.equal(reopen.book.resolve('叉休凡',[]),null);
  reopen.device.beforeReview(()=>{seen = true;});
  assert.deepEqual(reopen.requests[0].body,{});
  reopen.device.stop();
  reopen.requests[0].done(null,{version:6,rows:[{alias:'叉休凡',id:'fr:5',ready:true}]});
  assert.equal(seen,null);
  assert.deepEqual(reopen.book.list(),[]);
});

test('only an unsent correction and sync progress persist, and a cloud acknowledgement enables it once', () => {
  const pc = register(new Map(),true);
  pc.device.learn([{alias:'叉休凡',id:'fr:4',corrected:true,qty:2,note:'ignore'}]);
  assert.deepEqual(pc.book.list(),[]);
  pc.requests[0].done('network');
  pc.device.stop();
  assert.deepEqual([...pc.data.keys()],['wcw-word-sync-v1']);
  const again = register(pc.data,true);
  assert.deepEqual(again.book.list(),[]);
  again.device.beforeReview(()=>{});
  assert.deepEqual(again.requests[0].body,{changes:[{op:'correct',alias:'叉休凡',id:'fr:4',base:0}]});
  const ready = {version:1,rows:[{alias:'叉休凡',id:'fr:4',ready:true}]};
  again.requests[0].done(null,ready);
  assert.deepEqual(JSON.parse(pc.data.get('wcw-word-sync-v1')),{version:1,changes:[]});
  assert.equal(pc.data.has('wcw-words-v1'),false);
  assert.equal(again.book.resolve('叉休凡',[]).actions[0].id,'fr:4');
  again.device.stop();
  assert.deepEqual(again.book.list(),[]);
  const ipad = register(new Map(),true);
  ipad.device.refresh();
  ipad.requests[0].done(null,ready);
  const action = ipad.book.resolve('两份小叉休凡',[]).actions[0];
  assert.deepEqual([action.id,action.qty,action.opt],['fr:4',2,0]);
  ipad.device.forget('叉休凡');
  ipad.requests[1].done(null,{version:2,rows:[]});
  assert.equal(ipad.book.resolve('叉休凡',[]),null);
  assert.deepEqual([...ipad.data.keys()],['wcw-word-sync-v1']);
});

test('corrections are queued until acknowledged, even across reload, without entire order data', () => {
  const a = register();
  a.device.learn([{alias:'叉休凡', id:'fr:4', corrected:true, note:'unrelated', qty:7}]);
  assert.deepEqual(a.requests[0].body, {changes:[{alias:'叉休凡',id:'fr:4',op:'correct',base:0}]});
  a.requests[0].done('network');
  assert.equal(a.states.at(-1),'offline');
  a.device.stop();
  const b = register(a.data);
  b.device.refresh();
  assert.deepEqual(b.requests[0].body, a.requests[0].body);
  const snapshot = {version:1, rows:[{alias:'叉休凡',id:'fr:4',ready:true}],conflict:false};
  b.requests[0].done(null,snapshot);
  const tablet = register();
  tablet.device.refresh();
  tablet.requests[0].done(null,snapshot);
  const match = tablet.book.resolve('两份小叉休凡', []).actions[0];
  assert.deepEqual([match.id,match.opt,match.qty],['fr:4',0,2]);
  b.device.refresh();
  assert.deepEqual(b.requests[1].body,{});
  b.requests[1].done(null,{version:2,rows:[],conflict:false});
  assert.deepEqual(b.book.list(),[]);
  assert.equal(register(b.data).book.resolve('一份叉休凡', []),null);
});

test('a delete during an in-flight save stays deleted and is sent against the new revision', () => {
  const {book,device,requests} = register();
  device.learn([{alias:'叉休凡', id:'fr:2', corrected:true}]);
  device.forget('叉休凡');
  requests[0].done(null,{version:3,rows:[{alias:'叉休凡',id:'fr:2',ready:true}]});
  assert.deepEqual(book.list(),[]);
  assert.deepEqual(requests[1].body, {changes:[{op:'forget',alias:'叉休凡',base:3}]});
  requests[1].done(null,{version:4,rows:[]});
  device.refresh();
  assert.deepEqual(requests[2].body,{});
  device.stop();
  requests[2].done(null,{version:5,rows:[{alias:'叉休凡',id:'fr:4',ready:true}]});
  assert.deepEqual(book.list(),[]);
});

test('an old device imports once and cannot publish the same deleted row on every login', () => {
  const data = new Map();
  const {book} = register(data);
  book.learn('虾休凡','fr:5',true);
  data.delete('wcw-word-sync-v1');
  const first = register(data);
  first.device.refresh();
  assert.deepEqual(first.requests[0].body.changes,[{op:'import', alias:'虾休凡', base:0, id:'fr:5', ready:true}]);
  first.requests[0].done(null,{version:10,rows:[],conflict:true});
  assert.equal(first.states.at(-1),'conflict');
  const later = register(data);
  later.device.refresh();
  assert.deepEqual(later.requests[0].body,{});
  assert.deepEqual(later.book.list(),[]);
});

test('seasonings and fixed spellings are not shared as learned dish names', () => {
  for (const s of ['salt pepper cajun','salt pepper ketchup','番茄酱','胡椒','盐','分five','七 FIVE','芝士薯条','不要加盐']) {
    assert.equal(words.safe(s),false,s);
  }
});

test('repeated quantity, cheese fries and condiments resolve together with no assumed size', () => {
  const source = "One chicken broccoli with combo, three, three five with cheese, and five chicken wings, and salt pepper cajun. That's it.";
  const parsed = local.parse(menu,[],spoken.normalize(source));
  assert.deepEqual(parsed.unmatched,[]);
  assert.deepEqual(parsed.actions.map(a=>[a.id,a.qty,a.opt,a.en]),[
    ['combo:0',1,0,''],['app:8',3,-1,''],['wings:0',5,0,'Salt, Pepper, Ketchup']
  ]);
  assert.throws(()=>order.apply(menu, [], parsed.actions),/规格/);
  parsed.actions[1].opt = 0;
  assert.equal(order.apply(menu, [], parsed.actions).subtotal,32.75);
  parsed.actions[1].opt = 1;
  assert.equal(order.apply(menu, [], parsed.actions).subtotal,41.75);
  for (const phrase of ['三个薯条 加cheese','三个薯条加芝士','three fries with cheese','three, three five with cheese']) {
    assert.deepEqual(local.parse(menu, [], spoken.normalize(phrase)).actions.map(a=>[a.id,a.qty,a.opt]),[['app:8',3,-1]]);
  }
  for (const phrase of ['one cheese steak','fries with cheese steak','five chicken wings','salt pepper Cajun seasoning','fries without cheese','fries with extra cheese']) {
    assert.equal(spoken.normalize(phrase),phrase);
  }
});
