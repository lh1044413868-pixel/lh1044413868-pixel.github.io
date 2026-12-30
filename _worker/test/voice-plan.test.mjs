import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import order from '../../order-engine.js';
import plan from '../../voice-plan.js';

const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const menu = JSON.parse(html.match(/<script id="menu"[^>]*>([\s\S]+?)<\/script>/)[1]);
const add = (id, opt = -1, qty = 1) => ({ op: 'add', target: -1, id, opt, qty, zh: '', en: '' });
const update = (target, changes) => ({ op: 'update', target, id: '', opt: -1, qty: 0, zh: '', en: '', ...changes });
const remove = (target, qty = 0) => ({ op: 'remove', target, id: '', opt: -1, qty, zh: '', en: '' });
const noOnions = { zh: '不要葱', en: 'No scallions' };

function recording(original = []) {
  let actions = [], focusKey = null, segmentId = 0;
  const saved = structuredClone(original);
  return {
    say(...incoming) {
      const inputs = { actions, incoming };
      const before = structuredClone(inputs);
      ({ actions, focusKey } = plan.append(menu, original, actions, focusKey, incoming, ++segmentId));
      assert.deepEqual(inputs, before, 'a continuation cannot edit an earlier proposal or its input');
      const snapshot = structuredClone(actions);
      const view = plan.context(menu, original, actions, focusKey);
      assert.deepEqual(actions, snapshot);
      assert.deepEqual(original, saved);
      for (const line of view.lines) {
        assert.equal(typeof line.pending, 'boolean');
        if (line.pending) assert.equal(line.opt, '');
        assert.ok(!('p' in line), 'speech context should not include prices');
      }
      return view;
    },
    receipt() {
      const result = order.apply(menu, original, actions);
      assert.deepEqual(original, saved);
      return result;
    }
  };
}

test('a pending size survives a note, then a spoken large completes the same two servings', () => {
  const voice = recording();
  const ketchup = { zh: '番茄酱', en: 'Ketchup' };
  const first = voice.say(add('app:8', -1, 2));
  assert.equal(first.focus, 0);
  assert.deepEqual(first.lines, [{
    id: 'app:8', en: 'Cheese Fries', zh: '芝士薯条', n: 2, opt: '', note: '', pending: true
  }]);
  assert.throws(() => voice.receipt(), /规格/);
  const second = voice.say(update(first.focus, { id: 'app:8', ...ketchup }));
  assert.deepEqual(second.lines, [{ ...first.lines[0], note: '番茄酱 / Ketchup' }]);
  assert.throws(() => voice.receipt(), /规格/);
  const third = voice.say(update(second.focus, { id: 'app:8', opt: 1 }));
  assert.deepEqual(third.lines, [{ ...second.lines[0], opt: '大 Lg', pending: false }]);
  assert.deepEqual(voice.receipt(), order.apply(menu, [], [{ ...add('app:8', 1, 2), ...ketchup }]));
});

test('a correction can refocus the first dish while the last dish keeps its own size and note', () => {
  const voice = recording();
  const first = voice.say(add('fr:4'), { ...add('soup:0', 0), zh: '少盐', en: 'Less salt' });
  const rice = first.lines.findIndex(l => l.id === 'fr:4');
  const revised = voice.say(update(rice, { opt: 1 }));
  assert.equal(revised.lines[revised.focus].id, 'fr:4');
  voice.say(update(revised.focus, noOnions));
  assert.deepEqual(voice.receipt(), order.apply(menu, [], [
    { ...add('fr:4', 1), ...noOnions }, { ...add('soup:0', 0), zh: '少盐', en: 'Less salt' }
  ]));
});

test('partial and full cancellations of an unsized addition leave the single-option dish intact', () => {
  const voice = recording();
  const first = voice.say(add('wings:0', 0, 5), add('app:7', -1, 3));
  assert.equal(first.lines[first.focus].id, 'app:7');
  const second = voice.say(remove(first.focus, 1));
  const fries = second.lines.findIndex(l => l.id === 'app:7');
  assert.equal(second.lines[fries].n, 2);
  assert.equal(second.lines[fries].pending, true);
  const last = voice.say(remove(fries));
  assert.deepEqual(last.lines.map(l => [l.id, l.n, l.opt, l.pending]), [['wings:0', 5, '', false]]);
  assert.deepEqual(voice.receipt(), order.apply(menu, [], [add('wings:0', 0, 5)]));
});

test('splitting one of three pending servings keeps both choices independent across segments', () => {
  const voice = recording();
  const first = voice.say(add('fr:4', -1, 3));
  const split = voice.say(update(first.focus, { qty: 1, ...noOnions }));
  assert.equal(split.lines.length, 2);
  assert.ok(split.lines.every(l => l.pending && l.id === 'fr:4'));
  const marked = split.lines.findIndex(l => l.note === '不要葱 / No scallions');
  const plain = split.lines.findIndex(l => !l.note);
  assert.equal(split.lines[marked].n, 1);
  assert.equal(split.lines[plain].n, 2);
  const sized = voice.say(update(marked, { opt: 1 }), update(plain, { opt: 0 }));
  assert.ok(sized.lines.every(l => !l.pending));
  voice.say(remove(sized.lines.findIndex(l => !l.note), 1));
  const receipt = voice.receipt();
  const expected = order.apply(menu, [], [add('fr:4', 0), { ...add('fr:4', 1), ...noOnions }]);
  assert.equal(receipt.subtotal, expected.subtotal);
  assert.equal(receipt.lines.length, 2);
  for (const line of expected.lines) assert.deepEqual(receipt.lines.find(l => l.note === line.note), line);
});

test('later targets use preview positions after removal but final edits still address the original bill', () => {
  const { lines } = order.apply(menu, [], [add('app:0', 0), add('fr:4', 0, 2), add('soup:0', 0)]);
  lines[1].p -= 1; // An existing ticket may predate the current menu.
  const voice = recording(lines);
  const first = voice.say(remove(0), add('app:7'));
  assert.deepEqual(first.lines.map(l => l.id), ['fr:4', 'soup:0', 'app:7']);
  const next = voice.say(update(0, { qty: 1, ...noOnions }), remove(1), update(2, { opt: 1 }));
  assert.equal(next.lines.length, 3);
  const plain = next.lines.findIndex(l => l.id === 'fr:4' && !l.note);
  voice.say(remove(plain));
  assert.deepEqual(voice.receipt(), order.apply(menu, lines, [
    remove(0), update(1, { qty: 1, ...noOnions }), remove(1, 1), remove(2), add('app:7', 1)
  ]));
});

test('replacing an original dish can introduce a missing size and later resolve it without double charging', () => {
  const { lines } = order.apply(menu, [], [add('app:0', 0)]);
  const voice = recording(lines);
  const changed = voice.say(update(0, { id: 'app:8' }));
  assert.deepEqual(changed.lines.map(l => [l.id, l.pending]), [['app:8', true]]);
  assert.throws(() => voice.receipt(), /规格/);
  const sized = voice.say(update(changed.focus, { opt: 1 }));
  assert.deepEqual(voice.receipt(), order.apply(menu, lines, [update(0, { id: 'app:8', opt: 1 })]));
  voice.say(remove(sized.focus));
  assert.deepEqual(voice.receipt(), { lines: [], subtotal: 0 });
});

test('identical mentions stay separate until billing so cancelling the last one keeps earlier servings', () => {
  const { lines } = order.apply(menu, [], [add('wings:0', 0, 2)]);
  const voice = recording(lines);
  voice.say(add('wings:0', 0, 3));
  const last = voice.say(add('wings:0', 0, 4));
  assert.deepEqual(last.lines.map(l => l.n), [2, 3, 4]);
  assert.equal(last.focus, 2);
  voice.say(remove(last.focus));
  assert.deepEqual(voice.receipt(), order.apply(menu, [], [add('wings:0', 0, 5)]));
});

test('a segment with a supplied price or excess changes cannot overwrite a valid preview', () => {
  const voice = recording();
  const first = voice.say(add('fr:4', 0, 2));
  const prior = voice.receipt();
  assert.throws(() => voice.say({ ...update(first.focus, { opt: 1 }), p: 0 }));
  assert.throws(() => voice.say(remove(first.focus, 1), update(first.focus, { qty: 2, ...noOnions })));
  assert.deepEqual(voice.receipt(), prior);
  voice.say(update(first.focus, { opt: 1 }));
  assert.deepEqual(voice.receipt(), order.apply(menu, [], [add('fr:4', 1, 2)]));
});
