import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { understand } from '../ai.mjs';

const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const menu = JSON.parse(html.match(/<script id="menu"[^>]*>([\s\S]+?)<\/script>/)[1]);
const audio = new File(['mock'], 'order.wav', {type:'audio/wav'});
const add = (id, spoken, opt = -1) => ({op:'add', id, target:-1, qty:1, opt, spoken, zh:'', en:''});

function mockProvider(t, transcript, actions) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, {body}) => {
    if (url.endsWith('/audio/transcriptions')) {
      calls.push(body.get('prompt'));
      return Response.json({text:transcript});
    }
    calls.push(JSON.parse(body));
    const text = JSON.stringify({actions, unmatched:[]});
    return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text}]}]});
  });
  return calls;
}

test('preserve the two fixed terms without providing dish mappings to transcription', async t => {
  const phrase = '大七 FiVe，再来分FIVE';
  const calls = mockProvider(t, phrase, [add('app:8', '大'), add('app:7', '')]);
  const result = await understand({key:'mock', menu, audio});
  assert.match(calls[0], /七 five.*分 five.*仅听到/);
  assert.doesNotMatch(calls[0], /fries|薯条|叉休凡/i);
  assert.match(calls[1].instructions, /七five.*app:8.*分five.*app:7/);
  assert.deepEqual(JSON.parse(calls[1].input), {text:phrase, lines:[]});
  assert.equal(result.text, phrase);
  assert.deepEqual(result.actions.map(a => [a.id,a.qty,a.opt]), [['app:8',1,1],['app:7',1,-1]]);
});

test('only the quoted plain-fries shorthand resolves a platter side', async t => {
  const phrase = '鸡翅配分 five，鸡翅配七five';
  mockProvider(t, phrase, [add('platter:0','配分 five',4), add('platter:0','配七five',2)]);
  const result = await understand({key:'mock', menu, audio});
  assert.deepEqual(result.actions.map(a => a.opt), [2,-1]);
});

test('unrelated quantities do not trigger shorthand instructions', async t => {
  const calls = mockProvider(t, 'Five spring rolls', [{...add('app:0',''),qty:5}]);
  const result = await understand({key:'mock', menu, audio});
  assert.doesNotMatch(calls[1].instructions, /[七分]\s*five/i);
  assert.equal(result.actions[0].qty, 5);
});

test('an empty transcription never becomes an order', async t => {
  const calls = mockProvider(t, '  ', []);
  await assert.rejects(understand({key:'mock', menu, audio}), {code:'ai_audio'});
  assert.equal(calls.length, 1);
});
