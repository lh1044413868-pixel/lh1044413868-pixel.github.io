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

test('cheese fries are a single kids side, including the store shorthand', async t => {
  const actions = [add('kids:0','配七 five',0), add('kids:1','with cheese fries',1), add('kids:2','配薯条',2)];
  mockProvider(t, '儿童餐鸡翅配七 five，kids nuggets with cheese fries，儿童餐炸带子配薯条', actions);
  const result = await understand({key:'mock',menu,audio});
  assert.deepEqual(result.actions.map(a=>[a.id,a.opt]), [['kids:0',2],['kids:1',2],['kids:2',0]]);
  assert.deepEqual(result.unmatched, []);
  assert.equal(order.apply(menu,[],result.actions).lines.length,3);
});

test('a partial fries quote or an unspecified side cannot silently choose plain fries', async t => {
  mockProvider(t, 'Kids nuggets with cheese fries and a kids chicken wings meal',
    [add('kids:1','fries',0), add('kids:0','',0)]);
  const result = await understand({key:'mock',menu,audio});
  assert.deepEqual(result.actions.map(a=>a.opt),[-1,-1]);
  assert.throws(()=>order.apply(menu,[],result.actions),/规格/);
});

test('special boxes, regular combos, and shrimp lunch dishes stay distinct', async t => {
  const text = 'Chicken with broccoli set，芥兰虾特惠餐盒，Chicken Lo Mein Meal Box，芥兰鸡套餐，虾捞面午餐，虾芙蓉蛋午餐';
  const actions = [add('meal:0',''),add('meal:1',''),add('meal:2',''),add('combo:0','套餐'),
    add('combo:16',''),add('combo:17','')];
  mockProvider(t, text, actions);
  const result = await understand({key:'mock',menu,audio});
  assert.deepEqual(result.unmatched,[]);
  assert.deepEqual(result.actions.map(a=>a.id),actions.map(a=>a.id));
  assert.equal(order.apply(menu,[],result.actions).lines.length,6);
});

test('a menu ID alone cannot upgrade regular orders to meal boxes or lunch dishes', async t => {
  mockProvider(t, 'one chicken with broccoli combo, shrimp lo mein and a spring roll',
    [add('meal:0',''), add('combo:16',''), add('app:0','')]);
  const result = await understand({key:'mock',menu,audio});
  assert.deepEqual(result.actions.map(a=>a.id),['app:0']);
  assert.match(result.unmatched.join(' '),/午餐/);
  assert.match(result.unmatched.join(' '),/餐盒/);
});

test('shrimp lunch cannot become chicken lo mein or pork egg foo young', async t => {
  mockProvider(t, '虾捞面午餐，虾芙蓉蛋午餐', [add('combo:9','午餐',1), add('combo:10','午餐',1)]);
  const result = await understand({key:'mock',menu,audio});
  assert.deepEqual(result.actions,[]);
  assert.ok(result.unmatched.length);
});

test('appetizer package counts are distinct from order quantities', async t => {
  const actions = [add('app:19',''),add('app:20',''),add('app:21','')];
  mockProvider(t,'二十一只蒸虾，十个蒸饺，ten fried dumplings',actions);
  const result = await understand({key:'mock',menu,audio});
  assert.deepEqual(result.actions.map(a=>[a.id,a.qty]),[['app:19',1],['app:20',1],['app:21',1]]);
  assert.deepEqual(result.unmatched,[]);
  actions[1].qty = 10;
  const wrong = await understand({key:'mock',menu,text:'一份蒸虾，十个蒸饺，8个煎饺'});
  assert.deepEqual(wrong.actions,[]);
  assert.ok(wrong.unmatched.length);
});

test('水饺 keeps its original eight-piece default and a ten-piece pack is one order', async t => {
  const actions = [add('app:20','')];
  mockProvider(t,'十个水饺',actions);
  const ten = await understand({key:'mock',menu,audio});
  assert.deepEqual(ten.actions.map(a=>[a.id,a.qty]),[['app:20',1]]);
  actions[0].qty = 2;
  const two = await understand({key:'mock',menu,text:'两份十个水饺'});
  assert.deepEqual(two.actions.map(a=>[a.id,a.qty]),[['app:20',2]]);
  actions[0] = add('app:17','');
  const regular = await understand({key:'mock',menu,text:'一份水饺'});
  assert.deepEqual(regular.actions.map(a=>[a.id,a.qty]),[['app:17',1]]);
  actions[0].qty = 9;
  const nine = await understand({key:'mock',menu,text:'九个水饺'});
  assert.deepEqual(nine.actions,[]);
  assert.ok(nine.unmatched.length);
});

test('different pack numbers in the same sentence do not authorize swapped items', async t => {
  const actions = [add('app:17',''), add('app:21',''), add('app:19','')];
  mockProvider(t,'八个蒸饺，十个煎饺，再来21只蒸虾',actions);
  const right = await understand({key:'mock',menu,audio});
  assert.deepEqual(right.actions.map(a=>a.id),['app:17','app:21','app:19']);
  const swapped = await understand({key:'mock',menu,text:'十个蒸饺，八个煎饺，23只蒸虾'});
  assert.deepEqual(swapped.actions,[]);
  assert.ok(swapped.unmatched.length);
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
const pendingChicken = {id:'ck:0',zh:'芥兰鸡',en:'Chicken w. Broccoli',opt:'',n:2,note:'少盐 / Less Salt',pending:true};
const pendingCombo = {...pendingChicken,id:'combo:0',note:''};

test('transcription-only returns the original wording without invoking menu parsing', async t => {
  const text = ' three five with cheese, salt pepper cajun ';
  const calls = mockProvider(t,text,[]);
  assert.deepEqual(await understand({key:'mock',menu,audio,transcribeOnly:true}),{text});
  await assert.rejects(understand({key:'mock',menu,text,transcribeOnly:true}),{code:'ai_audio'});
  assert.equal(calls.length,1);
});

test('transcription hints cover bilingual kitchen vocabulary without a ticket, aliases, or speaker settings', async t => {
  const secret = 'private kitchen note';
  t.mock.method(globalThis,'fetch',async (url,{body})=>{
    assert.ok(url.endsWith('/audio/transcriptions'));
    assert.equal(body.get('model'),'gpt-transcribe');
    assert.deepEqual(body.getAll('languages[]'),['zh','en','yue']);
    assert.equal(body.has('language'),false);
    assert.equal(body.has('known_speaker_names[]'),false);
    const hints = body.getAll('keywords[]');
    assert.ok(hints.includes('chicken wings') && hints.includes('ketchup') && hints.includes('捞面'));
    assert.ok(hints.every(s=>s && !/[<>\r\n]/.test(s)));
    for (const [,v] of body.entries()) assert.ok(!String(v).includes(secret));
    return Response.json({text:'七 five，分 five'});
  });
  const result = await understand({key:'mock',menu,audio,lines:[{...pendingChicken,note:secret}],transcribeOnly:true});
  assert.deepEqual(result,{text:'七 five，分 five'});
});

const beefRice = {id:'fr:4',zh:'牛炒饭',en:'Beef Fried Rice',opt:'大 Qt',n:1,note:'少油 / Less Oil'};

test('an isolated option after a new dish never updates the old focus or loses the next dish', async t => {
  const calls = mockProvider(t,'',[{...change,zh:'五个鸡翅',en:'Five wings'}]);
  for (const [text,expected] of [
    ['一份芥兰鸡，Combo，five chicken wings。',[['combo:0',0,1,''],['wings:0',0,5,'']]],
    ['Two spring rolls. 一份芥兰虾。Lunch。Four chicken wings. Salt, pepper, ketchup.',
      [['app:0',0,2,''],['combo:2',1,1,''],['wings:0',0,4,three.zh]]],
    ['One small egg drop soup. 一份鸡捞面，特惠餐盒。One Sprite.',
      [['soup:1',0,1,''],['meal:2',0,1,''],['drink:1',0,1,'']]]
  ]) {
    const result = await understand({key:'mock',menu,lines:[beefRice],focus:0,text});
    assert.deepEqual(result.actions.map(a=>[a.id,a.opt,a.qty,a.zh]),expected);
    assert.ok(result.actions.every(a=>a.op==='add' && a.target===-1));
    assert.deepEqual(result.unmatched,[]);
  }
  assert.equal(calls.length,0);
});

test('cut-off dish or edit fragments do not change, remove, or invent a line', async t => {
  const calls = mockProvider(t,'',[{...change,op:'remove',zh:'',en:''}]);
  for (const text of ['套餐。','Combo.','一份套餐','午餐','十个','小','大','不要','那个不要','那个改成','cheese.']) {
    const result = await understand({key:'mock',menu,lines:[beefRice],focus:0,text});
    assert.deepEqual(result.actions,[],text);
    assert.ok(result.unmatched.length,text);
  }
  assert.equal(calls.length,0);
});

test('a dish hidden in a note is rejected even if missing from all proposed menu rows', async t => {
  const text = 'One beef fried rice with extra garlic. Four chicken wings. One Coke.';
  const actions = [{...change,source:'Four chicken wings',zh:'四个鸡翅',en:'Four wings'},
    {...add('drink:0',''),source:'One Coke'}];
  mockProvider(t,'',actions);
  const result = await understand({key:'mock',menu,lines:[beefRice],focus:0,text});
  assert.deepEqual(result.actions.map(a=>[a.op,a.id]),[['add','drink:0']]);
  assert.match(result.unmatched.join(' '),/菜名/);
});

test('unsupported names and cross-dish size quotes cannot contaminate surviving rows or their order', async t => {
  const text = 'Two shrimp rolls. 芥兰鸡套餐。One beef fried rice. One large wonton soup.';
  const actions = [
    {...add('soup:0','large',1),source:'One large wonton soup'},
    {...add('combo:5','套餐',0),source:'芥兰鸡套餐'},
    {...add('fr:4','large',1),source:'One beef fried rice'},
    {...add('app:3',''),qty:2,source:'Two shrimp rolls'},
    {...add('app:0',''),source:'Two shrimp rolls'},
    {...add('drink:1',''),source:'One Sprite'}
  ];
  const calls = mockProvider(t,'',actions);
  const result = await understand({key:'mock',menu,text});
  assert.ok(calls[0].text.format.schema.properties.actions.items.required.includes('source'));
  assert.deepEqual(result.actions.map(a=>[a.id,a.opt,a.qty]),[['app:3',0,2],['fr:4',-1,1],['soup:0',1,1]]);
  assert.ok(result.actions.every(a=>!('source' in a)));
  assert.ok(result.unmatched.length);
});

test('a real repeated addition stays after the intervening dish and menu abbreviations remain valid', async t => {
  const text = 'One Sprite. Chicken w. Broccoli combo. 再来 One Sprite. 一瓶百事可乐。';
  const actions = [
    {...add('drink:1',''),source:'One Sprite'},
    {...add('combo:0','combo',0),source:'Chicken w. Broccoli combo'},
    {...add('drink:1',''),source:'One Sprite'},
    {...add('drink:5',''),source:'一瓶百事可乐'}
  ];
  mockProvider(t,'',actions);
  const result = await understand({key:'mock',menu,text});
  assert.deepEqual(result.actions.map(a=>a.id),actions.map(a=>a.id));
  assert.deepEqual(result.unmatched,[]);
});

test('a clipped edit cannot cancel a named item and a failed replacement preserves a separate order', async t => {
  const actions = [{...change,op:'remove',zh:'',en:'',source:'牛炒饭改'}];
  mockProvider(t,'',actions);
  const clipped = await understand({key:'mock',menu,text:'牛炒饭改。',lines:[beefRice]});
  assert.deepEqual(clipped.actions,[]);
  assert.ok(clipped.unmatched.length);
  actions[0].source = '牛炒饭换成柠檬水';
  actions.push({...add('drink:7',''),source:'柠檬水'},{...add('app:0',''),source:'一份春卷'});
  const result = await understand({key:'mock',menu,text:'牛炒饭换成柠檬水。再来一份春卷。',lines:[beefRice]});
  assert.deepEqual(result.actions.map(a=>a.id),['app:0']);
  assert.ok(result.unmatched.length);
});

test('unclear new dishes block pronouns even when there is an older focus', async t => {
  const text = 'Two shrimp rolls, one mystery item. 那个不要了。';
  const actions = [{...add('app:3',''),qty:2,source:'Two shrimp rolls'},
    {...change,op:'remove',source:'那个不要了',zh:'',en:''}];
  mockProvider(t,'',actions,{actions,unmatched:['one mystery item']});
  const result = await understand({key:'mock',menu,text,focus:0,lines:[beefRice]});
  assert.deepEqual(result.actions.map(a=>[a.op,a.id]),[['add','app:3']]);
  assert.ok(result.unmatched.includes('one mystery item'));
});

test('an invalid edit and an uncertain meal do not erase independent additions', async t => {
  const text = 'One Sprite. 春卷。那个不要了。十颗水饺。One shrimp lo mein lunch. 一份模糊餐盒。';
  const actions = [
    {...add('drink:1',''),source:'One Sprite'},
    {...change,op:'remove',target:5,source:'那个不要了',zh:'',en:''},
    {...add('app:20',''),source:'十颗水饺'},
    {...add('combo:16',''),source:'One shrimp lo mein lunch'},
    {...add('meal:0',''),source:'一份模糊餐盒'}
  ];
  mockProvider(t,'',actions);
  const result = await understand({key:'mock',menu,text,focus:0,lines:[beefRice]});
  assert.deepEqual(result.actions.map(a=>[a.id,a.qty]),[['drink:1',1],['app:20',1],['combo:16',1]]);
  assert.ok(result.unmatched.length);
});

test('a pending entrée can be sized and a same-name combo can be cancelled by focus', async t => {
  const lines = [pendingCombo,pendingChicken];
  const text = '那个改大的';
  const actions = [{...change,target:1,opt:1,spoken:'大',zh:'不要酱',en:'No Sauce'}];
  const calls = mockProvider(t,'',actions);
  const resized = await understand({key:'mock',menu,lines,focus:1,text});
  assert.deepEqual(JSON.parse(calls[0].input),{text,lines:lines.map((row,target)=>({...row,target})),focus:1});
  assert.deepEqual(resized.actions,[{op:'update',target:1,id:'',opt:1,qty:0,zh:'',en:''}]);
  assert.deepEqual(resized.unmatched,[]);
  actions[0] = {...change,target:0,op:'remove',zh:'',en:''};
  const removed = await understand({key:'mock',menu,lines,focus:0,text:'那个不要了。'});
  assert.deepEqual(removed.actions.map(a=>[a.op,a.target,a.qty]),[['remove',0,0]]);
  assert.deepEqual(removed.unmatched,[]);
});

test('a focused seasoning keeps the pending size and existing bilingual note, never moving to a drink', async t => {
  const lines = [{id:'drink:0',zh:'可口可乐',en:'Coke',n:1,opt:'',note:''},pendingChicken];
  const calls = mockProvider(t,'',[{...change,target:1,zh:'番茄酱',en:'Ketchup'}]);
  const result = await understand({key:'mock',menu,lines,focus:1,text:'加番茄酱'});
  assert.deepEqual(result.actions,[{op:'update',target:1,id:'',opt:-1,qty:0,
    zh:'少盐、番茄酱',en:'Less Salt, Ketchup'}]);
  for (const focus of [0,-1,undefined]) {
    const unclear = await understand({key:'mock',menu,lines,focus,text:'那个加番茄酱'});
    assert.deepEqual(unclear.actions,[]);
    assert.ok(unclear.unmatched.length);
  }
  assert.equal(calls.length,1);
});

test('a follow-up cannot change a different line, portion or option by mistake', async t => {
  const lines = [pendingChicken,pendingChicken];
  const actions = [];
  mockProvider(t,'',actions);
  for (const [text,a] of [
    ['那个改大的',{target:0,opt:1,spoken:'大'}],
    ['make it large',{target:1,opt:1,spoken:'small'}],
    ['那个不要了',{target:0,op:'remove'}],
    ['cancel that one',{target:1,op:'remove',qty:1}],
    ['加番茄酱',{target:0,zh:'番茄酱',en:'Ketchup'}],
    ['加番茄酱',{target:1,qty:1,zh:'番茄酱',en:'Ketchup'}]
  ]) {
    actions[0] = {...change,zh:'',en:'',...a};
    const result = await understand({key:'mock',menu,lines,focus:1,text});
    assert.deepEqual(result.actions,[],text);
    assert.ok(result.unmatched.length,text);
  }
});

test('a follow-up size cannot replace a side with a plain order or select a combo option', async t => {
  const platter = {id:'platter:2',en:'Fried Chicken Gizzards',zh:'炸鸡肾',opt:'配薯条 Fries',n:1,note:''};
  const calls = mockProvider(t,'',[{...change,spoken:'大',opt:1,zh:'',en:''}]);
  for (const line of [pendingCombo,platter]) {
    const result = await understand({key:'mock',menu,lines:[line],focus:0,text:'那个改大的'});
    assert.deepEqual(result.actions,[]);
    assert.ok(result.unmatched.length);
  }
  assert.equal(calls.length,0);
});

test('an explicit dish name overrides focus on another dish', async t => {
  const lines = [pendingChicken,...current];
  mockProvider(t,'',[{...change,op:'remove',zh:'',en:''}]);
  const result = await understand({key:'mock',menu,lines,focus:1,text:'芥兰鸡不要了'});
  assert.deepEqual(result.actions.map(a=>[a.op,a.target]),[['remove',0]]);
});

test('drink quantities and ice instructions stay separate from wing seasonings', async t => {
  const calls = mockProvider(t, '五只鸡翅加盐胡椒番茄酱，two cokes，一杯蓝色柠檬水少冰',
    [{...wing,...three},{...add('drink:0',''),qty:2},{...add('drink:8',''),zh:'少冰',en:'Less ice'}]);
  const result = await understand({key:'mock',menu,audio});
  assert.doesNotMatch(calls[1].instructions,/不在菜单（例如可乐）/);
  assert.match(calls[1].instructions,/two Cokes/);
  assert.deepEqual(result.actions.map(a=>[a.id,a.qty,a.en]),[
    ['wings:0',5,three.en],['drink:0',2,''],['drink:8',1,'Less ice']
  ]);
  assert.deepEqual(result.unmatched,[]);
});

test('a misplaced kitchen note is flagged and never applied to soda', async t => {
  const calls = mockProvider(t, '五只鸡翅，一杯可乐，salt pepper ketchup', [wing,{...add('drink:0',''),...three}]);
  const result = await understand({key:'mock',menu,audio});
  assert.deepEqual(result.actions.map(a=>[a.id,a.zh,a.en]),[['wings:0','',''],['drink:0','','']]);
  assert.match(result.unmatched[0], /调料/);
  const lines = order.apply(menu,[],[result.actions[1]]).lines;
  const bare = await understand({key:'mock',menu,lines,text:'番茄酱'});
  assert.deepEqual(bare.actions,[]);
  assert.ok(bare.unmatched.length);
  assert.equal(calls.length,2);
});

test('a guessed lemonade color cannot silently replace a dish already ordered', async t => {
  const actions = [add('drink:7','')];
  mockProvider(t,'one lemonade',actions);
  const ambiguous = await understand({key:'mock',menu,audio});
  assert.deepEqual(ambiguous.actions,[]);
  assert.match(ambiguous.unmatched[0],/颜色/);
  actions.push({...change,op:'remove',zh:'',en:''});
  const replacement = await understand({key:'mock',menu,lines:current,text:'把鸡翅换成蓝色柠檬水'});
  assert.deepEqual(replacement.actions,[]);
  assert.ok(replacement.unmatched.length);
});

test('unsupported cola variants and undecided flavors are not regular drinks', async t => {
  const actions = [add('drink:0','')];
  mockProvider(t,'一瓶零度可乐',actions);
  for (const text of ['一瓶零度可乐','one Diet Coke','a Coke Zero']) {
    const result = await understand({key:'mock',menu,text});
    assert.deepEqual(result.actions,[]);
    assert.ok(result.unmatched.length);
  }
  actions[0] = add('drink:7','');
  const choice = await understand({key:'mock',menu,text:'pink or blue lemonade'});
  assert.deepEqual(choice.actions,[]);
  assert.match(choice.unmatched[0],/颜色/);
});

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

test('ambiguous staples do not acquire shrimp or any other unspoken variety', async t => {
  const text = '米粉春卷，one lo mein, small fried rice, one shrimp mei fun';
  mockProvider(t,text,[
    {...add('mf:4','',0),source:'米粉'}, {...add('app:0','',0),source:'春卷'},
    {...add('lm:4',''),source:'one lo mein'}, {...add('fr:5','small',0),source:'small fried rice'},
    {...add('mf:4','',0),source:'one shrimp mei fun'}
  ]);
  const result = await understand({key:'mock',menu,text});
  assert.deepEqual(result.actions.map(a=>a.id),['app:0','mf:4']);
  assert.match(result.unmatched.join(' '),/米粉的种类/);
  assert.match(result.unmatched.join(' '),/捞面的种类/);
  assert.match(result.unmatched.join(' '),/炒饭的种类/);
});

test('a spoken size is not a dumpling count even if a model only quotes the noun', async t => {
  const text = '三客小份水饺';
  const calls = mockProvider(t,text,[{...add('app:17','',0),source:'水饺',qty:3}]);
  const result = await understand({key:'mock',menu,text});
  assert.deepEqual(result.actions,[]);
  assert.ok(result.unmatched.length);
  const counted = await understand({key:'mock',menu,text:'十个水饺。'});
  assert.deepEqual(counted.actions.map(a=>[a.id,a.qty]),[['app:20',1]]);
  assert.equal(calls.length,0);
});
