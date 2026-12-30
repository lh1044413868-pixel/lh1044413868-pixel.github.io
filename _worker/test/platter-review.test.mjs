import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import order from '../../order-engine.js';

const source = readFileSync(new URL('../../review.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const menu = JSON.parse(html.match(/<script id="menu"[^>]*>([\s\S]+?)<\/script>/)[1]);
const platters = menu.find(c => c.id === 'platter').items;
const add = (id, opt = -1) => ({ op: 'add', target: -1, id, opt, qty: 2, zh: '', en: '' });

function preview(action, locked = false, lines = []) {
  const window = { WcwOrder: order }, elements = [];
  const document = {
    createElement(tag) {
      const el = {
        tag, appendChild() {},
        setAttribute(name, value) { this[name] = String(value); }
      };
      elements.push(el);
      return el;
    }
  };
  runInNewContext(source, { window, document });
  const view = {
    appendChild() {},
    all(cls) { return elements.filter(el => el.className.split(' ').includes('rv-' + cls)); },
    first(cls) { return this.all(cls)[0]; }
  };
  window.WcwReview.mount(view, menu, lines, { actions: [action], locked }, state => { view.state = state; });
  return view;
}

test('all platters prompt for a side and keep every choice bound to its actual menu price and index', () => {
  assert.ok(platters.length);
  platters.forEach((dish, index) => {
    const id = 'platter:' + index;
    const view = preview(add(id));
    assert.equal(view.first('prompt').textContent, '拼盘 · 请选择配餐');
    assert.equal(view.state.actions[0].opt, -1);
    assert.equal(view.state.result, null);
    assert.ok(view.first('missing'));
    const buttons = view.all('opt');
    assert.equal(buttons.length, dish.o.length);
    assert.ok(buttons.every(b => b['aria-pressed'] === 'false'));
    assert.ok(view.all('side').length && view.all('plain').length);
    for (const b of [...view.all('side'), ...view.all('plain')]) {
      const opt = buttons.indexOf(b), option = dish.o[opt], plain = /^单点/.test(option.l);
      assert.ok(view.all(plain ? 'plain' : 'side').includes(b));
      assert.equal(b.textContent, option.l);
      const toggle = view.first('current');
      if (view.first('options').hidden) toggle.onclick();
      b.onclick();
      assert.equal(view.state.actions[0].opt, opt);
      assert.deepEqual(view.state.result, order.apply(menu, [], [add(id, opt)]));
      assert.equal(view.first('missing'), undefined);
      assert.equal(view.first('options').hidden, true);
      assert.equal(toggle.textContent, (plain ? '' : '拼盘 · ') + option.l + ' $' + option.p.toFixed(2));
      assert.equal(b['aria-pressed'], 'true');
    }
  });
});

test('recording shows a recognized dish pending size or side and never selects a default', () => {
  for (const [id, prompt] of [['app:8', '已识别 · 停止后选规格'], ['platter:0', '已识别 · 停止后选拼盘配餐']]) {
    const view = preview(add(id), true);
    assert.equal(view.first('missing').textContent, prompt);
    assert.equal(view.state.actions[0].opt, -1);
    assert.equal(view.state.result, null);
    assert.equal(view.all('opt').length, 0);
  }
  assert.match(preview(add('platter:0', 0), true).first('options').textContent, /^单点 /);
  assert.match(preview(add('platter:0', 2), true).first('options').textContent, /^拼盘 · 配薯条 /);
});

test('editing a legacy ticket preserves its platter side and previous price', () => {
  const { lines } = order.apply(menu, [], [add('platter:0', 2)]);
  lines[0].p -= 1;
  const previous = structuredClone(lines);
  const view = preview({ op: 'update', id: '', target: 0, opt: -1, qty: 0, zh: '少盐', en: 'Less salt' }, false, lines);
  assert.match(view.first('current').textContent, /^拼盘 · 配薯条 /);
  assert.equal(view.state.result.subtotal, lines[0].p * lines[0].n);
  assert.deepEqual(lines, previous);
});
