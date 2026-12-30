import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import local from '../../local-order.js';
import order from '../../order-engine.js';
import { understand } from '../ai.mjs';

const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const menu = JSON.parse(html.match(/<script id="menu"[^>]*>([\s\S]+?)<\/script>/)[1]);
const dishes = menu.flatMap(c => c.items.map((dish, i) => ({ id: c.id + ':' + i, dish })));

function dictate(text, lines = []) {
  const proposal = local.parse(menu, lines, text);
  assert.deepEqual(proposal.unmatched, [], text);
  return order.apply(menu, lines, proposal.actions);
}

test('every menu option resolves to its own price, label and bilingual names', () => {
  assert.ok(dishes.length);
  for (const { id, dish } of dishes) {
    assert.ok(dish.o.length, id);
    dish.o.forEach(({ l, p }, opt) => {
      const add = { op: 'add', id, target: -1, opt, qty: 1 };
      assert.deepEqual(order.apply(menu, [], [add, add]), {
        lines: [{ en: dish.en, zh: dish.zh, opt: l, p, n: 2, note: '' }],
        subtotal: p * 2
      }, id);
    });
  }
});

test('split notes in both languages, then edit one line without changing the draft', () => {
  const draft = dictate('两份大牛炒饭，一个不要葱，一个少油，再来一份小虾炒饭');
  assert.deepEqual(draft, dictate('Two large beef fried rice, one with no scallions, one with less oil and one small shrimp fried rice.'));
  assert.deepEqual(draft.lines.map(l => [l.zh, l.n, l.note.toLowerCase()]), [
    ['牛炒饭', 1, '不要葱 / no scallions'], ['牛炒饭', 1, '少油 / less oil'], ['虾炒饭', 1, '']
  ]);
  const original = structuredClone(draft);
  const change = dictate('刚才那个虾炒饭换成大的', draft.lines);
  const result = dictate('把不要葱的那份取消', change.lines);
  assert.deepEqual(result.lines.map(l => [l.zh, l.opt]), [['牛炒饭', '大 Qt'], ['虾炒饭', '大 Qt']]);
  assert.match(result.lines[0].note, /少油/);
  assert.deepEqual(draft, original);
});

test('unknown dishes, missing sizes and invalid changes cannot be silently billed', () => {
  const { actions, unmatched } = local.parse(menu, [], '一份牛炒饭，一份三文鱼寿司');
  assert.deepEqual(unmatched, ['一份三文鱼寿司']);
  assert.deepEqual(actions.map(a => a.id), ['fr:4']);
  assert.equal(actions[0].opt, -1);
  assert.throws(() => order.apply(menu, [], actions), /规格/);
  const [add] = local.parse(menu, [], '一份大牛炒饭').actions;
  const [line] = order.apply(menu, [], [add]).lines;
  const previous = { ...line, p: line.p - 1 };
  assert.deepEqual(order.apply(menu, [previous], [add]).lines, [previous, line]);
  for (const invalid of [{ ...add, price: 0 }, { ...add, qty: 0 }, { op: 'remove', target: 0, qty: 2 }]) {
    assert.throws(() => order.apply(menu, [line], [invalid]));
  }
});

// Replace fetch for the whole provider call, including the optional transcription.
function provider(t, actions) {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, { body }) => {
    requests.push(body);
    if (url.endsWith('/audio/transcriptions')) return Response.json({ text: '一份春卷' });
    const text = JSON.stringify({ actions, unmatched: [] });
    return Response.json({ status: 'completed', output: [
      { type: 'message', content: [{ type: 'output_text', text }] }
    ] });
  });
  return requests;
}

test('AI receives a strict menu schema and only the permitted order fields', async t => {
  const [add] = local.parse(menu, [], '一份春卷').actions;
  const requests = provider(t, [{ ...add, p: 0 }]);
  const [existing] = dictate('一份小云吞汤').lines;
  const lines = [{ ...existing, cust: 'omit', phone: 'omit', rc: 'omit' }];
  const audio = new File(['fixture'], 'omit.wav', { type: 'audio/wav' });
  const result = await understand({ key: 'offline', menu, lines, audio });
  assert.equal(requests.length, 2);
  assert.equal(requests[0].get('file').name, 'order.wav');
  const body = JSON.parse(requests[1]);
  assert.equal(body.store, false);
  assert.equal(body.text.format.strict, true);
  const schema = body.text.format.schema.properties.actions.items;
  assert.equal(schema.additionalProperties, false);
  assert.deepEqual(schema.properties.id.enum, ['', ...dishes.map(d => d.id)]);
  const { en, zh, opt, n, note } = existing;
  assert.deepEqual(JSON.parse(body.input), { text: '一份春卷', lines: [{ target: 0, en, zh, opt, n, note }] });
  assert.deepEqual(result.actions, [add]);
});

test('reject an out-of-menu provider response even if it looks structured', async t => {
  const [add] = local.parse(menu, [], '一份春卷').actions;
  provider(t, [{ ...add, id: 'unknown:0' }]);
  await assert.rejects(understand({ key: 'offline', menu, text: '一份春卷' }), { code: 'ai_invalid' });
});

test('quoted sizes and sides take precedence over guessed option numbers', async t => {
  const base = { op: 'add', id: 'fr:4', qty: 1, target: -1, opt: 0, zh: '', en: '' };
  provider(t, [
    {...base, spoken: ''},
    {...base, spoken: 'small'},
    {...base, id: 'soup:0', spoken: 'large'},
    {...base, id: 'platter:0', spoken: '配薯条', opt: 3}
  ]);
  const { actions } = await understand({ key: 'offline', menu, text: 'Two beef fried rice, large wonton soup, 鸡翅配薯条' });
  assert.deepEqual(actions.map(a => a.opt), [-1, -1, 1, 2]);
  assert.throws(() => order.apply(menu, [], actions), /规格/);
});
