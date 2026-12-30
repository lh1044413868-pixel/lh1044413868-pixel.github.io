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

// Exercise the register's actual precedence (corrections, local parser,
// partial names, then API). No credentials, network, or order writes.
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
