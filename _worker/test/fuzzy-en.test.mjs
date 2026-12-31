import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import fuzzy from '../../fuzzy-en.js';

const read = file => readFileSync(new URL('../../' + file,import.meta.url),'utf8');
const html = read('index.html');
const menu = JSON.parse(html.match(/<script id="menu"[^>]*>([\s\S]+?)<\/script>/)[1]);
const {rank} = fuzzy.create(menu);
const ids = text => rank(text).map(r=>r.id);

test('similar English sounds preserve the actual dish, protein and course', () => {
  for (const [text,id] of [
    ['chiz frize','app:8'],['cheezfry','app:8'],['Cheese flies','app:8'],['cheese price','app:8'],
    ['French flies','app:7'],['fun fry','app:7'],['chiz stake','steak:2'],['cheese steak role','app:4'],
    ['chiken brocli','ck:0'],['chickinbrocli','ck:0'],['chickn brocolli','ck:0'],
    ['terriyaki bebe shrimp','app:9'],['Terry Yaki bay bee shimp','app:9'],
    ['shimp low main','lm:5'],['chick in low mean','lm:3'],['pork chow mane','cm:0'],
    ['chicekn fly lice','fr:3'],['chicken fride rice','fr:3'],['shrimp mai fan','mf:4'],
    ['pork egg fu yung','efy:1'],['general toes shimp','chef:9'],['kung pow chickn','ck:6'],
    ['kung po chicken','ck:6'],['shrem broklee','sea:0'],['shimp egg role','app:3'],
    ['mishroom chicken','ck:8'],['taki baby shrimp','app:9'],['chicken brocly','ck:0'],
    ['moo goo guy pan','ck:8'],['sichuan chiken','ck:4'],['Won ton soup','soup:0'],
    ['krab rangoon','app:5'],['can I have moz sticks please','app:12'],['onion rigns','app:6'],
    ['crab rang goon','app:5'],['mozzarella stix','app:12'],['mountain do','drink:2'],
    ['pink lemon aid','drink:7'],['shrimp with lobsta sauce','sea:2'],['funnel kayk','ice:3'],
    ['krab ran goon','app:5'],['moz stiks','app:12'],['Mountain due','drink:2'],
    ['blue lemon aide','drink:8'],['yellow lemonaid','drink:9'],['lobsta source shimp','sea:2'],
    ['funnel kake fries','ice:4'],
    ['BBQ wngs','platter:11'],['wngs','wings:0'],['moutain dew','drink:2'],['ice tea','drink:6']
  ]) {
    const list = rank(text);
    assert.equal(list.length && list[0].id,id,text);
    assert.ok(list[0].score < 0.9,text);
    assert.equal(new Set(list.map(row=>row.id)).size,list.length);
    for (const [i,row] of list.entries()) {
      assert.deepEqual(Object.keys(row),['id','score']);
      assert.ok(row.score >= 0.7 && row.score <= (i ? list[i-1].score : 1));
    }
  }
  assert.deepEqual(ids('Cheese flies'),['app:8']);
  assert.deepEqual(ids('French flies'),['app:7']);
  assert.equal(rank('Cheese Fries')[0].score,1);
});

test('menu ambiguity survives, while explicit categories constrain the suggestions', () => {
  for (const [text,wanted] of [
    ['chiken brocli',['ck:0','combo:0','meal:0']], ['steem dumplins',['app:17','app:20']],
    ['fried dumplins',['app:18','app:21']], ['general toes',['ck:10','combo:3','chef:8','chef:9']],
    ['chiken wings',['wings:0','platter:0']], ['Tayaki shimp',['app:9','app:10']],
    ['lo main',['lm:0','lm:1','lm:2','lm:3','lm:4','lm:5','lm:6']]
  ]) {
    const actual = ids(text);
    for (const id of wanted) assert.ok(actual.includes(id),text+' -> '+id);
  }
  assert.ok(!ids('lo main').some(id=>id.startsWith('cm:') || id==='combo:9'));
  assert.ok(!ids('chow main').some(id=>id.startsWith('lm:')));
  for (const [text,id] of [
    ['chiken brocli entree','ck:0'],['chiken brocli meal box','meal:0'],['combo chiken brocli','combo:0'],
    ['shrimp low main combo','combo:9'],['chiken low main lunch','combo:9'],
    ['lunch shimp lo main','combo:16'],['pork foo yung lunch','combo:10'],
    ['shrimp egg foo yung combo','combo:10'],['shimp foo yung lunch','combo:17'],
    ['kids chiken winks','kids:0'],["chef's General toes shimp",'chef:9']
  ]) assert.deepEqual(ids(text),[id],text);
  assert.ok(ids('chiken wings platter').every(id=>id.startsWith('platter:')));
  assert.deepEqual(ids('chicken low main combo'),[]);
  assert.deepEqual(ids('combo chiken low main lunch'),[]);
});

test('known words cannot be approximated into a different food, and unrelated instructions stay out', () => {
  for (const t of [
    null,[],123,'', 'a'.repeat(120), 'hello','thank you','sorry','money','paper','carry',
    'close the door','cash or card','how much','where is my order','cheap','rain','customer',
    'diet coke','coke zero','pepsi sugar free','purple lemonade','allergic to shrimp','shrimp allergy',
    'chicken and fries','cheese five chicken wings','fries and chicken wings','chiken wings and shimp',
    '3 chiz frize','five wings','no chiken','change the chiken','hold the sauce','garlic',
    'salt pepper ketchup','hot','ice','chicken with','cheese flies?', 'noodles without shrimp',
    'chiken brocli, cheese flies','chiken brocli. shrimp','chiken brocli\nshrimp','chiken不要辣'
  ]) assert.deepEqual(rank(t),[],String(t));
  assert.ok(!ids('fried shrimp').includes('fr:5'));
  assert.ok(!ids('cheese steak').includes('app:12'));
});

test('one dropped letter in a long word still leaves the menu item among the first four choices', () => {
  let cases = 0;
  for (const category of menu) {
    for (const [i,dish] of category.items.entries()) {
      // Dual lunch descriptions, value meal numbers and piece counts have
      // their own parsing rules. Exercise only the name component here.
      const text = dish.en.replace(/ \([^)]+\)$/,'').replace(/^Kids: \d+ /,'kids ').replace(' / Rice','');
      if (/[#:]/.test(text)) continue;
      const words = text.match(/[a-zA-Z]{5,}/g);
      if (!words) continue;
      const longest = words.sort((a,b)=>b.length-a.length)[0];
      const mid = Math.floor(longest.length/2);
      const input = text.replace(longest,longest.slice(0,mid)+longest.slice(mid+1));
      const id = category.id + ':' + i;
      assert.ok(ids(input).slice(0,4).includes(id),input+' -> '+id);
      cases++;
    }
  }
  assert.ok(cases >= 175);
});

test('browser module follows the supplied menu and returns fresh plain results without side effects', () => {
  const window = {};
  runInNewContext(read('fuzzy-en.js'),{window});
  const fixture = [{id:'sample',items:[{en:'Blueberry Pancakes'},{en:'Cheese Fries'}]}];
  const before = JSON.stringify(fixture);
  const search = window.WcwFuzzyEn.create(fixture);
  const result = search.rank('bluberry pancakes');
  assert.equal(result[0].id,'sample:0');
  result[0].id = 'changed';
  assert.equal(search.rank('bluberry pancakes')[0].id,'sample:0');
  assert.equal(search.rank('chiz frize')[0].id,'sample:1');
  assert.equal(search.rank('chiken brocli').length,0);
  assert.equal(JSON.stringify(fixture),before);
});
