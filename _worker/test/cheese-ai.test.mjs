import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {understand} from '../ai.mjs';
import {phoneTranscript} from '../speakers.mjs';
import order from '../../order-engine.js';

const html = readFileSync(new URL('../../index.html',import.meta.url),'utf8');
const menu = JSON.parse(html.match(/<script id="menu"[^>]*>([\s\S]+?)<\/script>/)[1]);
const add = (id,source,spoken='',qty=1) => ({op:'add',target:-1,id,source,spoken,opt:-1,qty,zh:'',en:''});
const parse = text => understand({key:'mock',menu,text});
function provider(t) {
  const mock = {calls:[],transcript:'',turns:[],actions:[]};
  t.mock.method(globalThis,'fetch', async (url,{body})=>{
    if (url.endsWith('/audio/transcriptions')) {
      mock.calls.push(body);
      return Response.json({text:mock.transcript});
    }
    const params = JSON.parse(body);
    mock.calls.push(params);
    const result = params.text.format.name === 'phone_turns' ? {turns:mock.turns} : {actions:mock.actions,unmatched:[]};
    return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(result)}]}]});
  });
  return mock;
}

test('both transcription prompts distinguish fry from fries, preserve silence and keep raw speech unchanged',async t=>{
  const mock = provider(t);
  const bytes = new Uint8Array(32044);
  bytes.set(new TextEncoder().encode('RIFF    WAVE'));
  const audio = new File([bytes],'order.wav',{type:'audio/wav'});
  await assert.rejects(understand({key:'mock',menu,audio,transcribeOnly:true}),{code:'ai_audio'});
  assert.equal(await phoneTranscript('mock',audio),null);
  assert.equal(mock.calls[0].getAll('keywords[]').length,20);
  for (const prompt of [mock.calls[0].get('prompt'),mock.calls[1].instructions]) {
    assert.match(prompt,/\bcheese fry\b/i);
    assert.match(prompt,/\bcheese fries\b/i);
    assert.match(prompt,/cheese steak/i);
    assert.match(prompt,/teriyaki/i);
    assert.match(prompt,/baby shrimp/i);
    assert.match(prompt,/jumbo shrimp/i);
    assert.match(prompt,/静音|silence/i);
  }
  mock.transcript = 'One cheese fry.';
  mock.turns = [{role:'customer',text:mock.transcript}];
  assert.deepEqual(await understand({key:'mock',menu,audio,transcribeOnly:true}),{text:mock.transcript});
  assert.deepEqual(await phoneTranscript('mock',audio),{text:mock.transcript,turns:mock.turns});
  assert.equal(mock.calls.length,4);
});

test('single, plural and punctuated names share the menu item and still need a size',async t=>{
  const mock = provider(t);
  for (const text of ['cheese fry','Cheese Fries','cheese. Fries','cheese, fry','cheese-fry',
    'cheese frys','cheese french fries','cheese 薯条','fries with cheese']) {
    mock.actions = [add('app:8',text)];
    const result = await parse(text);
    const sent = mock.calls.at(-1);
    assert.equal(JSON.parse(sent.input).text,'cheese fries',text);
    assert.match(sent.instructions,/Cheese fry、Cheese fries/);
    assert.deepEqual(result.actions.map(a=>[a.id,a.qty,a.opt]),[['app:8',1,-1]],text);
    assert.deepEqual(result.unmatched,[],text);
    assert.equal(result.rawText || result.text,text);
    assert.throws(()=>order.apply(menu,[],result.actions),/规格/);
  }
  mock.actions = [add('app:8','three large cheese fries','large',3)];
  const result = await parse('three large cheese fry');
  const ticket = order.apply(menu,[],result.actions);
  const dish = menu.find(c=>c.id==='app').items[8];
  assert.deepEqual(ticket.lines.map(l=>[l.en,l.n,l.p]),[[dish.en,3,dish.o[1].p]]);
});

test('a shortened or missing quote cannot turn cheese fries into plain fries or Cheese Steak',async t=>{
  const mock = provider(t);
  for (const [text,source] of [
    ['cheese fry','fries'],['cheese, fries','fries'],['cheese fries',undefined],
    ['芝士薯条','薯条'],['七 five','five'],['three fries with cheese','fries']
  ]) for (const id of ['app:7','steak:2']) {
    mock.actions = [add(id,source)];
    const result = await parse(text);
    assert.deepEqual(result.actions,[],text+' → '+id);
    assert.ok(result.unmatched.length,text);
  }
  mock.actions = [add('app:8','薯条')];
  assert.equal((await parse('芝士薯条')).actions[0].id,'app:8');
  mock.actions = [add('app:7','fries'),add('drink:1','one Sprite')];
  const mixed = await parse('One cheese fry and one Sprite');
  assert.deepEqual(mixed.actions.map(a=>a.id),['drink:1']);
  assert.ok(mixed.unmatched.length);
});

test('plain fries, Cheese Steak and Cheese Fries can be three separate requests',async t=>{
  const mock = provider(t);
  mock.actions = [add('steak:2','one Cheese Steak'),add('app:7','small fries','small'),
    add('app:8','large cheese fries','large')];
  const result = await parse('one Cheese Steak, small fries and large cheese fry');
  assert.deepEqual(result.actions.map(a=>[a.id,a.opt]),[['steak:2',0],['app:7',0],['app:8',1]]);
  assert.deepEqual(result.unmatched,[]);
  mock.actions = [add('steak:2','cheese steak'),add('app:8','fries')];
  const wrong = await parse('cheese steak and fries');
  assert.deepEqual(wrong.actions.map(a=>a.id),['steak:2']);
  assert.ok(wrong.unmatched.length);
});

test('a kids meal side is never billed again even when the provider proposes a second line',async t=>{
  const mock = provider(t);
  for (const [text,side,noun] of [
    ['kids nuggets with cheese fry','with cheese fry','fries'],
    ['kids nuggets with cheese, fries','with cheese fries','cheese fries'],
    ['kids nuggets, with cheese fry','with cheese fry','cheese fries'],
    ['儿童餐鸡块配芝士薯条','配芝士薯条','薯条'],
    ['儿童餐鸡块配七 five','配七 five','七 five']
  ]) {
    mock.actions = [add('kids:1',text,side),add('app:8',noun)];
    const result = await parse(text);
    assert.deepEqual(result.actions.map(a=>[a.id,a.opt]),[['kids:1',2]],text);
    assert.equal(order.apply(menu,[],result.actions).lines.length,1);
    assert.ok(result.unmatched.length);
  }
  mock.actions = [add('kids:1','fries','fries')];
  const short = await parse('kids nuggets with cheese fry');
  assert.equal(short.actions[0].opt,-1);
  mock.actions = [add('kids:1','kids nuggets with cheese fries','with cheese fries'),
    add('app:8','one large cheese fries','large')];
  const extra = await parse('kids nuggets with cheese fries and one large cheese fry');
  assert.deepEqual(extra.actions.map(a=>[a.id,a.opt]),[['kids:1',2],['app:8',1]]);
  assert.deepEqual(extra.unmatched,[]);
});
