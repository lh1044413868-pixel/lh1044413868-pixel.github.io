import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import order from '../../order-engine.js';

const source = readFileSync(new URL('../../review.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const menu = JSON.parse(html.match(/<script id="menu"[^>]*>([\s\S]+?)<\/script>/)[1]);
const add = (id, opt = -1, qty = 1) => ({ op: 'add', target: -1, id, opt, qty, zh: '', en: '' });

// Exercise the browser review handlers without network access or a browser dependency.
class Element {
  children = [];
  className = '';
  text = '';
  set textContent(value) { this.children = []; this.text = String(value); }
  get textContent() { return this.text + this.children.map(el => el.textContent).join(''); }
  getBoundingClientRect() { return { bottom: 0 }; }
  setAttribute(name, value) { this[name] = String(value); }
  appendChild(el) { this.children.push(el); return el; }
  removeChild(el) { this.children.splice(this.children.indexOf(el), 1); }
  all(cls) {
    const self = this.className.split(' ').includes(cls) ? [this] : [];
    return self.concat(this.children.flatMap(el => el.all(cls)));
  }
}

function preview(actions, unmatched = [], lines = [], locked = false) {
  const window = { WcwOrder: order };
  const root = new Element();
  const document = {
    createElement(tag) {
      if (locked) assert.ok(!['button', 'select', 'input'].includes(tag));
      return new Element();
    },
    getElementById: () => root
  };
  runInNewContext(source, { window, document });
  window.WcwReview.mount(root, menu, lines, { actions, unmatched, locked }, state => { root.state = state; },
    locked ? () => assert.fail('a read-only row must not mount a seasoning editor') : null);
  return root;
}

test('unmatched speech stays visible and unbilled without a separate ignore step', () => {
  const actions = [add('fr:4', 1, 2)];
  const view = preview(actions, ['一杯芒果奶昔', '谢谢']);
  const [warning] = view.all('rv-warning');
  assert.match(warning.textContent, /一杯芒果奶昔/);
  assert.match(warning.textContent, /谢谢/);
  assert.equal(view.state.partial, true);
  assert.deepEqual(view.state.result, order.apply(menu, [], actions));
  assert.equal(view.all('rv-ignore').length, 0);
});

test('unmatched speech alone cannot confirm a change to an existing order', () => {
  const { lines } = order.apply(menu, [], [add('soup:0', 0)]);
  const view = preview([], ['芒果奶昔'], lines);
  assert.match(view.all('rv-warning')[0].textContent, /芒果奶昔/);
  assert.equal(view.state.result, null);
  assert.ok(view.state.error);
});

test('missing sizes still block confirmation until chosen, even with unmatched speech', () => {
  const view = preview([add('app:8', -1, 3)], ['芒果奶昔']);
  assert.equal(view.state.result, null);
  assert.equal(view.state.actions[0].opt, -1);
  view.all('rv-opt')[1].onclick();
  assert.deepEqual(view.state.result, order.apply(menu, [], [add('app:8', 1, 3)]));
});

test('adjusting quantity and dismissing a row only changes that preview, never the original bill', () => {
  const { lines } = order.apply(menu, [], [add('soup:0', 0)]);
  const actions = [add('fr:4', 0), add('app:8', 1, 2)];
  const original = structuredClone({ lines, actions });
  const view = preview(actions, [], lines);
  const [first, second] = view.all('rv-item');
  second.all('rv-plus')[0].onclick();
  assert.equal(view.state.actions[1].qty, 3);
  assert.equal(first.all('rv-tools')[0].hidden, true);
  second.all('rv-more')[0].onclick();
  assert.equal(second.all('rv-tools')[0].hidden, false);
  first.all('rv-more')[0].onclick();
  assert.equal(second.all('rv-tools')[0].hidden, true);
  assert.equal(first.all('rv-tools')[0].hidden, false);
  assert.doesNotMatch(first.all('rv-skip')[0].textContent, /跳过/);
  first.all('rv-skip')[0].onclick();
  assert.equal(view.state.dismissed.action.id, actions[0].id);
  assert.equal(view.all('rv-item').length, 1);
  assert.deepEqual(view.state.result, order.apply(menu, lines, [add('app:8', 1, 3)]));
  view.all('rv-minus')[0].onclick();
  assert.equal(view.state.actions[0].qty, 2);
  view.all('rv-more')[0].onclick();
  view.all('rv-skip')[0].onclick();
  assert.equal(view.state.result, null);
  assert.deepEqual({ lines, actions }, original);
});

test('highlighting missing sizes never reorders dishes or loses their voice segment keys', () => {
  const actions = [add('soup:0', 0), add('app:8'), add('fr:4')].map((a, key) => ({ ...a, key }));
  const view = preview(actions);
  const rows = view.all('rv-item');
  const keys = () => Array.from(view.state.actions, a => a.key);
  assert.deepEqual(keys(), [0, 1, 2]);
  assert.deepEqual(view.all('rv-needs-size'), rows.slice(1));
  rows[1].all('rv-opt')[1].onclick();
  assert.deepEqual(view.all('rv-needs-size'), [rows[2]]);
  assert.equal(view.state.result, null);
  rows[2].all('rv-opt')[0].onclick();
  assert.equal(view.all('rv-missing').length, 0);
  assert.deepEqual(keys(), [0, 1, 2]);
  assert.deepEqual(view.state.result.lines.map(l => l.zh), ['云吞汤', '芝士薯条', '牛炒饭']);
  rows[1].all('rv-skip')[0].onclick();
  assert.deepEqual(keys(), [0, 2]);
  assert.equal(view.state.dismissed.action.key, 1);
});

test('platter options use buttons, collapse after selection and can be changed', () => {
  const view = preview([add('platter:0', -1, 2)]);
  const [options] = view.all('rv-options');
  const [toggle] = view.all('rv-current');
  const choices = view.all('rv-opt');
  assert.equal(choices.length, menu.find(c => c.id === 'platter').items[0].o.length);
  assert.equal(options.hidden, false);
  assert.equal(view.state.result, null);
  choices[2].onclick();
  assert.equal(options.hidden, true);
  assert.equal(toggle.hidden, false);
  assert.match(toggle.textContent, /配薯条/);
  assert.equal(view.state.actions[0].optionChosen, true);
  assert.deepEqual(view.state.result, order.apply(menu, [], [add('platter:0', 2, 2)]));
  toggle.onclick();
  assert.equal(options.hidden, false);
  choices[1].onclick();
  assert.equal(options.hidden, true);
  assert.deepEqual(view.state.result, order.apply(menu, [], [add('platter:0', 1, 2)]));
});

test('recording summary shows pending sizes, quantities, notes and amounts without interactive controls', () => {
  const ready = { ...add('fr:4', 1, 2), zh: '少油', en: 'Less oil', key: 'first' };
  const pending = { ...add('app:8', -1, 3), key: 'second' };
  const view = preview([ready, pending], ['未听清'], [], true);
  assert.equal(view.all('rv-locked').length, 2);
  assert.equal(view.state.result, null);
  assert.equal(view.all('rv-missing').length, 1);
  assert.equal(view.all('rv-needs-size')[0].all('rv-zh')[0].textContent, '芝士薯条');
  assert.match(view.all('rv-warning')[0].textContent, /未听清/);
  const first = view.all('rv-item')[0];
  assert.match(first.all('rv-options')[0].textContent, /大 Qt/);
  assert.equal(first.all('rv-qty')[0].textContent, '2');
  assert.match(first.all('rv-note')[0].textContent, /少油 \/ Less oil/);
  assert.equal(first.all('rv-amount')[0].textContent, '$' + order.apply(menu, [], [ready]).subtotal.toFixed(2));
  assert.equal(view.all('rv-tools').length, 0);
  assert.deepEqual(structuredClone(view.state.actions), [ready, pending]);
});
