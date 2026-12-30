import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import local from '../../local-order.js';
import soda from '../../voice-soda.js';

const source = readFileSync(new URL('../../word-picker.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const menu = JSON.parse(html.match(/<script id="menu"[^>]*>([\s\S]+?)<\/script>/)[1]);
const platters = menu.find(cat => cat.id === 'platter');

// Exercise the picker as a browser script with the real menu and search handlers.
class Element {
  children = [];
  className = '';
  text = '';
  value = '';
  get firstChild() { return this.children[0]; }
  set textContent(value) { this.children = []; this.text = String(value); }
  get textContent() { return this.text + this.children.map(el => el.textContent).join(''); }
  setAttribute(name, value) { this[name] = String(value); }
  appendChild(el) { this.children.push(el); }
  all(cls) {
    const self = this.className.split(' ').includes(cls) ? [this] : [];
    return self.concat(this.children.flatMap(el => el.all(cls)));
  }
}

function picker() {
  const root = new Element(), calls = [];
  const window = { WcwLocal: local, WcwSoda: soda };
  runInNewContext(source, { window, document: { createElement: () => new Element() } });
  window.WcwPicker.mount(root, menu, { id: 'wings:0', phrase: '鸡翅', learn: true },
    choice => calls.push({ ...choice }), () => calls.push('cancel'));
  const [input] = root.all('wp-search');
  function search(text) {
    input.value = text;
    input.oninput();
    return root.all('wp-item').map(button => button['data-wp-id']);
  }
  return { root, calls, search, window };
}

test('a platter category search lists only the menu platters even after choosing another tab', () => {
  const { root, search, calls } = picker();
  root.all('wp-cat').find(tab => tab.textContent === '饮料').onclick();
  const ids = platters.items.map((_, i) => 'platter:' + i);
  for (const query of ['拼盘', '特色拼盘', '拼盤', 'Platter', ' PLATTERS ']) {
    assert.deepEqual(search(query), ids, query);
    assert.equal(root.all('wp-platter').length, ids.length);
  }
  assert.deepEqual(search('不存在的拼盘'), []);
  assert.equal(root.all('wp-empty').length, 1);
  assert.equal(search('').length, menu.reduce((sum, c) => sum + c.items.length, 0));
  assert.deepEqual(calls, []);
});

test('platter and dish names work in either order without offering single wings or kids meals', () => {
  const { root, search, calls } = picker();
  const wings = platters.items.flatMap((dish, i) => dish.zh.includes('鸡翅') ? ['platter:' + i] : []);
  assert.equal(wings[0], 'platter:0');
  for (const query of ['鸡翅拼盘', '拼盘 鸡翅', '鸡翅 platter']) {
    assert.deepEqual(search(query), wings, query);
  }
  assert.deepEqual(search('蒜蓉鸡翅拼盘'), ['platter:10']);
  assert.deepEqual(search('platter fried shrimp'), ['platter:1']);
  for (const query of ['炸鸡翅拼盘', 'Platter Chicken Wings', 'chicken wings platter']) {
    assert.deepEqual(search(query), ['platter:0'], query);
  }
  assert.deepEqual(calls, []);
  root.all('wp-item')[0].onclick();
  assert.deepEqual(calls, [{ id: 'platter:0', remember: true }]);
});

test('the correction list distinguishes platter pricing from each and keeps the current choice until tapped', () => {
  const { root, calls, search } = picker();
  search('鸡翅');
  const row = id => root.all('wp-item').find(el => el['data-wp-id'] === id);
  const platter = row('platter:0'), each = row('wings:0');
  assert.match(platter.all('wp-category')[0].textContent, /拼盘.*Platter/);
  assert.match(each.all('wp-category')[0].textContent, /每只.*Each/);
  assert.equal(platter.all('wp-price')[0].textContent, '$6.00 – $11.50');
  assert.equal(each.all('wp-price')[0].textContent, '$1.50');
  assert.equal(each['aria-current'], 'true');
  assert.equal(platter['aria-current'], undefined);
  root.all('wp-cancel')[0].onclick();
  assert.deepEqual(calls, ['cancel']);
});

test('leaving a platter query restores soda, exact drink and ordinary dish matching', () => {
  const { search, window } = picker();
  search('拼盘');
  for (const query of ['汽水', 'sodas', 'soft drink']) assert.deepEqual(search(query), soda.ids);
  assert.deepEqual(search('干姜汽水'), ['drink:4']);
  assert.deepEqual(search('雪碧'), ['drink:1']);
  assert.deepEqual(search('牛炒饭'), ['fr:4']);
  delete window.WcwSoda;
  assert.equal(search('鸡翅拼盘')[0], 'platter:0');
  assert.deepEqual(search('Ginger Ale'), ['drink:4']);
});
