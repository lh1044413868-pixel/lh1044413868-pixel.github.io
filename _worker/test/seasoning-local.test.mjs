import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import local from '../../local-order.js';
import order from '../../order-engine.js';

const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const menu = JSON.parse(html.match(/<script id="menu"[^>]*>([\s\S]+?)<\/script>/)[1]);
const allThree = '盐、胡椒、番茄酱 / Salt, Pepper, Ketchup';

function propose(text, lines = [], catalog = menu) {
  const result = local.parse(catalog, lines, text);
  assert.equal(result.text, text);
  assert.deepEqual(result.unmatched, [], text);
  return result.actions;
}

function ticket(text, lines = []) {
  return order.apply(menu, lines, propose(text, lines));
}

function unresolved(text, lines = []) {
  const result = local.parse(menu, lines, text);
  assert.deepEqual(result.actions, [], text);
  assert.ok(result.unmatched.length, text);
}

test('condiments on individual wings never select a platter or add a charge', () => {
  for (const text of [
    '五只炸鸡翅，salt pepper ketchup', '五只炸鸡翅加盐胡椒番茄酱',
    '五只鸡翅，盐，胡椒，番茄酱', '5 chicken wings each salt pepper ketchup',
    '五只鸡翅，salt和胡椒粉和蕃茄酱', '五只鸡翅 盐、PEPPER、西红柿酱',
    '5 fried chicken wings each with salt & pepper & ketchup'
  ]) {
    const actions = propose(text);
    assert.deepEqual(actions.map(a => [a.id, a.opt, a.qty]), [['wings:0', 0, 5]], text);
    const receipt = order.apply(menu, [], actions);
    assert.equal(receipt.lines[0].note, allThree);
    assert.equal(receipt.subtotal, ticket('五只鸡翅').subtotal);
  }
});

test('a spoken combo, cheese fries and individually counted wings keep their quantities and sides', () => {
  const sentence = "One chicken broccoli with combo, three cheese fries, and five chicken wings, and salt pepper ketchup. That's it.";
  const actions = propose(sentence);
  assert.deepEqual(actions.map(a => [a.id,a.opt,a.qty,a.zh,a.en]), [
    ['combo:0', 0, 1, '', ''],
    ['app:8', -1, 3, '', ''],
    ['wings:0', 0, 5, '盐、胡椒、番茄酱', 'Salt, Pepper, Ketchup']
  ]);
  assert.throws(() => order.apply(menu, [], actions), /规格/);
  assert.deepEqual(propose(sentence.replace('three', 'three, three') + ' Thank you.'), actions);
  assert.deepEqual(propose('one chicken broccoli combo'), actions.slice(0,1));
  assert.deepEqual(propose('5 chicken wings'), propose('五只鸡翅'));
  assert.deepEqual(propose('five orders of chicken wings'), propose('五份鸡翅'));
  assert.deepEqual(propose('one order of chicken wings with fries'), propose('一份鸡翅配薯条'));
  assert.deepEqual(propose('fried chicken wings (4)'), propose('一份鸡翅'));
  unresolved('chicken wings');
});

test('fries stay the selected side or dish, with one shared bilingual note', () => {
  for (const text of ['一份鸡翅配薯条，salt、pepper、ketchup', '一份鸡翅配分 five，盐胡椒番茄酱']) {
    assert.deepEqual(propose(text).map(a => [a.id, a.opt]), [['platter:0', 2]]);
    assert.equal(ticket(text).lines[0].note, allThree);
  }
  const [fries] = ticket('one large French fries with salt and pepper and ketchup').lines;
  assert.deepEqual([fries.zh, fries.opt, fries.note], ['薯条', '大 Lg', allThree]);
  unresolved('一份鸡翅配七 five，盐');
});

test('portion-specific modifiers and existing instructions stay on the right dish', () => {
  const split = ticket('两份大七 five，一份不要盐，一份番茄酱另放');
  assert.deepEqual(split.lines.map(l => [l.zh,l.n,l.opt,l.note]), [
    ['芝士薯条', 1, '大 Lg', '不要盐 / No Salt'],
    ['芝士薯条', 1, '大 Lg', '番茄酱另放 / Ketchup on the Side']
  ]);
  assert.deepEqual(split, ticket('两份大七five一份不要盐一份番茄酱另放'));
  assert.deepEqual(split, ticket('two large cheese fries, one with no salt, one with ketchup on the side'));
  const sides = ticket('一份小分 five，少盐、extra pepper、另放西红柿酱');
  assert.equal(sides.lines[0].note, '少盐、多放胡椒、番茄酱另放 / Less Salt, Extra Pepper, Ketchup on the Side');
  assert.equal(ticket('大牛炒饭少油少放盐不要葱').lines[0].note, '少油、少盐、不要葱 / Less Oil, Less Salt, No Scallions');
  assert.equal(ticket('五只鸡翅，extra salt，少放胡椒，不要ketchup').lines[0].note,
    '多放盐、少胡椒、不要番茄酱 / Extra Salt, Less Pepper, No Ketchup');
});

test('menu names win over condiment suffixes, including Salt & Pepper names', () => {
  for (const text of ['one large pepper steak', 'one large pepper steak with onion']) {
    const [a] = propose(text);
    assert.deepEqual([a.id,a.opt,a.zh,a.en], ['beef:2',1,'','']);
  }
  const catalog = menu.concat({id:'fixture', items:[
    {zh:'椒盐虾', en:'Salt & Pepper Shrimp', o:[{l:'',p:1}]},
    {zh:'椒盐', en:'Salt & Pepper', o:[{l:'',p:1}]}
  ]});
  const rows = propose('one salt and pepper shrimp and one salt & pepper with ketchup', [], catalog);
  assert.deepEqual(rows.map(a => [a.id,a.en]), [['fixture:0',''], ['fixture:1','Ketchup']]);
});

test('standalone condiments require one target, preserve prior notes and cannot delete a dish', () => {
  const draft = ticket('大牛炒饭少油').lines, saved = structuredClone(draft);
  const actions = propose('盐，pepper 和 ketchup', draft);
  assert.deepEqual(actions.map(a => [a.op,a.target,a.qty,a.id,a.opt]), [['update',0,0,'',-1]]);
  const updated = order.apply(menu, draft, actions).lines;
  assert.equal(updated[0].note, '少油、盐、胡椒、番茄酱 / Less Oil, Salt, Pepper, Ketchup');
  assert.deepEqual(draft, saved);
  const custom = [{...draft[0], note:'Sauce in a separate bag'}];
  assert.equal(ticket('少盐', custom).lines[0].note, '少盐 / Sauce in a separate bag, Less Salt');
  unresolved('盐和胡椒');
  unresolved('salt pepper ketchup', ticket('一份大薯条，五只鸡翅').lines);
  unresolved('取消盐', updated);
  unresolved('remove ketchup', updated);
  unresolved('盐，春卷', draft);
  unresolved('extra salt', ticket('小薯条，不要盐').lines);
  unresolved('小薯条，少盐，extra salt');
  unresolved('小薯条，不要盐和胡椒');
  unresolved('five chicken wings no salt and pepper');
  assert.equal(ticket('小薯条，不要盐和不要胡椒').lines[0].note, '不要盐、不要胡椒 / No Salt, No Pepper');
  assert.equal(ticket('小薯条，盐，salt').lines[0].note, '盐 / Salt');
});

test('unrecognized Cajun references are preserved, not silently turned into ketchup', () => {
  for (const text of ['五只炸鸡翅，椒盐卡真', '5 chicken wings each, salt pepper Cajun']) {
    const proposal = local.parse(menu, [], text);
    assert.equal(proposal.text, text);
    assert.match(proposal.unmatched.join(' '), /卡真|Cajun/);
    assert.ok(proposal.actions.every(a => !/番茄酱|ketchup/i.test(a.zh + a.en)));
  }
});
