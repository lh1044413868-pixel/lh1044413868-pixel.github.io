(function () {
  'use strict';

  function node(parent, tag, cls, text) {
    var el = document.createElement(tag);
    el.className = 'wp-' + cls;
    if (text != null) el.textContent = text;
    if (tag === 'button') el.type = 'button';
    parent.appendChild(el);
    return el;
  }

  function key(s) {
    return s.toLowerCase().replace(/[\s.'’()（）-]/g, '');
  }

  function prices(item) {
    var values = item.o.map(function (o) { return o.p; });
    var low = Math.min.apply(null, values), high = Math.max.apply(null, values);
    return '$' + low.toFixed(2) + (high === low ? '' : ' – $' + high.toFixed(2));
  }

  function mount(container, menu, options, done, cancel) {
    container.textContent = '';
    var finished = false, category = '', choices = [], tabs = [];
    var panel = node(container, 'div', 'panel');
    var head = node(panel, 'div', 'head');
    node(head, 'h3', 'title', '纠正菜名');
    var close = node(head, 'button', 'close', '×');
    close.setAttribute('aria-label', '关闭纠正菜名');
    if (options.phrase) node(panel, 'div', 'phrase', '听到「' + options.phrase + '」');
    var searchBox = node(panel, 'div', 'search-box');
    var search = node(searchBox, 'input', 'search');
    search.type = 'search';
    search.placeholder = '搜中英文菜名，如鸡翅拼盘';
    search.setAttribute('aria-label', '搜索全部菜名');
    search.autocomplete = 'off';
    var cats = node(panel, 'div', 'cats');
    var list = node(panel, 'div', 'list');
    var foot = node(panel, 'div', 'foot');
    var remember;
    if (options.learn && options.phrase) {
      var label = node(foot, 'label', 'remember');
      remember = node(label, 'input', 'check');
      remember.type = 'checkbox';
      remember.checked = true;
      node(label, 'span', 'label', '确认点单后，同步到本店发音库');
    }
    var back = node(foot, 'button', 'cancel', '取消');
    close.onclick = back.onclick = function () {
      if (finished) return;
      finished = true;
      cancel();
    };

    function render() {
      var q = key(search.value), soda = window.WcwSoda;
      // A platter query can put the category before or after the dish name.
      var dish = q.replace(/^(?:(?:特色)?拼[盘盤]|platters?)|(?:(?:特色)?拼[盘盤]|platters?)$/, '');
      var sodaIds = soda && Array.isArray(soda.ids) && typeof soda.isGeneric === 'function' &&
        soda.isGeneric(search.value) ? soda.ids : null;
      var drink = !sodaIds && window.WcwLocal && window.WcwLocal.drinkId(search.value);
      list.textContent = '';
      tabs.forEach(function (tab) {
        tab.button.setAttribute('aria-pressed', String(tab.id === category));
      });
      choices.forEach(function (entry) {
        if (category && category !== entry.cat.id) return;
        if (dish !== q) {
          if (entry.cat.id !== 'platter' || entry.key.indexOf(dish) < 0) return;
        } else if (sodaIds) {
          if (sodaIds.indexOf(entry.id) < 0) return;
        } else if (drink && entry.cat.id === 'drink' ? entry.id !== drink : q && entry.key.indexOf(q) < 0) return;
        var b = node(list, 'button', 'item');
        b.setAttribute('data-wp-id', entry.id);
        var names = node(b, 'span', 'names');
        node(names, 'strong', 'zh', entry.item.zh);
        node(names, 'span', 'en', entry.item.en);
        var meta = node(b, 'span', 'meta');
        if (entry.cat.id === 'platter') node(meta, 'span', 'category wp-platter', '拼盘 · Platter');
        else if (/（每只）$/.test(entry.item.zh)) node(meta, 'span', 'category wp-each', '每只单点 · Each');
        else node(meta, 'span', 'category', entry.cat.zh);
        node(meta, 'strong', 'price', prices(entry.item));
        if (entry.id === options.id) {
          b.setAttribute('aria-current', 'true');
          node(names, 'span', 'current', '当前识别');
        }
        b.onclick = function () {
          if (finished) return;
          finished = true;
          done({id:entry.id, remember:!!(remember && remember.checked)});
        };
      });
      if (!list.firstChild) node(list, 'p', 'empty', '没有匹配的菜，换个关键词或点分类查找');
      list.scrollTop = 0;
    }

    function tab(id, name) {
      var button = node(cats, 'button', 'cat', name);
      tabs.push({id:id, button:button});
      button.onclick = function () {
        category = id;
        search.value = '';
        render();
      };
    }
    tab('', '全部');
    menu.forEach(function (cat) {
      tab(cat.id, cat.zh);
      cat.items.forEach(function (item, index) {
        choices.push({id:cat.id + ':' + index, cat:cat, item:item, key:key(item.zh + ' ' + item.en)});
      });
    });
    search.oninput = function () {
      category = '';
      cats.scrollLeft = 0;
      render();
    };
    search.onkeydown = function (event) {
      if (event.key === 'Enter' && !event.isComposing && event.keyCode !== 229) {
        event.preventDefault();
        search.blur();
      }
    };
    render();
  }

  window.WcwPicker = {mount:mount};
})();
