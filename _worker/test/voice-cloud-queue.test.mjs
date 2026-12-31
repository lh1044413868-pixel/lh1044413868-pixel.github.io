import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import queue from '../../voice-queue.js';

const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const menu = JSON.parse(html.match(/<script id="menu"[^>]*>([\s\S]+?)<\/script>/)[1]);
const row = (...actions) => ({actions, unmatched:[], ideas:[]});
const add = (id, opt = 0) => ({id, op:'add', target:-1, qty:1, opt, zh:'', en:''});
const ids = q => q.state().actions.map(a => a.id);

function session(options = {}) {
  const reviews = [], uploads = [], calls = [], updates = [];
  const q = queue.create({
    menu, original:[],
    split(text, turns) { return turns || text.split('|').map(text=>({text})); },
    transcribe(blob, name, done, phone) { uploads.push({blob, name, done, phone}); },
    review(parts, ctx, done) { reviews.push({parts, ctx, done}); },
    parse(text, ctx, local, done, part) {
      calls.push({text,ctx,local,part});
      done(null, local ? row(add('app:3')) : part.cloud);
    },
    onChange(s) { updates.push(s); },
    ...options
  });
  function record() { q.audio(new Blob(['audio']), 'voice.wav', true); }
  return {q, reviews, uploads, calls, updates, record};
}

test('one menu review precedes every clause, in recording order, with pending sizes and staff taps', () => {
  const {q,reviews,uploads,calls,record} = session();
  record();
  q.manual(add('app:0'));
  record();
  uploads[1].done(null,{text:'egg roll'});
  assert.equal(reviews.length,0);
  uploads[0].done(null,{text:'cheese fry|wonton'});
  assert.equal(reviews.length,1);
  assert.equal(q.state().history[0].ai,'reviewing');
  assert.deepEqual(reviews[0].parts.map(p=>p.text),['cheese fry','wonton']);
  assert.deepEqual(reviews[0].ctx.lines,[]);
  assert.deepEqual(calls,[]);
  assert.equal(q.state().busy,true);
  assert.deepEqual(ids(q),['app:0']);
  reviews[0].done(null,[row(add('app:8',-1)),row(add('soup:0',-1))]);
  assert.equal(reviews.length,2);
  assert.deepEqual(reviews[1].ctx.lines.map(l=>[l.id,l.pending]),[['app:8',true],['soup:0',true],['app:0',false]]);
  assert.equal(calls[1].ctx.lines[0].id,'app:8');
  reviews[1].done(null,[row(add('app:2'))]);
  assert.deepEqual(ids(q),['app:8','soup:0','app:0','app:2']);
  assert.deepEqual(q.state().history.map(r=>r.ai),['done','done']);
  assert.equal(q.state().busy,false);
  q.text('local',true);
  assert.equal(q.state().history[2].ai,undefined);
  assert.equal(reviews.length,2);
  assert.equal(calls.at(-1).local,true);
});

test('speakerphone turns keep positions but hide background, uncertain speech and chatter from the review', () => {
  const {q,reviews,uploads,calls,record} = session();
  record();
  const turns = [
    {text:'spring roll',role:'customer'}, {text:'旁人说的话',role:'background'},
    {text:'thanks',role:'staff',chatter:true}, {text:'[听不清]',role:'unknown',uncertain:true},
    {text:'one shrimp roll',role:'customer'}
  ];
  uploads[0].done(null,{text:turns.map(t=>t.text).join('\n'),turns});
  assert.equal(uploads[0].phone,true);
  assert.deepEqual(reviews[0].parts,turns.map((t,i)=>({
    text:i===0 || i===4 ? t.text : '',role:t.role,chatter:i===2,uncertain:i===1 || i===3
  })));
  reviews[0].done(null,turns.map((t,i)=>row(add(i===0 ? 'app:0' : 'app:3'))));
  assert.deepEqual(calls.map(c=>c.text),['spring roll','one shrimp roll']);
  assert.deepEqual(ids(q),['app:0','app:3']);
  assert.deepEqual(q.state().unknown.map(u=>u.text),['旁人说的话','[听不清]']);
});

test('a failed multi-dish review keeps the original clip and retries only its transcript once', () => {
  const {q,reviews,uploads,calls,record} = session();
  record();
  uploads[0].done(null,{text:'one|two|three'});
  reviews[0].done('network');
  assert.deepEqual(calls,[]);
  assert.deepEqual(ids(q),[]);
  assert.equal(q.state().busy,true);
  assert.equal(q.state().waiting,0);
  assert.equal(q.state().history[0].ai,'failed');
  assert.equal(q.state().errors.length,1);
  const [{id,text}] = q.state().errors;
  assert.equal(text,'one|two|three');
  assert.equal(q.clip(id),uploads[0].blob);
  assert.equal(q.adopt([],null,[]),false);
  q.text('later',false);
  reviews[1].done(null,[row(add('app:9'))]);
  assert.deepEqual(ids(q),['app:9']);
  q.retry(id);
  q.retry(id);
  assert.equal(uploads.length,1);
  assert.equal(reviews.length,3);
  assert.deepEqual(reviews[2].parts,reviews[0].parts);
  reviews[2].done(null,['app:0','app:2','app:3'].map(id=>row(add(id))));
  assert.deepEqual(ids(q),['app:0','app:2','app:3','app:9']);
  assert.equal(reviews.length,3);
  assert.equal(q.state().history.length,2);
  assert.equal(q.state().busy,false);
});

test('a keyboard replacement for a failed recording replaces all its clauses and gets a fresh review', () => {
  const {q,reviews,uploads,calls,record} = session();
  record();
  uploads[0].done(null,{text:'a|b|c',turns:['a','b','c'].map(text=>({text,role:'customer'}))});
  reviews[0].done('ai_timeout');
  const [{id}] = q.state().errors;
  q.manual(add('app:0'));
  q.retry(id,'fixed|new');
  assert.deepEqual(reviews[1].parts.map(p=>p.text),['fixed','new']);
  assert.deepEqual(calls,[]);
  assert.equal(q.state().history[0].text,'fixed|new');
  assert.equal(q.state().history[0].turns,undefined);
  reviews[1].done(null,[row(add('app:3')),row(add('app:9'))]);
  assert.deepEqual(ids(q),['app:3','app:9','app:0']);
  assert.deepEqual(calls.map(c=>c.text),['fixed','new']);
  assert.equal(reviews.length,2);
  assert.equal(uploads.length,1);
  record();
  uploads[1].done('ai_audio');
  q.retry(q.state().errors[0].id,'corrected');
  assert.equal(uploads.length,2);
  reviews[2].done(null,[row(add('app:4'))]);
  assert.deepEqual(ids(q),['app:3','app:9','app:0','app:4']);
  assert.equal(q.state().busy,false);
});

test('a repaired earlier recording cannot redirect a cached cancellation to another dish', () => {
  const {q,reviews} = session();
  q.text('first',false);
  reviews[0].done('network');
  q.manual(add('app:0'));
  q.text('cancel that',false);
  assert.equal(reviews[1].ctx.lines[0].id,'app:0');
  reviews[1].done(null,[row({id:'',op:'remove',target:0,opt:-1,qty:0,zh:'',en:''})]);
  assert.deepEqual(ids(q),['app:0']);
  q.retry(q.state().errors[0].id);
  reviews[2].done(null,[row(add('app:3'))]);
  assert.deepEqual(ids(q),['app:3','app:0']);
  assert.deepEqual(q.state().unknown.map(u=>u.text),['cancel that']);
  assert.equal(reviews.length,3);
});

test('changed context on retry withdraws a fuzzy inference without charging for another review', () => {
  const {q,reviews} = session({
    parse(text, ctx, local, done, part) {
      const result = part.cloud;
      if (result.recognized) done(null,{...row(add('app:8',-1)),nameMatch:true});
      else done(null,result);
    }
  });
  q.text('first',false);
  reviews[0].done('network');
  q.text('chiz frize',false);
  reviews[1].done(null,[{...row(),unmatched:['chiz frize'],recognized:{id:'app:8',qty:1}}]);
  q.retry(q.state().errors[0].id);
  reviews[2].done(null,[row(add('app:3'))]);
  assert.deepEqual(ids(q),['app:3']);
  assert.deepEqual(q.state().unknown.map(u=>u.text),['chiz frize']);
  assert.equal(reviews.length,3);
});

test('a batch retry does not duplicate a later in-flight review or turn an empty reply into an addition', () => {
  const {q,reviews,calls} = session();
  q.text('spring roll',false);
  q.text('shrimp roll',false);
  q.text('which soup',false);
  reviews[0].done('network');
  reviews[1].done('ai_busy');
  const failed = q.state().errors.map(e=>e.id);
  assert.equal(failed.length,2);
  q.retryAll(failed);
  q.retryAll(failed);
  assert.equal(reviews.length,3);
  assert.equal(calls.length,0);
  reviews[2].done(null,[{actions:[],unmatched:['which soup'],ideas:['soup:0']}]);
  reviews[3].done(null,[row(add('app:0'))]);
  reviews[4].done(null,[row(add('app:3'))]);
  assert.equal(reviews.length,5);
  assert.deepEqual(calls.map(c=>c.text),['spring roll','shrimp roll','which soup']);
  assert.deepEqual(calls[2].part.cloud.ideas,['soup:0']);
  assert.deepEqual(ids(q),['app:0','app:3']);
  assert.deepEqual(q.state().unknown.map(u=>u.text),['which soup']);
  assert.equal(q.state().busy,false);
});

test('malformed review rows cannot shift dishes, double replies and late completions are ignored', () => {
  const {q,reviews,calls,updates} = session();
  q.text('one|two',false);
  reviews[0].done(null,[row(add('app:0'))]);
  assert.equal(q.state().errors[0].error,'ai_invalid');
  reviews[0].done(null,[row(),row()]);
  assert.deepEqual(calls,[]);
  q.retry(q.state().errors[0].id);
  const updatesBeforeClose = updates.length;
  q.close();
  reviews[1].done(null,[row(add('app:0')),row(add('app:3'))]);
  assert.deepEqual(calls,[]);
  assert.deepEqual(q.state().history,[]);
  assert.equal(updates.length,updatesBeforeClose);
});
