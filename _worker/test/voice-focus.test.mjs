import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {runInNewContext} from 'node:vm';
import focus from '../../voice-focus.js';
import local from '../../local-order.js';
import spoken from '../../spoken.js';
import order from '../../order-engine.js';
import plan from '../../voice-plan.js';

const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const menu = JSON.parse(html.match(/<script id="menu"[^>]*>([\s\S]+?)<\/script>/)[1]);
function line(id, opt = 0, note = '', n = 1) {
  const [category, index] = id.split(':');
  const {zh, en, o} = menu.find(c => c.id === category).items[index];
  return opt < 0 ? {id, zh, en, opt:'', pending:true, n, note}
    : {zh, en, opt:o[opt].l, p:o[opt].p, n, note};
}
const draft = [line('app:7', 0, '少油 / Less Oil', 2), line('drink:0'), line('app:7', 1)];

function change(text, target, lines = draft) {
  const saved = structuredClone(lines);
  const proposal = focus.parse(menu, lines, target, text);
  assert.deepEqual(lines, saved, 'must not alter a ticket or pending rows');
  assert.equal(proposal && proposal.text, text, text);
  assert.deepEqual(proposal.unmatched, [], text);
  assert.equal(proposal.actions.length, 1, text);
  const [action] = proposal.actions;
  assert.equal(action.target, target === -1 ? 0 : target);
  assert.equal(action.qty, 0);
  assert.ok(!('p' in action) && !('price' in action));
  return action;
}

function blocked(text, target, lines = draft) {
  assert.deepEqual(focus.parse(menu, lines, target, text), {text, actions:[], unmatched:[text]}, text);
}

test('size changes follow the focused line, keep its quantity and notes, and use menu prices', () => {
  for (const text of ['那个改大的', '请把刚才那份改成大份吧', '换大份', '上一个要大的', '大份', 'large',
    'Make that a large.', 'change it to large', 'please switch the last one to large']) {
    const a = change(text, 0);
    assert.equal(a.op, 'update');
    assert.deepEqual(order.apply(menu, draft, [a]).lines,
      [line('app:7', 1, draft[0].note, 2), draft[1], draft[2]]);
  }
  for (const text of ['换小份', '那个改小的', '改成小份', '上一道换成小号', 'small', 'make it smaller']) {
    assert.deepEqual(order.apply(menu, draft, [change(text, 2)]).lines,
      [draft[0], draft[1], line('app:7')]);
  }
});

test('short cancellations remove exactly the focused row, even with duplicate names', () => {
  for (const text of ['那个不要了', '上一道取消', '把这个删掉', '不要那个了', '取消刚才那个',
    'cancel that', 'remove the previous item', 'take it off', 'cancel the last one please']) {
    const a = change(text, 0);
    assert.deepEqual(a, {op:'remove', target:0, id:'', opt:-1, qty:0, zh:'', en:''});
    assert.deepEqual(order.apply(menu, draft, [a]).lines, draft.slice(1));
  }
});

test('condiments stay bilingual and append to the focused food, never to the drink', () => {
  for (const text of ['给那个加盐胡椒番茄酱', '盐，胡椒粉，蕃茄酱', 'salt pepper ketchup',
    'add salt and pepper and ketchup to that one', 'salt pepper Cajun']) {
    const a = change(text, 0);
    const result = order.apply(menu, draft, [a]);
    assert.equal(result.lines[0].note, '少油、盐、胡椒、番茄酱 / Less Oil, Salt, Pepper, Ketchup');
    assert.equal(result.lines[0].opt, draft[0].opt);
    assert.deepEqual(result.lines.slice(1), draft.slice(1));
    blocked(text, 1);
  }
  for (const text of ['加番茄酱', '那个加点番茄酱', 'add ketchup to it', 'ketchup']) {
    assert.equal(change(text, 2).en, 'Ketchup');
  }
  assert.equal(change('改大，少盐', 0).zh, '少油、少盐');
  assert.equal(change('make it large with salt and pepper', 0).en, 'Less Oil, Salt, Pepper');
  assert.equal(change('那个不要冰', 1).en, 'No Ice');
  assert.equal(change('less ice', 1).zh, '少冰');
  blocked('少冰', 0);
});

test('no focus allows exactly one line, stale or non-integer focus never guesses', () => {
  for (const text of ['改大份', '上一道取消', '加盐', 'make it large', 'cancel that']) {
    change(text, -1, [draft[0]]);
    blocked(text, -1, []);
    blocked(text, -1);
    blocked(text, -1, [draft[0], draft[1]]);
    for (const invalid of [null, undefined, -2, 3, 0.2, '0', NaN]) blocked(text, invalid, [draft[0]]);
  }
});

test('a missed dish blocks both a stale focus and the one-line fallback, until explicitly cleared', () => {
  const single = [line('app:7')];
  const gaps = ['一份咕噜咕噜', '一杯柠檬水', '一份鸡…'];
  for (const gap of gaps) {
    const missed = local.parse(menu, single, gap);
    assert.ok(missed.unmatched.length, gap);
    assert.deepEqual(missed.actions, []);
    for (const text of ['那个改大的', '那个不要了', '加番茄酱', '改大', '那个', '上一道取消',
      '盐胡椒番茄酱', '换小份', 'no salt', 'less ice', 'cancel the last one', 'make it large']) {
      for (const [lines, target] of [[single, 0], [single, -1], [draft, 0], [draft, -1], [[line('app:7', -1)], 0]]) {
        assert.deepEqual(focus.parse(menu, lines, target, text, true), {text, actions:[], unmatched:[text]}, text);
      }
    }
  }
  for (const text of ['那个改大的', '那个不要了', '加番茄酱']) {
    assert.deepEqual(focus.parse(menu, single, -1, text, false).actions, [change(text, -1, single)]);
  }
});

test('a cut in the middle of a name or instruction cannot remove or resize the last dish', () => {
  for (const text of ['不要', '不要。', '不 要', '那个不要', '不要…', '大', '小', '大。', '小…', '那个，大']) {
    blocked(text, 0);
    blocked(text, -1, [draft[0]]);
  }
  assert.equal(change('不要盐', 0).en, 'Less Oil, No Salt');
  assert.equal(change('那个不要了', 0).op, 'remove');
  assert.equal(change('那个改大', 0).opt, 1);
  assert.equal(focus.parse(menu, draft, 0, '大虾炒饭'), null);
});

test('a gap also blocks unnamed kitchen modifiers normally passed to the full parser', () => {
  for (const text of ['再来点盐', '那个少油', '刚才那个不要葱', '椒盐', '胡椒粉另放', '去冰', '少冰',
    'extra pepper', 'no green onions', 'no MSG', 'with ketchup on the side', 'add KETCH UP', 'add Cajun']) {
    assert.deepEqual(focus.parse(menu, draft, 0, text, true), {text, actions:[], unmatched:[text]}, text);
  }
  const single = [line('app:7')];
  for (const text of ['saltpepperketchup', 'NoSalt', '盐胡 椒番 茄 酱', 'tomatoketchup', 'extraSalt',
    "i'd like salt", 'ketchup-on-the-side']) {
    assert.equal(local.parse(menu, single, text).actions[0].op, 'update', text);
    assert.deepEqual(focus.parse(menu, single, -1, text, true), {text, actions:[], unmatched:[text]}, text);
    const phrase = '那个，' + text;
    assert.deepEqual(focus.parse(menu, draft, 2, phrase, true),
      {text:phrase, actions:[], unmatched:[phrase]}, phrase);
  }
});

test('a pending menu ID can be sized, seasoned without a size, or removed', () => {
  const original = [draft[2]];
  const first = plan.append(menu, original, [], null, local.parse(menu, [], '两份薯条少油').actions, 1);
  const {lines:rows, focus:target} = plan.context(menu, original, first.actions, first.focusKey);
  assert.equal(target, 1);
  const pending = rows[target];
  assert.deepEqual(pending, line('app:7', -1, '少油 / Less Oil', 2));
  const note = change('加番茄酱', 1, rows);
  assert.deepEqual([note.id, note.opt, note.zh, note.en], ['app:7', -1, '少油、番茄酱', 'Less Oil, Ketchup']);
  const second = plan.append(menu, original, first.actions, first.focusKey, [note], 2);
  assert.throws(() => order.apply(menu, original, second.actions), /请选择.*规格/);
  const ctx = plan.context(menu, original, second.actions, second.focusKey);
  const a = change('大的', ctx.focus, ctx.lines);
  assert.deepEqual([a.id, a.opt], ['app:7', 1]);
  const chosen = plan.append(menu, original, second.actions, second.focusKey, [a], 3);
  assert.deepEqual(order.apply(menu, original, chosen.actions).lines[1],
    line('app:7', 1, '少油、番茄酱 / Less Oil, Ketchup', 2));
  const discard = plan.append(menu, original, first.actions, first.focusKey, [change('上一道取消', 1, rows)], 4);
  assert.deepEqual(order.apply(menu, original, discard.actions).lines, original);
  blocked('换小份', 0, [{...pending, id:'app:8'}]);
  blocked('换小份', 0, [{...pending, id:''}]);
});

test('the focused category and side cannot be silently replaced by another menu option', () => {
  const rows = [line('combo:0', 0), line('ck:0', 0), line('platter:2', 2), line('drink:0')];
  for (const i of [0, 2, 3]) blocked('那个换大的', i, rows);
  assert.equal(change('那个换大的', 1, rows).opt, 1);
  blocked('换小份', 0, [line('platter:2', -1)]);
  blocked('改大', 0, [{...draft[0], opt:'unrecognized'}]);
});

test('conflicts, incomplete commands and unclear portions stay visible without partial changes', () => {
  for (const text of ['那个', '改成', '改大还是小', '换大份，取消', '那个和上一道取消', '盐和不要盐',
    '取消番茄酱', '删除胡椒', '大份小份', 'large or small', 'cancel ketchup', 'no salt and pepper',
    'one with no salt', 'extra salt, no salt', '不要盐和胡椒']) blocked(text, 0);
  blocked('加盐', 0, [line('fr:4', 0, '不要盐 / No Salt')]);
  blocked('去冰', 0, [line('drink:0', 0, '少冰 / Less Ice')]);
});

test('named dishes, explicit edits and mixed requests return null for normal order parsing', () => {
  for (const text of ['加一份大七 five', '一杯可乐', '刚才那个虾炒饭换成大的', '取消小云吞汤',
    '那个不要了，再来一份春卷', '五只鸡翅加番茄酱', 'one large pepper steak',
    'change the fries to large', 'cancel the shrimp roll', 'add ketchup and one Coke', '']) {
    assert.equal(focus.parse(menu, draft, 0, text), null, text);
    assert.equal(focus.parse(menu, draft, 0, text, true), null, text);
  }
  for (const category of menu) for (const item of category.items) {
    for (const name of [item.zh, item.en]) {
      assert.equal(focus.parse(menu, draft, 0, name), null, name);
      assert.equal(focus.parse(menu, draft, 0, name, true), null, name);
    }
  }
});

test('the browser bundle exposes the same API without a module loader', () => {
  const window = {WcwLocal:local, WcwSpoken:spoken};
  const source = readFileSync(new URL('../../voice-focus.js', import.meta.url), 'utf8');
  runInNewContext(source, {window});
  const preview = window.WcwFocus.parse(menu, draft, 0, '加番茄酱');
  assert.deepEqual(JSON.parse(JSON.stringify(preview)), focus.parse(menu, draft, 0, '加番茄酱'));
});
