import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import WcwLocal from '../../local-order.js';
import WcwSpoken from '../../spoken.js';
import WcwDialogue from '../../voice-dialogue.js';
import WcwPlatter from '../../voice-platter.js';
import WcwFocus from '../../voice-focus.js';
import queue from '../../voice-queue.js';
import plan from '../../voice-plan.js';
import repeat from '../../voice-repeat.js';
import soda from '../../voice-soda.js';
import words from '../../words.js';
import hints from '../../voice-names.js';

const read = file => readFileSync(new URL(file,import.meta.url), 'utf8');
const html = read('../../index.html');
const menu = JSON.parse(html.match(/<script id="menu"[^>]*>([\s\S]+?)<\/script>/)[1]);
const all = new Map(menu.flatMap(c => c.items.map((dish,i) => [c.id + ':' + i, dish])));
const corpus = JSON.parse(read('./short-names.json'));
const book = words.create(menu, WcwLocal, {});
const names = hints.create(menu, book);

// Exercise the register's actual precedence. No credentials, network, or order writes.
const segment = read('../../staff.js').match(/^  function parseSegment\([\s\S]*?^  \}/m)[0];
const parse = runInNewContext('(' + segment + ')', {
  window: {WcwLocal,WcwSpoken,WcwDialogue,WcwPlatter,WcwFocus}, book, names, till:{menu},
  send({text},cb) { cb(null,{text,actions:[],unmatched:[text]}); }
});
function hear(text) {
  const q = queue.create({
    menu, original:[], onChange(){}, split:WcwDialogue.split, repeat:repeat.check, soda, parse
  });
  q.text(text,false);
  const s = q.state();
  assert.equal(s.errors.length + s.repeats.length + s.sodas.length,0,text);
  return s;
}
function select(id,text) {
  const s = hear(text);
  const label = id + ' ' + text;
  assert.equal(s.unknown.length + s.actions.length,1,label);
  if (s.actions.length) return s.actions[0];
  const c = s.unknown[0].choices;
  assert.ok(c && c.ids.includes(id),label);
  return names.choice(c,id);
}

function reviewed(text, ideas = [], original = []) {
  let calls = 0;
  const q = queue.create({
    menu, original, onChange(){}, split:WcwDialogue.split, repeat:repeat.check, soda, parse,
    review(parts,ctx,done) {
      calls++;
      done(null,parts.map(p=>({actions:[],unmatched:[p.text],ideas})));
    }
  });
  q.text(text,false);
  assert.equal(calls,1,text);
  assert.equal(q.state().errors.length,0,text);
  return q;
}

test('120 misheard Chinese, English and mixed menu names remain findable after cloud review', () => {
  const examples = JSON.parse(read('./fuzzy-menu.json'));
  assert.equal(examples.length,120);
  assert.equal(new Set(examples.map(e=>e.id.split(':')[0])).size,menu.length);
  for (const {id,text} of examples) {
    const s = reviewed(text).state();
    assert.equal(s.actions.length+s.unknown.length,1,text);
    const choices = s.unknown[0] && s.unknown[0].choices;
    if (choices) assert.ok(choices.ids.includes(id),text);
    const a = s.actions[0] || (choices && names.choice(choices,id));
    assert.ok(a,text);
    assert.equal(a.id,id,text);
    assert.equal(a.qty,1,text);
    assert.ok(a.opt === -1 || all.get(id).o[a.opt],text);
  }
});

test('a spoken size after a fuzzy name keeps the count and narrows the question without touching earlier dishes', () => {
  for (const [text,id,opt] of [
    ['两份鸡老面，小的','lm:3',0],['两份虾抄饭。大的','fr:5',1],['两份鸡老面，改小份','lm:3',0]
  ]) {
    const s = reviewed('一份大云吞汤。' + text).state();
    assert.deepEqual(s.actions.map(a=>[a.id,a.qty,a.opt]),[['soup:0',1,1]],text);
    assert.equal(s.unknown.length,1,text);
    const c = s.unknown[0].choices;
    assert.deepEqual(c.ids,[id]);
    const a = names.choice(c,id);
    assert.deepEqual([a.qty,a.opt],[2,opt]);
    assert.equal(s.unknown[0].single,'');
  }
  const q = reviewed('两份鸡老面');
  q.text('小的',false);
  assert.equal(q.state().unknown.length,1);
  assert.equal(q.state().unknown[0].choices.actions['lm:3'].opt,0);
  const other = reviewed('两份鸡老面。一份虾炒饭。小的').state();
  assert.equal(other.unknown[0].choices.size,'');
  assert.deepEqual(other.actions.map(a=>[a.id,a.opt]),[['fr:5',0]]);
});

test('a suggestion known only to the cloud is offered as a choice without being memorized or added', () => {
  const text = 'zefroli';
  assert.ok(!reviewed(text).state().unknown[0].choices);
  const s = reviewed(text,['app:8','invalid:5']).state();
  assert.equal(s.actions.length,0);
  assert.equal(s.unknown[0].single,'');
  assert.deepEqual(s.unknown[0].choices.ids,['app:8']);
});

test('misheard fries and edits wait for a tap and target only the relevant preview', () => {
  const q = reviewed('One beef fried rice. 大个改大的。三个小份水饺，加 cheese. 一份春卷。大个不要了。十个水饺。');
  const s = q.state();
  const [size,fries,cancel] = s.unknown;
  assert.deepEqual(s.actions.map(a=>[a.id,a.opt,a.qty]),[['fr:4',-1,1],['app:0',0,1],['app:20',0,1]]);
  assert.equal(s.unknown.length,3);
  assert.equal(size.edit.line.id,'fr:4');
  assert.equal(cancel.edit.line.id,'app:0');
  assert.equal(fries.choices.fuzzy,true);
  assert.equal(fries.single,'');
  const a = names.choice(fries.choices,'app:8');
  assert.deepEqual([a.id,a.qty,a.opt],['app:8',3,0]);
  const find = u => plan.editTarget(plan.snapshot(menu,[],q.state().actions),u.edit);
  assert.equal(find(size),0);
  q.resolveUnknown(size.key,size.text,[size.edit.action]);
  assert.equal(find(size),-1);
  q.resolveUnknown(fries.key,fries.text,[a]);
  assert.equal(find(cancel),1);
  q.resolveUnknown(cancel.key,cancel.text,[cancel.edit.action]);
  assert.equal(find(cancel),-1);
  assert.equal(q.state().unknown.length,0);
  assert.deepEqual(q.state().actions.map(a=>[a.id,a.opt,a.qty]),[['fr:4',1,1],['app:20',0,1],['app:8',0,3]]);
  assert.equal(reviewed('大个不要了',[],[size.edit.line]).state().unknown[0].edit,undefined);
  assert.equal(names.matcher.heardFries('小份水饺不要加芝士'),undefined);
  assert.equal(names.matcher.heardFries('十个水饺'),undefined);
});

test('each menu item has four bilingual short order examples with the correct price option or a selectable alternative', () => {
  assert.deepEqual(Object.keys(corpus).sort(),[...all.keys()].sort());
  for (const [id,dish] of all) {
    assert.equal(corpus[id].length,4,id);
    for (const text of corpus[id]) {
      const a = select(id,text);
      assert.equal(a.id,id,text);
      assert.equal(a.op,'add',text);
      assert.equal(a.qty,1,text);
      assert.ok(a.opt === -1 ? dish.o.length > 1 : !!dish.o[a.opt],text);
      if (id.startsWith('combo:') && dish.o.length === 2) {
        const expected = /套餐|combo|combination/i.test(text) ? 0 : /午餐|lunch/i.test(text) ? 1 : -1;
        if (expected >= 0) assert.equal(a.opt,expected,text);
      }
    }
  }
});

test('clipping the last Chinese character or English word still offers the intended dish', () => {
  const printed = new Set([...all.values()].flatMap(d => [d.zh.toLowerCase(),d.en.toLowerCase()]));
  for (const [id,dish] of all) {
    for (const lang of ['zh','en']) {
      const name = dish[lang].split(/[（(：:]/)[0].trim();
      const prefix = lang === 'en' && name.includes(' ') ?
        name.split(' ').slice(0,-1).join(' ').replace(/(?:\s+(?:and|in|the|on|w\.|with|&))+$/i,'') :
        name.slice(0,-1);
      // A different complete menu name has priority over a clipped one.
      if (prefix.length < (lang === 'zh' ? 2 : 3) || /^[\d\s]+$/.test(prefix) || printed.has(prefix.toLowerCase())) continue;
      const a = select(id,prefix);
      assert.equal(a.id,id,prefix);
      assert.equal(a.qty,1,prefix);
    }
  }
});

test('a mid-name pause preserves the dish, piece count and meal number', () => {
  for (const [id,text,qty] of [
    ['app:4','Cheese steak. Roll',1], ['kids:0','Kids. 2 Chicken wings',1],
    ['ice:5','Twix。雪糕',1], ['app:9','Two Tayaki. Baby Shrimp',2],
    ['kids:5','Value one',1], ['app:8','芝士，薯条',1]
  ]) {
    const a = select(id,text);
    assert.equal(a.id,id,text);
    assert.equal(a.qty,qty,text);
  }
  assert.equal(select('app:8','芝士，薯条').opt,-1);
});

test('an uncertain dish or soup transcription needs a choice and preserves the count', () => {
  for (const [text,ids,qty] of [
    ['chicken broth',['soup:3','ck:0'],1], ['两份鸡捞',['meal:2','lm:3'],2],
    ['鸡炒',['fr:3','cm:1'],1], ['chicken broc',['combo:0','ck:0','meal:0'],1],
    ['鸡',['fr:3','ck:0'],1], ['虾',['app:3','sea:0'],1], ['side of fries',['app:7'],1]
  ]) {
    const s = hear(text);
    assert.equal(s.actions.length,0,text);
    for (const id of ids) {
      const choice = s.unknown[0].choices;
      assert.ok(choice.ids.includes(id),text);
      assert.equal(names.choice(choice,id).qty,qty,text);
    }
  }
});

test('a meal with fries and two separate items are both available for explicit selection', () => {
  for (const [text,id,burger] of [
    ['cheeseburger and fries','steak:6','steak:0'], ['cheese steak and fries','steak:7','steak:2']
  ]) {
    const s = hear(text);
    assert.equal(s.actions.length,0);
    const c = s.unknown[0].choices;
    assert.equal(names.choice(c,id).id,id);
    assert.deepEqual(Array.from(c.separate,a => [a.id,a.qty,a.opt]),[[burger,1,0],['app:7',1,-1]]);
  }
  assert.equal(hear('burger and fries').actions.length,0);
});

test('a conjunction keeps the two dishes independent and does not carry over quantity', () => {
  const s = hear('Two Tayaki, and baby shrimp');
  assert.equal(s.unknown[0].choices.qty,2);
  assert.equal(s.actions[0].id,'app:9');
  assert.equal(s.actions[0].qty,1);
  for (const [text,first,second] of [
    ['鸡捞和虾卷','lm:3','app:3'],['chicken broc and veggie rice','ck:0','fr:1']
  ]) {
    const result = hear(text);
    assert.ok(result.unknown[0].choices.ids.includes(first));
    assert.equal(result.actions[0].id,second);
  }
  const pair = hear("Chef's General Tso's. General Tso shrimp.");
  assert.equal(pair.actions.length + pair.unknown.length,2);
  assert.ok(pair.unknown.every(x => x.choices));
});

test('negative, allergy and portion phrases do not turn into partial dish additions', () => {
  for (const text of ['no shrimp roll','不要鸡捞','chicken broc allergy','三只鸡翅拼盘','100份鸡捞','鸡捞不要了']) {
    const s = hear(text);
    assert.equal(s.actions.length,0,text);
    assert.ok(s.unknown.every(u=>!u.choices),text);
  }
});

// Run the same cloud request builder, ordered replay and on-screen parser
// used by the register. Only the HTTP response is replaced in this test.
function reviewSession(decisions) {
  const requests = [];
  const reviewFn = read('../../staff.js').match(/^  function reviewRecording\([\s\S]*?^  \}/m)[0];
  const review = runInNewContext('(' + reviewFn + ')', {
    names, send(payload,done) {
      requests.push(payload);
      const rows = Array.from(payload.reviewParts,p=>{
        const info = decisions[p.text];
        const row = {actions:[],unmatched:[p.text],ideas:[]};
        if (info) {
          row.recognized = {id:info[0],qty:info[1]};
          if (info[2] !== undefined) {
            row.actions.push({op:'add',id:info[0],target:-1,qty:info[1],opt:info[2],zh:'',en:''});
            row.unmatched = [];
          }
        }
        return row;
      });
      done(null,{rows});
    }
  });
  const q = queue.create({menu,original:[],onChange(){},split:WcwDialogue.split,repeat:repeat.check,soda,parse,review});
  return {q,requests};
}

test('a cloud pronunciation keeps the AI review and applies a named condiment once, including to an unsized dish', t => {
  const saved = book.list();
  t.after(() => book.replace(saved));
  book.replace([{alias:'知识薯条',id:'app:8',ready:true},{alias:'chiz fries',id:'app:8',ready:true}]);
  const {q,requests} = reviewSession({'知识薯条':['app:7',1]});
  q.text('知识薯条',false);
  q.text('一份春卷',false);
  q.text('chiz fries no ketchup',false);
  assert.deepEqual(q.state().actions.map(a=>[a.id,a.qty,a.opt,a.zh,a.en]),[
    ['app:8',1,-1,'不要番茄酱','No Ketchup'],['app:0',1,0,'','']
  ]);
  assert.equal(q.state().unknown.length,0);
  q.text('那个改大的',false);
  assert.equal(q.state().actions[0].opt,1);
  q.text('知识薯条？',false);
  assert.equal(q.state().actions.length,2);
  assert.equal(q.state().unknown.length,1);
  assert.equal(requests.length,5);
  assert.equal(q.state().errors.length,0);
});

test('a contextual model decision plus a matching near name enters review without teaching an alias', () => {
  const cases = [
    ['两份虾抄饭','fr:5',2,-1],['虾抄饭','fr:5',1,-1],['介兰鸡套餐','combo:0',1,0],
    ['leftover phrase','app:0',1,null],['chicken brock lee combo','combo:0',1,0],
    ['两份虾 low mane lunch','combo:16',2,0],['两份小的 chicken brockly 单点','ck:0',2,0],
    ['一份炸鸡赤拼盘配 shrimp fried rice','platter:0',1,4],
    ['一份 kids 炸带子配 cheese fries','kids:2',1,2],
    ['两份鸡老面','lm:3',2,null],['一份 chicken brockly','ck:0',1,null],
    ['虾抄饭','fr:4',1,null],['两份虾抄饭','fr:5',1,null],['水矫','app:17',1,null],
    ['披萨','app:1',1,null],['orange','chef:6',1,null],['fried 饺子','app:18',1,null]
  ];
  for (const [text,id,qty,opt] of cases) {
    const {q,requests} = reviewSession({[text]:[id,qty]});
    q.text(text,false);
    assert.equal(requests.length,1);
    const s = q.state();
    assert.equal(s.errors.length,0,text);
    if (opt === null) {
      assert.equal(s.actions.length,0,text);
      assert.equal(s.unknown.length,1,text);
    } else {
      assert.deepEqual(s.actions.map(a=>[a.id,a.qty,a.opt]),[[id,qty,opt]],text);
      assert.equal(s.unknown.length,0,text);
      assert.equal(s.actions[0].inferred,true,text);
      assert.equal(s.actions[0].remember,false,text);
    }
  }
  assert.deepEqual(book.list(),[]);
});

test('a second submission can settle the preceding fuzzy choice once, using the same cloud call', () => {
  for (const [cue,phrase,id,opt] of [
    ['小的','两份鸡老面 小份','lm:3',0],['餐盒','两份鸡老面 餐盒','meal:2',0]
  ]) {
    const {q,requests} = reviewSession({[phrase]:[id,2]});
    q.text('两份鸡老面',false);
    assert.equal(q.state().unknown.length,1);
    q.text(cue,false);
    assert.equal(requests.length,2);
    assert.equal(requests[1].reviewParts[0].text,phrase);
    assert.equal(q.state().unknown.length,0);
    assert.deepEqual(q.state().actions.map(a=>[a.id,a.qty,a.opt]),[[id,2,opt]]);
    assert.equal(q.state().actions[0].phrase,undefined);
  }
});

test('near-name decisions respect later sizes and cancellations without borrowing an unrelated dish', () => {
  const answer = {'一份小的虾抄饭':['fr:5',1],'两份鸡老面':['lm:3',2],'鸡翅拼盘儿':['platter:0',1]};
  const {q,requests} = reviewSession(answer);
  q.text('一份小的虾抄饭。两份鸡老面。小的。鸡翅拼盘儿。',false);
  assert.equal(requests[0].reviewParts.length,4);
  assert.equal(q.state().unknown.length,0);
  assert.deepEqual(q.state().actions.map(a=>[a.id,a.qty,a.opt]),[['fr:5',1,0],['lm:3',2,0],['platter:0',1,-1]]);
  q.text('那个不要了',false);
  assert.deepEqual(q.state().actions.map(a=>a.id),['fr:5','lm:3']);
  q.text('水矫。那个不要了。',false);
  assert.deepEqual(q.state().actions.map(a=>a.id),['fr:5','lm:3']);
  assert.equal(q.state().unknown.length,2);
});

test('the model cannot force a side, assumed size, ingredient, or addition from a conflicting decision', () => {
  const d = names.matcher.decide;
  const text = '两份虾抄饭';
  const c = {recognized:{id:'fr:5',qty:2},actions:[{op:'add',id:'fr:5',qty:2,opt:1}],unmatched:[],ideas:[]};
  assert.equal(d(text,c,null,{}).actions[0].opt,-1);
  for (const part of [{stale:true},{role:'staff'},{role:'background'},{uncertain:true}]) {
    assert.equal(d(text,c,null,part),undefined);
  }
  for (const t of ['两份虾抄饭加酱','不要两份虾抄饭','两份虾抄饭过敏','两份虾抄饭还是鸡炒饭','两份鸡抄饭']) {
    assert.equal(d(t,c,null,{}),undefined,t);
  }
  assert.equal(d(text,{...c,ideas:['fr:5']},null,{}),undefined);
  assert.equal(d(text,{...c,recognized:undefined},null,{}),undefined);
  assert.equal(d(text,c,{ids:['fr:5'],separate:[]},{}),undefined);
  assert.equal(names.matcher.suggest('一份鸡翅拼盘配芝士薯条'),null);
});

test('a reviewed base name keeps its category open, with the right lunch protein and no extra order', () => {
  for (const [text,id,qty,follow,expected,opt] of [
    ['两份鸡老面','lm:3',2,'我要特惠餐盒','meal:2',0],
    ['鸡肉 lo mein','lm:3',1,'午餐的','combo:9',1],
    ['shrimp lo main','lm:5',1,'要套餐','combo:9',0],
    ['虾芙容蛋','efy:4',1,'做午餐','combo:17',0],
    ['两份 beef 西兰花','beef:0',2,'做午餐','combo:1',1],
    ['芥兰机','ck:0',1,'改大的','ck:0',1]
  ]) {
    const {q,requests} = reviewSession({[text]:[id,qty,-1]});
    q.text(text,false);
    const first = q.state(), a = first.actions[0];
    assert.deepEqual([a.id,a.qty,a.opt,a.inferred,a.remember],[id,qty,-1,true,false],text);
    assert.ok(a.variants.some(v=>v.id===expected && v.opt===opt),text);
    if (id==='lm:3') assert.ok(!a.variants.some(v=>v.id==='combo:9' && v.opt===0));
    q.adopt(first.actions,first.focusKey,first.unknown,first.repeats,first.blocked);
    q.text(follow,false);
    assert.equal(requests.length,2);
    const s=q.state();
    assert.equal(s.errors.length+s.unknown.length,0,text);
    assert.deepEqual(s.actions.map(x=>[x.id,x.qty,x.opt]),[[expected,qty,opt]],text);
    assert.equal(s.actions[0].remember,false);
  }
});

test('the same spoken name can be soup or lo mein and carries only its own count and starch', () => {
  for (const [before,after,id,note] of [
    ['Veggie soup','Hot and sour','soup:3','面'],['Pork lo mein','House lo mein','lm:3','']
  ]) {
    const {q}=reviewSession({'two chicken noodles':[id,2,-1]});
    q.text(before+'。two chicken noodles。'+after,false);
    const row=q.state().actions.find(x=>x.id===id);
    assert.ok(row,id);
    assert.deepEqual([row.qty,row.opt,row.zh,row.inferred,row.phrase],[2,-1,note,true,undefined]);
  }
  for (const [text,id] of [['Hunan','beef:7'],['chicken rice','fr:3'],['chicken noodles','lm:3'],
    ['pink','drink:7'],['steamed shrimp','app:14'],['fried 饺子','app:21'],['Broccoli','veg:0']]) {
    const {q}=reviewSession({[text]:[id,1,0]});
    q.text(text,false);
    assert.equal(q.state().actions.length,0,text);
  }
});

test('a short answer resolves an open choice exactly once in the same recording or the next one', () => {
  for (const [name,answer,id,qty,opt] of [
    ['两份水矫','十个装的','app:20',2,0],['Steamed shrimp','二十一只','app:19',1,0],
    ['Fried dumplings','eight pieces','app:18',1,0],['来两杯 lemonade','蓝色的','drink:8',2,0],
    ['Fried rice','虾仁的','fr:5',1,-1],['两份炒饭','牛肉','fr:4',2,-1],['Lo mein','chicken','lm:3',1,-1],
    ['Broccoli','牛肉的','beef:0',1,-1],['Hunan','虾','sea:7',1,-1],
    ['Shrimp noodles','汤的','soup:4',1,-1],['Chicken wings','拼盘','platter:0',1,-1],
    ['Rib tips','拼盘','platter:4',1,-1]
  ]) for (const split of [true,false]) {
    const {q,requests}=reviewSession({});
    if (split) {
      q.text(name,false);
      const s=q.state();
      assert.equal(s.unknown.length,1,name);
      q.adopt(s.actions,s.focusKey,s.unknown,s.repeats,s.blocked);
      q.text(answer,false);
    } else q.text(name+'。'+answer,false);
    const s = q.state();
    assert.equal(requests.length,split?2:1,name);
    assert.equal(s.unknown.length+s.errors.length,0,name);
    assert.deepEqual(s.actions.map(x=>[x.id,x.qty,x.opt]),[[id,qty,opt]],name);
    assert.ok(!s.actions[0].remember);
  }
});

test('a question, wrong pack, new serving, or conflicting category cannot complete an ambiguous request', () => {
  for (const [name,answer] of [['两份水矫','十份'],['Hunan','虾吗？'],['fried rice','不要鸡肉'],
    ['蒸虾','十个装'],['两杯 lemonade','不要蓝色的'],['Lo mein','chicken or shrimp']]) {
    const {q}=reviewSession({});
    q.text(name,false);
    q.text(answer,false);
    assert.equal(q.state().actions.length,0,name);
    assert.ok(q.state().unknown.length,name);
  }
  const {q}=reviewSession({'两份鸡老面':['lm:3',2,-1]});
  q.text('两份鸡老面。套餐',false);
  assert.ok(!q.state().actions.some(a=>a.id==='combo:9' && a.opt===0));
  assert.deepEqual(book.list(),[]);
});

test('a literal name stays separate from a guess, with complete packaging and portion evidence', () => {
  for(const [text,id,qty,opt] of [['鱼香 shrimp 套餐','combo:15',1,0],['鸡翅拼盘儿','platter:0',1,-1],
    ['我要那个八个装的 fried 饺子','app:18',1,0],['两份排骨伟拼盘','platter:4',2,-1]]) {
    const s=reviewed(text).state();
    assert.deepEqual(s.actions.map(a=>[a.id,a.qty,a.opt]),[[id,qty,opt]],text);
  }
  assert.deepEqual(names.matcher.hints('Plain rice'),['side:0']);
  const {q}=reviewSession({'Plain rice':['fr:0',1,-1]});
  q.text('Plain rice',false);
  assert.deepEqual(q.state().actions.map(a=>a.id),['side:0']);
});

// English transcripts collected separately from the bilingual short-name
// fixtures. Only the four decisions below depend on a model recommendation.
// Empty replies exercise the real menu parser and protections on every turn.
const englishOrders = JSON.parse(read('./english-orders.json'));
const englishDecisions = {
  'two large kung pow chickens':['ck:6',2,1],
  'large pepper stake':['beef:2',1,1],
  'Shrimp egg foo young':['efy:4',1,-1],
  'Two orders of chicken lo mein':['lm:3',2,-1]
};
for (const [phrases, expected] of englishOrders) {
  test('English order / ' + phrases.join(' / '), () => {
    const {q,requests} = reviewSession(englishDecisions);
    for (const [i,phrase] of phrases.entries()) {
      if (i) {
        const s = q.state();
        assert(q.adopt(s.actions,s.focusKey,s.unknown,s.repeats,s.blocked));
      }
      q.text(phrase,false);
    }
    assert.equal(requests.length,phrases.length);
    const s = q.state();
    assert.equal(s.errors.length,0);
    assert.deepEqual(s.actions.map(a=>[a.id,a.qty,a.opt]),expected ? [expected] : []);
    if (expected) {
      assert.equal(s.unknown.length+s.repeats.length+s.sodas.length,0);
      assert.equal(s.actions[0].zh + s.actions[0].en,'');
      assert.equal(s.actions[0].op,'add');
    }
    q.close();
  });
}

test('one polite question may contain a whole English order and retains the spoken transcript', () => {
  const original = 'Hi, can I get a chicken wings platter with fries, two large cheese fries, one small shrimp fried rice, and two Cokes, please?';
  const {q,requests} = reviewSession({});
  q.text(original,false);
  const s = q.state();
  assert.equal(requests.length,1);
  assert.equal(s.history[0].text,original);
  assert.equal(s.unknown.length+s.repeats.length+s.sodas.length+s.errors.length,0);
  assert.deepEqual(s.actions.map(a=>[a.id,a.qty,a.opt]),[
    ['platter:0',1,2],['app:8',2,1],['fr:5',1,0],['drink:0',2,0]
  ]);
});

test('English questions, allergy lists and negatives cannot leak into additions after a pause', () => {
  for (const text of ['Cheese fries?', 'A large cheese fry?', 'Ten chicken wings?', 'Five chicken wings with ketchup?',
    'How much for spring rolls, two shrimp rolls and a Coke', 'I am allergic to lobster, shrimp rolls, and egg rolls',
    "I don't want shrimp rolls, two Cokes.", 'Hi, I do not want egg rolls, two Cokes.',
    'Could I get the price of chicken wings, a Coke and fries?']) {
    const {q,requests} = reviewSession({[text]:['app:8',1,1]});
    q.text(text,false);
    const s = q.state();
    assert.equal(requests.length,1,text);
    assert.equal(s.actions.length+s.sodas.length+s.errors.length,0,text);
    assert.equal(s.unknown.length,1,text);
  }
  for (const text of ['Can I get one Coke. Two shrimp rolls?', 'How much for soup, two rolls? One Coke.']) {
    const s = reviewed(text).state();
    assert.deepEqual(s.actions.map(a=>a.id),['drink:0'],text);
    assert.equal(s.unknown.length,1,text);
  }
});

test('an English pack must exist, and "both" cannot change just the last of two dishes', () => {
  for (const text of ['Can I get six-piece steamed dumplings?', 'Nine-piece fried dumplings',
    'Two orders of the nine-piece fried dumplings']) {
    assert.equal(reviewed(text).state().actions.length,0,text);
  }
  const {q}=reviewSession({});
  q.text('One chicken wings platter, one rib tips platter',false);
  assert.equal(q.state().actions.length,2);
  q.text('Both with pork fried rice.',false);
  assert.deepEqual(q.state().actions.map(a=>a.opt),[-1,-1]);
  assert(q.state().unknown.length>0);
});

test('English counter orders keep counts, distinguish cheese fries, and stop at a closing phrase', () => {
  for (const [text,expected] of [
    ['Can you get me a small fry, two cheeseburgers and a Coke?', [['app:7',1,0],['steak:0',2,0],['drink:0',1,0]]],
    ['I’ll do a cheeseburger, a large fry and then a Sprite. That’s everything for me.', [['steak:0',1,0],['app:7',1,1],['drink:1',1,0]]],
    ['One large cheese fry and one small fry, then a Pepsi.', [['app:8',1,1],['app:7',1,0],['drink:5',1,0]]],
    ['Just a cheeseburger and that’s it.', [['steak:0',1,0]]],
    ['And then two cheese burgers please.', [['steak:0',2,0]]],
    ['Just one fruit punch.', [['drink:10',1,0]]],
    ['That’s everything, thanks.', []]
  ]) {
    const {q,requests}=reviewSession({});
    q.text(text,false);
    const s=q.state();
    assert.equal(requests.length,1,text);
    assert.equal(s.history[0].text,text);
    assert.equal(s.errors.length+s.unknown.length+s.repeats.length+s.sodas.length,0,text);
    assert.deepEqual(s.actions.map(a=>[a.id,a.qty,a.opt]),expected,text);
  }
});

test('a total replaces the only recent spoken quantity, never adds a second row or assumes a size', () => {
  for (const [first,second,id,qty,opt] of [
    ['One cheeseburger','Make that two','steak:0',2,0],
    ['Can I get an iced tea?', 'Actually, make that three.','drink:6',3,0],
    ['A cheese fry','Make it two','app:8',2,-1],
    ['Two large fries','Make that one','app:7',1,1],
    ['One order of shrimp fried rice','The large one','fr:5',1,1],
    ['One Coke. No, make that two.',null,'drink:0',2,0],
    ['I’ll have a large fry, actually, make that three.',null,'app:7',3,1]
  ]) {
    const {q,requests}=reviewSession({'One cheeseburger':['steak:0',1,0]});
    q.text(first,false);
    if (second) {
      const s=q.state();
      assert(q.adopt(s.actions,s.focusKey,s.unknown,s.repeats,s.blocked));
      q.text(second,false);
    }
    const end=q.state();
    assert.equal(requests.length,second?2:1,first);
    assert.equal(end.errors.length+end.unknown.length+end.repeats.length,0,first);
    assert.deepEqual(end.actions.map(a=>[a.op,a.id,a.qty,a.opt]),[['add',id,qty,opt]],first);
  }
});

test('unnamed totals cannot overwrite a manual tap, a correction, an ambiguous row or an older turn', () => {
  for (const [first,change,edit] of [
    ['One Coke, one Sprite','Make it two'], ['A cheeseburger','Make that two',true],
    ['Two cheese fries','The large one'], ['One large fries','Make that 100'],
    ['One large fries','Make that two?'], [null,'Make that two']
  ]) {
    const {q}=reviewSession({});
    if (first) q.text(first,false);
    else q.manual({op:'add',target:-1,id:'app:7',qty:1,opt:1,zh:'',en:''});
    const s=q.state();
    const before=structuredClone(s.actions);
    if (edit) before[0].corrected=true;
    assert(q.adopt(before,s.focusKey,s.unknown,s.repeats,s.blocked));
    q.text(change,false);
    const end=q.state();
    assert.deepEqual(end.actions,before,change);
    assert.equal(end.unknown.length,1,change);
  }
});

test('an offer, unavailable stock or a dietary restriction scopes the entire list, not the next order', () => {
  for (const phrase of [
    'I wouldn’t like fries, a Coke and ice cream', 'We are out of egg rolls, fries and Coke',
    'My son cannot have milk, ice cream and cheese fries', 'Scratch the fries, a Coke and ice cream',
    'Would you like two burgers, fries and a Coke', 'Did you say fries, egg rolls and a Sprite',
    'How about a cheeseburger, two fries and a Sprite', 'My friend can’t drink tea, Coke or Sprite'
  ]) {
    const {q,requests}=reviewSession({[phrase]:['app:8',2,1]});
    q.text(phrase+'. I’ll take one water.',false);
    const s=q.state();
    assert.equal(requests.length,1);
    assert.equal(s.unknown.length,1,phrase);
    assert.deepEqual(s.actions.map(a=>a.id),['drink:3'],phrase);
  }
});

test('an unsupported product cannot turn into steak or erase a separately sized order of fries', () => {
  for(const [text,qty] of [
    ['Two lab burgers and a large fries.',1],
    ['A double cheeseburger and a large fry.',1],
    ['Give me two large fries and an apple pie.',2]
  ]) {
    const {q,requests}=reviewSession({'Two lab burgers':['steak:1',2,0],'double cheeseburger':['steak:0',1,0]});
    q.text(text,false);
    const s=q.state();
    assert.equal(requests[0].reviewParts.length,2,text);
    assert.equal(s.unknown.length,1,text);
    assert.deepEqual(s.actions.map(a=>[a.id,a.qty,a.opt]),[['app:7',qty,1]],text);
  }
});

test('modifiers do not license a different soup or a second wing platter', () => {
  const cloud={actions:[{op:'add',target:-1,id:'soup:6',qty:1,opt:-1,zh:'加面包丁',en:'with croutons'}],
    unmatched:[],ideas:[]};
  const m=names.matcher.resolve('Tomato soup with croutons',cloud,{actions:[],unmatched:['tomato soup']});
  assert.equal(m.actions.length,0);
  const {q}=reviewSession({'barbecue':['platter:11',1,-1]});
  q.text('Chicken wings with buffalo, barbecue, and spicy sauces, and a Coke.',false);
  const s=q.state();
  assert.deepEqual(s.actions.map(a=>a.id),['drink:0']);
  assert.equal(s.unknown.length,1);
  assert.match(s.unknown[0].text,/buffalo.*barbecue.*spicy sauces/);
});

test('a possible clipped Sprite in a menu list requires a tap and cannot change the other items', () => {
  for (const text of ['Coke, water, right, Pepsi.', 'Right. Coke. Water. Pepsi.']) {
    const {q,requests}=reviewSession({right:['drink:1',1,0],Right:['drink:1',1,0]});
    q.text(text,false);
    const s=q.state();
    assert.equal(requests.length,1);
    assert.deepEqual(s.actions.map(x=>x.id),['drink:0','drink:3','drink:5']);
    assert.equal(s.unknown.length,1);
    assert.deepEqual(s.unknown[0].choices.ids,['drink:1']);
    assert.equal(s.unknown[0].single,'');
    assert.equal(s.history[0].text,text);
  }
  for (const text of ['Right.', 'Coke, water, Pepsi, right?', 'No Coke, water, right, Pepsi.',
    'Would you like Coke, water, right, Pepsi?']) {
    const {q}=reviewSession({});
    q.text(text,false);
    assert.equal(q.state().actions.length,0,text);
    assert(!q.state().unknown.some(x=>x.choices && x.choices.ids.includes('drink:1')),text);
  }
});

test('a literal chicken tender stays on chicken fingers even when a skewer is suggested', () => {
  const {q}=reviewSession({'Chicken tender':['app:11',1,0]});
  q.text('Chicken tender.',false);
  assert.deepEqual(q.state().actions.map(a=>[a.id,a.qty,a.opt]),[['platter:8',1,-1]]);
  assert.equal(q.state().unknown.length,0);
});
