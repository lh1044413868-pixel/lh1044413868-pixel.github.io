import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { understand, translateNote } from '../ai.mjs';
import order from '../../order-engine.js';

const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const menu = JSON.parse(html.match(/<script id="menu"[^>]*>([\s\S]+?)<\/script>/)[1]);
const audio = new File(['mock'], 'order.wav', {type:'audio/wav'});
const add = (id, spoken, opt = -1) => ({op:'add', id, target:-1, qty:1, opt, spoken, zh:'', en:''});

function mockProvider(t, transcript, actions, note) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, {body}) => {
    if (url.endsWith('/audio/transcriptions')) {
      calls.push(body.get('prompt'));
      return Response.json({text:transcript});
    }
    calls.push(JSON.parse(body));
    const text = JSON.stringify(note || {actions, unmatched:[]});
    return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text}]}]});
  });
  return calls;
}

test('preserve the two fixed terms without providing dish mappings to transcription', async t => {
  const phrase = '大七 FiVe，再来分FIVE';
  const calls = mockProvider(t, phrase, [add('app:8', '大'), add('app:7', '')]);
  const result = await understand({key:'mock', menu, audio});
  assert.match(calls[0], /七 five.*分 five.*仅听到/);
  assert.match(calls[0], /fries with cheese/i);
  assert.doesNotMatch(calls[0], /薯条|叉休凡|app:[78]/i);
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

test('a long conversation is passed to menu parsing in full, including later additions', async t => {
  const text = 'Let me think about that for a minute. '.repeat(140) + 'And one spring roll.';
  const calls = mockProvider(t, text, Array.from({length:25}, () => add('app:0','',0)));
  const result = await understand({key:'mock',menu,audio});
  assert.equal(JSON.parse(calls[1].input).text, text);
  assert.equal(result.text,text);
  assert.equal(result.actions.length,25);
});

test('a parser failure after successful transcription preserves the words, never an automatic retry', async t => {
  const original = 'Two large fries, a small wonton soup, and one spring roll.';
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (url) => {
    calls++;
    if (url.endsWith('/audio/transcriptions')) return Response.json({text:original});
    return Response.json({error:{code:'timeout'}},{status:504});
  });
  await assert.rejects(understand({key:'mock',menu,audio}),{code:'ai_timeout',transcript:original});
  assert.equal(calls,2);
});

const three = {zh:'盐、胡椒、番茄酱', en:'Salt, Pepper, Ketchup'};
const wing = {...add('wings:0','',0), qty:5};
const current = order.apply(menu, [], [{...wing, zh:'不要葱', en:'No Scallions'}]).lines;
const change = {op:'update',target:0,id:'',opt:-1,spoken:'',qty:0};

test('seasonings stay on the five wings without changing quantity or price', async t => {
  const calls = mockProvider(t, '五只炸鸡翅 salt pepper ketchup', [{...wing,...three}]);
  const result = await understand({key:'mock',menu,audio});
  assert.match(calls[0], /salt, pepper, ketchup/);
  assert.match(calls[1].instructions, /Ketchup on the Side/);
  const ticket = order.apply(menu, [], result.actions);
  assert.equal(ticket.subtotal, 7.50);
  assert.equal(ticket.lines.length, 1);
  assert.equal(ticket.lines[0].note, '盐、胡椒、番茄酱 / Salt, Pepper, Ketchup');
});

test('standalone seasoning updates retain old notes, prices, and quantities', async t => {
  mockProvider(t, '盐 pepper ketchup', [{...change,...three}]);
  const result = await understand({key:'mock', menu, lines:current, audio});
  const [row] = order.apply(menu, current, result.actions).lines;
  assert.deepEqual(row, {...current[0],note:'不要葱、盐、胡椒、番茄酱 / No Scallions, Salt, Pepper, Ketchup'});
});

test('seasonings without a unique target cannot create or select a dish', async t => {
  mockProvider(t, '不要 salt、pepper 多放、番茄酱另放', [{...wing,...three}]);
  for (const lines of [[],current,[...current,...current]]) {
    const result = await understand({key:'mock',menu,lines,audio});
    assert.deepEqual(result.actions, []);
    assert.ok(result.unmatched.length);
  }
});

test('each portion keeps its own modifiers and original size', async t => {
  const a = add('app:7','大',1);
  mockProvider(t, '两份大分 five，一个不要 salt，一个 extra pepper，番茄酱另放', [
    {...a,zh:'不要盐',en:'No Salt'},
    {...a,zh:'多放胡椒、番茄酱另放',en:'Extra Pepper, Ketchup on the Side'}
  ]);
  const result = await understand({key:'mock',menu,audio});
  const ticket = order.apply(menu,[],result.actions);
  assert.deepEqual(ticket.lines.map(l => [l.n,l.opt,l.note]), [
    [1,'大 Lg','不要盐 / No Salt'],[1,'大 Lg','多放胡椒、番茄酱另放 / Extra Pepper, Ketchup on the Side']
  ]);
});

test('Pepper Steak remains a menu name', async t => {
  const calls = mockProvider(t,'One large pepper steak with onion', [add('beef:2','large',1)]);
  const result = await understand({key:'mock',menu,audio});
  assert.match(calls[1].instructions,/Pepper Steak/);
  const [row] = order.apply(menu, [], result.actions).lines;
  assert.equal(row.zh,'青椒牛');
  assert.equal(row.note,'');
});

test('Ketchup or 番茄酱 cannot turn into Cajun or 卡真', async t => {
  mockProvider(t, '', [{...wing,zh:'椒盐卡真',en:'Salt Pepper Cajun'}]);
  for (const text of ['五只鸡翅 salt pepper ketchup','五只炸鸡翅，盐胡椒番茄酱']) {
    const result = await understand({key:'mock', menu, text});
    assert.equal(result.text, text);
    assert.deepEqual(result.actions, []);
    assert.match(result.unmatched[0],/Ketchup.*Cajun/);
  }
});

test('never autocorrect a genuine Cajun order to ketchup', async t => {
  const text = '五只鸡翅 salt pepper Cajun seasoning';
  mockProvider(t, text, [{...wing,...three}]);
  const result = await understand({key:'mock', menu, audio});
  assert.equal(result.text, text);
  assert.deepEqual(result.actions, []);
  assert.ok(result.unmatched.length);
});

test('mixed-language condiment translation produces two complete strings', async t => {
  const output = {zh:'少盐、多放胡椒、番茄酱另放',en:'Less Salt, Extra Pepper, Ketchup on the Side'};
  const calls = mockProvider(t, '', [], output);
  assert.deepEqual(await translateNote('mock','少 salt，extra pepper，ketchup 另放'),output);
  assert.deepEqual(calls[0].text.format.schema.required,['zh','en']);
  assert.equal(calls[0].store,false);
});

test('manual translation also rejects substituting Cajun for ketchup', async t => {
  mockProvider(t, '', [], {translation:'Cajun'});
  await assert.rejects(translateNote('mock','番茄酱'),{code:'ai_invalid'});
});

test('translation keeps the original single-language kitchen note', async t => {
  const calls = mockProvider(t, '', [], {translation:'番茄酱另放'});
  const note = 'KETCHUP on the side';
  assert.deepEqual(await translateNote('mock',note),{zh:'番茄酱另放', en:note});
  assert.deepEqual(calls[0].text.format.schema.required,['translation']);
});

test('a corrected order keeps its source for review but sends only the corrected text', async t => {
  const source = "One chicken broccoli with combo, three, three five with cheese, and five chicken wings, and salt pepper cajun. That's it.";
  const text = "One chicken broccoli with combo, three cheese fries, and five chicken wings, and salt pepper ketchup. That's it.";
  const calls = mockProvider(t,source,[add('combo:0','combo',0), {...add('app:8',''),qty:3}, {...wing,...three}]);
  const proposal = await understand({key:'mock',menu,audio});
  assert.equal(proposal.rawText,source);
  assert.equal(proposal.text,text);
  assert.deepEqual(JSON.parse(calls[1].input),{text, lines:[]});
  assert.deepEqual(proposal.actions.map(a=>[a.id,a.qty,a.opt,a.en]),[
    ['combo:0',1,0,''],['app:8',3,-1,''],['wings:0',5,0,three.en]
  ]);
  assert.throws(() => order.apply(menu,[],proposal.actions),/规格/);
});

test('no rawText when nothing changed, genuine Cheese Steak is still on the menu', async t => {
  const text = 'One cheese steak';
  mockProvider(t,text,[add('steak:2','',0)]);
  const result = await understand({key:'mock',menu,audio});
  assert.equal('rawText' in result,false);
  assert.equal(result.text,text);
  assert.equal(result.actions[0].id,'steak:2');
});

for (const [text,id] of [['three fries with cheese','steak:2'],['One cheese steak','app:8']]) {
  test('reject model confusion between Cheese Fries and Cheese Steak for ' + text, async t => {
    mockProvider(t,text,[add(id,'',0)]);
    const result = await understand({key:'mock',menu,audio});
    assert.deepEqual(result.actions,[]);
    assert.ok(result.unmatched.length);
  });
}
