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

function preview(actions, unmatched = [], lines = []) {
  const window = { WcwOrder: order };
  const root = new Element();
  const document = { createElement: () => new Element(), getElementById: () => root };
  runInNewContext(source, { window, document });
  window.WcwReview.mount(root, menu, lines, { actions, unmatched }, state => { root.state = state; });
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
