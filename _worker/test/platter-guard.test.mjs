import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { understand } from '../ai.mjs';
import { platterIssue } from '../platter.mjs';

const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const menu = JSON.parse(html.match(/<script id="menu"[^>]*>([\s\S]+?)<\/script>/)[1]);
const add = (id, opt = -1, qty = 1) => ({op:'add', target:-1, id, opt, qty});
const issue = (text, action, source = text, lines = []) => platterIssue(menu, text, action, lines, source);

test('a platter without a choice stays pending, never a piece, combo, or a default plain price', () => {
  for (const [text,id,qty] of [
    ['一份鸡翅','platter:0',1], ['鸡翅拼盘','platter:0',1],
    ['two orders of wings','platter:0',2], ['fried shrimp platter','platter:1',1],
    ['一份炸鸡肾拼盘','platter:2',1], ['排骨尾拼盘','platter:4',1]
  ]) {
    assert.equal(issue(text, add(id, -1, qty)), '', text);
    for (const wrong of [add(id, 0), add(id, 2), add('wings:0', 0), add('combo:8', 0), add('app:16', 0)]) {
      assert.match(issue(text, wrong), /拼盘/, text + ' ' + wrong.id);
    }
  }
});

test('the AI cannot trim either half of a single platter into a separate order', () => {
  for (const [text,main,side,id,opt,split] of [
    ['鸡翅拼盘配虾炒饭','鸡翅','虾炒饭','platter:0',4,'fr:5'],
    ['一份炸虾，配薯条','炸虾','薯条','platter:1',2,'app:7'],
    ['fried shrimp platter, with roast pork lo mein','fried shrimp','pork lo mein','platter:1',11,'lm:2'],
    ['chicken wing platter with shrimp F.R.','chicken wing','shrimp F.R.','platter:0',4,'fr:5'],
    ['four chicken wings with fries','chicken wings','fries','platter:0',2,'app:7'],
    ['一份鸡翅配分 five','鸡翅','分 five','platter:0',2,'app:7']
  ]) {
    assert.equal(issue(text, add(id, opt)), '', text);
    assert.match(issue(text, add('wings:0', 0), main), /拼盘/, text);
    assert.match(issue(text, add(id, 0), main), /拼盘/, text);
    assert.match(issue(text, add(split), side), /拼盘/, text);
    assert.match(issue(text, add(split)), /拼盘/, text);
  }
});

test('side prices depend on the main dish, including sized platters and skewers', () => {
  for (const [text,id,opt] of [['炸鸡肾拼盘配虾炒饭','platter:2',5],
    ['鸡串拼盘配虾炒饭','platter:15',6], ['炸虾拼盘配虾炒饭','platter:1',4]]) {
    assert.equal(issue(text, add(id,opt)), '', text);
    assert.match(issue(text, add(id,opt - 1)), /拼盘/, text);
    assert.match(issue(text, add('platter:0',opt)), /拼盘/, text);
  }
});

test('piece counts and seasoning on individual wings do not create platter orders', () => {
  for (const text of ['五只鸡翅', 'five chicken wings', 'five chicken wings with salt pepper ketchup']) {
    assert.equal(issue(text, add('wings:0', 0, 5)), '', text);
    assert.match(issue(text, add('platter:0', -1, 5)), /鸡翅|拼盘/, text);
  }
  assert.match(issue('四只鸡翅配薯条', add('platter:0', 2, 4)), /份数/);
  assert.equal(issue('四份鸡翅配薯条', add('platter:0', 2, 4)), '');
  assert.match(issue('鸡翅配芝士薯条', add('app:8'), '芝士薯条'), /拼盘/);
  assert.match(issue('鸡翅配白饭', add('side:0'), '白饭'), /拼盘/);
  assert.match(issue('五只鸡翅拼盘', add('platter:0', -1, 5)), /拼盘/);
  assert.match(issue('鸡米花拼盘小份', add('platter:13', 0)), /拼盘/);
});

test('real extra sides, combos, kids meals and explicitly plain choices remain separate', () => {
  const text = '一份炸虾配虾炒饭，再来一份大虾炒饭，鸡翅拼盘配薯条，还有五只鸡翅';
  assert.equal(issue(text, add('fr:5', 1), '虾炒饭'), '');
  assert.equal(issue(text, add('wings:0', 0, 5), '五只鸡翅'), '');
  assert.equal(issue(text, add('platter:0', 2), '鸡翅拼盘配薯条'), '');
  for (const join of ['然后','跟','加']) {
    assert.equal(issue('鸡翅拼盘配虾炒饭' + join + '一份大虾炒饭', add('fr:5',1), '一份大虾炒饭'), '');
  }
  const english = 'fried shrimp platter with fries and a large fries';
  assert.equal(issue(english, add('app:7', 1), 'fries'), '');
  assert.equal(issue(english, add('platter:1', 2), 'fried shrimp'), '');
  for (const [name,id,opt] of [
    ['儿童餐鸡翅配薯条','kids:0',0], ['kids fried shrimp with fries','kids:4',0],
    ['排骨尾套餐','combo:8',0], ['spare rib tips combination platter','combo:8',0],
    ['一份炸虾单点','platter:1',0], ['fried fish plain','platter:3',0], ['一份大炸鸡肾','platter:2',1]
  ]) assert.equal(issue(name, add(id,opt)), '', name);
});

test('an explicit side reply may edit a pending platter but cannot be sold as another dish', () => {
  const lines = [{id:'platter:1', n:1, pending:true, opt:'', zh:'炸虾', en:'Fried Shrimp'}];
  const before = structuredClone(lines);
  const edit = {op:'update',target:0,id:'',opt:4,qty:0};
  assert.equal(issue('配虾炒饭', edit, '配虾炒饭', lines), '');
  assert.match(issue('配虾炒饭', add('fr:5'), '虾炒饭', lines), /拼盘/);
  const previous = [{zh:'炸虾', en:'Fried Shrimp', opt:'配薯条 Fries', n:1}];
  assert.match(issue('with shrimp fried rice', add('fr:5'), 'shrimp fried rice', previous), /拼盘/);
  assert.equal(issue('另加一份虾炒饭', add('fr:5'), '虾炒饭', lines), '');
  assert.equal(issue('取消炸虾拼盘', {...edit,op:'remove'}, '取消炸虾拼盘', lines), '');
  assert.deepEqual(lines,before);
});

test('the Worker removes a split platter, keeps a separate drink and leaves the next platter pending', async t => {
  const text = '一份鸡翅拼盘配虾炒饭，fried shrimp platter，one Coke';
  const actions = [
    {...add('wings:0',0,4), source:'鸡翅'}, {...add('fr:5',1), source:'虾炒饭'},
    {...add('platter:1',0), source:'fried shrimp platter'}, {...add('drink:0',0), source:'one Coke'}
  ].map(a => ({...a, spoken:'', zh:'', en:''}));
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    status:'completed', output:[{type:'message', content:[
      {type:'output_text', text:JSON.stringify({actions, unmatched:[]})}
    ]}]
  }));
  const result = await understand({key:'mock', menu, text});
  assert.deepEqual(result.actions.map(a => [a.id, a.opt]), [['platter:1',-1], ['drink:0',0]]);
  assert.match(result.unmatched.join(' '), /拼盘/);
});
