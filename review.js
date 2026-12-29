(function () {
  'use strict';

  function node(parent, tag, cls, text) {
    var el = document.createElement(tag);
    el.className = 'rv-' + cls;
    if (text != null) el.textContent = text;
    parent.appendChild(el);
    return el;
  }

  function button(parent, cls, text, click, label) {
    var el = node(parent, 'button', cls, text);
    el.type = 'button';
    el.onclick = click;
    if (label) el.setAttribute('aria-label', label);
    return el;
  }

  function money(price) { return '$' + price.toFixed(2); }

  // A change of size or note can refer to a legacy line with no menu ID.
  function lookup(menu, id, old) {
    for (var i = 0; i < menu.length; i++) {
      var category = menu[i];
      for (var j = 0; j < category.items.length; j++) {
        var item = category.items[j];
        if (id && id === category.id + ':' + j) return item;
        if (!id && old && old.en === item.en && old.zh === item.zh &&
            item.o.some(function (o) { return o.l === old.opt; })) return item;
      }
    }
  }

  function mount(container, menu, lines, proposal, onChange, reviewSeasoning) {
    container.textContent = '';
    var actions = JSON.parse(JSON.stringify(proposal.actions));
    var unknown = proposal.unmatched || [], ignored = false;
    var controls = [];

    function changed() {
      controls.forEach(function (refresh) { refresh(); });
      var result = null, error = '';
      if (!actions.length) error = '没有可确认的改动，请重新输入或手动点菜';
      else if (unknown.length && !ignored) error = '请核对未识别的内容';
      else {
        try { result = window.WcwOrder.apply(menu, lines, actions); }
        catch (e) { error = e.message; }
      }
      onChange({ result: result, error: error, actions: JSON.parse(JSON.stringify(actions)), ignored: ignored });
    }

    if (unknown.length) {
      var warning = node(container, 'div', 'warning');
      node(warning, 'strong', 'warningTitle', '以下内容未识别，不会加入订单');
      unknown.forEach(function (phrase) { node(warning, 'div', 'phrase', phrase); });
      if (actions.length) {
        var ignore = button(warning, 'ignore', '忽略以上内容', function () {
          ignored = !ignored;
          ignore.setAttribute('aria-pressed', String(ignored));
          ignore.textContent = ignored ? '已忽略 · 点此撤销' : '忽略以上内容';
          changed();
        });
        ignore.setAttribute('aria-pressed', 'false');
      }
    }

    actions.forEach(function (a) {
      var removing = a.op === 'remove', adding = a.op === 'add';
      var old = !adding && typeof a.target === 'number' ? lines[a.target] : null;
      var item = removing ? old : lookup(menu, a.id, old);
      var row = node(container, 'div', 'item');
      var head = node(row, 'div', 'head');
      node(head, 'span', 'tag', adding ? '新增' : removing ? '取消' : '修改');
      if (removing) row.className += ' rv-remove';
      var name = node(head, 'div', 'name');
      node(name, 'strong', 'zh', item ? item.zh : '无法匹配菜品');
      if (item) node(name, 'span', 'en', item.en);
      button(head, 'skip', '跳过', function () {
        var index = actions.indexOf(a);
        if (index < 0) return;
        actions.splice(index, 1);
        controls.splice(index, 1);
        container.removeChild(row);
        changed();
      }, '跳过这项改动');

      if (old) {
        node(row, 'div', 'old', '原单第 ' + (a.target + 1) + ' 行 · ' + old.n + ' 份 ' +
          old.zh + (old.opt ? ' ' + old.opt : '') + ' · ' + money(old.p) + '/份' +
          (old.note ? ' · ' + old.note : ''));
      }
      if (!item || (!adding && !old)) {
        if (item) node(row, 'div', 'old', '找不到原单上的菜品');
        controls.push(function () {});
        return;
      }
      var note = (a.zh === a.en ? a.zh : [a.zh, a.en].filter(Boolean).join(' / ')) || (old && old.note);
      if (!removing && note) node(row, 'div', 'note', note);
      var edit = node(row, 'div', 'edit');
      if (adding && reviewSeasoning) reviewSeasoning(head, row, a, changed);
      var options = node(edit, 'div', 'options'), choices = [], select;
      function price(o) {
        return old && item.en === old.en && item.zh === old.zh && o.l === old.opt ? old.p : o.p;
      }
      if (removing) {
        options.textContent = '取消份数';
      } else {
        // Mirror only the engine's unambiguous defaults. Never preselect the first of several sizes.
        if (a.opt === -1 || a.opt == null) {
          if (old && old.en === item.en && old.zh === item.zh) {
            a.opt = item.o.map(function (o) { return o.l; }).indexOf(old.opt);
          }
          if (item.o.length === 1) a.opt = 0;
        }
        if (item.o.length > 2) {
          select = node(options, 'select', 'select');
          select.setAttribute('aria-label', item.zh + '规格');
          var hint = node(select, 'option', 'hint', '请选择规格');
          hint.value = '-1';
          hint.disabled = true;
          select.onchange = function () { a.opt = Number(select.value); changed(); };
        }
        item.o.forEach(function (o, i) {
          var label = (o.l ? o.l + ' ' : '') + money(price(o));
          if (select) node(select, 'option', 'choice', label).value = String(i);
          else if (item.o.length === 1) options.textContent = label + '/份';
          else choices.push(button(options, 'opt', label, function () { a.opt = i; changed(); }));
        });
        if (select) select.value = String(a.opt);
      }

      var step = node(edit, 'div', 'step');
      function count() { return old && a.qty === 0 ? old.n : a.qty; }
      var minus = button(step, 'minus', '−', function () { a.qty = count() - 1; changed(); }, '减少一份');
      var qty = node(step, 'b', 'qty');
      var plus = button(step, 'plus', '+', function () { a.qty = count() + 1; changed(); }, '增加一份');
      var amount = node(edit, 'strong', 'amount');
      controls.push(function () {
        var n = count(), max = 99;
        if (old) {
          max = old.n;
          actions.forEach(function (other) {
            if (other !== a && other.target === a.target) max -= other.qty || old.n;
          });
        }
        minus.disabled = n <= 1;
        plus.disabled = n >= max;
        qty.textContent = n;
        choices.forEach(function (b, i) { b.setAttribute('aria-pressed', String(a.opt === i)); });
        var chosen = removing || item.o[a.opt];
        options.className = chosen ? 'rv-options' : 'rv-options rv-missing';
        amount.textContent = removing ? '−' + money(old.p * n) : chosen ? money(price(chosen) * n) : '待选';
      });
    });
    changed();
  }

  window.WcwReview = { mount: mount };
})();
