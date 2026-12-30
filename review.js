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
    var unknown = proposal.unmatched || [];
    var controls = [], openEditor, headings;
    var mixed = actions.some(function (a) { return a.op !== 'add'; });

    function changed(dismissed) {
      controls.forEach(function (refresh) { refresh(); });
      var result = null, error = '';
      if (headings) headings.hidden = !actions.length;
      if (!actions.length) error = '没有可确认的菜品';
      else {
        try { result = window.WcwOrder.apply(menu, lines, actions); }
        catch (e) { error = e.message; }
      }
      // Unmatched speech is visible but never becomes an action or a learned alias.
      onChange({ result: result, error: error, actions: JSON.parse(JSON.stringify(actions)),
        partial: !!unknown.length, dismissed: dismissed });
    }

    if (unknown.length) {
      var warning = node(container, 'div', 'warning');
      warning.setAttribute('role', 'status');
      node(warning, 'strong', 'warningTitle', '未计入');
      node(warning, 'span', 'phrase', unknown.join(' · '));
    }
    if (actions.length) {
      headings = node(container, 'div', 'headings');
      headings.setAttribute('aria-hidden', 'true');
      node(headings, 'span', 'dishLabel', '菜品');
      node(headings, 'span', 'sizeLabel', '规格 / 单价');
      node(headings, 'span', 'qtyLabel', '数量');
      node(headings, 'span', 'sumLabel', '金额');
    }

    actions.forEach(function (a, i) {
      var removing = a.op === 'remove', adding = a.op === 'add';
      var old = !adding && typeof a.target === 'number' ? lines[a.target] : null;
      var item = removing ? old : lookup(menu, a.id, old);
      var row = node(container, 'div', 'item');
      var head = node(row, 'div', 'head');
      if (mixed) node(head, 'span', 'tag', adding ? '新增' : removing ? '取消' : '修改');
      if (removing) row.className += ' rv-remove';
      var name = node(head, 'div', 'name');
      node(name, 'strong', 'zh', item ? item.zh : '无法匹配菜品');
      if (item) node(name, 'span', 'en', item.en);
      var label = item ? item.zh : '这项';
      var editor = button(row, 'more', '编辑', function () {
        if (openEditor && openEditor !== editor) openEditor.onclick();
        tools.hidden = !tools.hidden;
        openEditor = tools.hidden ? null : editor;
        editor.setAttribute('aria-expanded', String(!tools.hidden));
        editor.textContent = tools.hidden ? '编辑' : '收起';
        if (!tools.hidden) {
          var scroll = document.getElementById('voiceScroll');
          if (!scroll) return;
          var bounds = scroll.getBoundingClientRect(), top = row.getBoundingClientRect().top;
          var bottom = tools.getBoundingClientRect().bottom;
          if (bottom + 12 > bounds.bottom || bottom - top > bounds.height - 24) {
            scroll.scrollTop += bottom - bounds.bottom + 12;
          } else if (top < bounds.top) {
            scroll.scrollTop += top - bounds.top - 12;
          }
        }
      }, '编辑' + label);
      var tools = node(row, 'div', 'tools');
      tools.id = 'rv-tools-' + i;
      tools.hidden = true;
      editor.setAttribute('aria-controls', tools.id);
      editor.setAttribute('aria-expanded', 'false');
      button(tools, 'skip', adding ? '移除' : '保留原单', function () {
        var index = actions.indexOf(a);
        if (index < 0) return;
        openEditor = null;
        actions.splice(index, 1);
        controls.splice(index, 1);
        container.removeChild(row);
        changed({index:index, action:a, name:label});
      }, adding ? '移除' + label : '保留原单的' + label);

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
      if (adding && reviewSeasoning) reviewSeasoning(tools, row, a, changed);
      var options = node(row, 'div', 'options'), choices = [], select;
      function choose(i) {
        a.opt = i;
        a.optionChosen = true;
        changed();
      }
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
          select.onchange = function () { choose(Number(select.value)); };
        }
        item.o.forEach(function (o, i) {
          var label = (o.l ? o.l + ' ' : '') + money(price(o));
          if (select) node(select, 'option', 'choice', label).value = String(i);
          else if (item.o.length === 1) options.textContent = label + '/份';
          else {
            var choice = button(options, 'opt', o.l, function () { choose(i); });
            node(choice, 'span', 'unit', ' ' + money(price(o)));
            choices.push(choice);
          }
        });
        if (select) select.value = String(a.opt);
      }

      var step = node(row, 'div', 'step');
      function count() { return old && a.qty === 0 ? old.n : a.qty; }
      var minus = button(step, 'minus', '−', function () { a.qty = count() - 1; changed(); }, label + '减少一份');
      var qty = node(step, 'b', 'qty');
      var plus = button(step, 'plus', '+', function () { a.qty = count() + 1; changed(); }, label + '增加一份');
      var amount = node(row, 'strong', 'amount');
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
        amount.className = amount.textContent.length >= 8 ? 'rv-amount rv-long' : 'rv-amount';
      });
    });
    changed();
  }

  window.WcwReview = { mount: mount };
})();
