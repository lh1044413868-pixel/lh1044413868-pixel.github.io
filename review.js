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

  // The lunch and dinner combinations for lo mein and egg foo young share
  // a menu ID but use different proteins. Compare the actual option's dish.
  function baseName(item, opt) {
    var parts = /^(.+)：(.+)（套餐）\s*\/\s*(.+)（午餐）$/.exec(item.zh);
    if (!parts) return item.zh.replace(/(?:特惠餐盒|午餐)$/, '');
    var kind = item.o[opt] && item.o[opt].l.split(' ')[0];
    if (kind === '套餐' || kind === '午餐') return parts[kind === '套餐' ? 2 : 3] + parts[1];
  }

  function variantsFor(menu, a, item) {
    if (!item || a.op !== 'add' || !a.inferred || !Array.isArray(a.variants)) return;
    var name = baseName(item, a.opt), seen = Object.create(null), list = [], current = false;
    if (!name) return;
    a.variants.forEach(function (v) {
      if (!v || typeof v.id !== 'string' || typeof v.opt !== 'number' || v.opt < 0 || v.opt % 1 !== 0) return;
      var dish = lookup(menu, v.id), o = dish && dish.o[v.opt];
      if (!o || baseName(dish, v.opt) !== name) return;
      var label = /^meal:/.test(v.id) ? '餐盒' : o.l.split(' ')[0];
      if (!/^(小|大|餐盒|套餐|午餐)$/.test(label) || v.label !== label || seen[label]) return;
      seen[label] = true;
      if (a.id === v.id && (a.opt === v.opt || a.opt === -1)) current = true;
      list.push({id:v.id, opt:v.opt, item:dish, label:label});
    });
    if (current && list.length > 1) return list;
  }

  function mount(container, menu, lines, proposal, onChange, reviewSeasoning) {
    container.textContent = '';
    var actions = JSON.parse(JSON.stringify(proposal.actions));
    var unknown = proposal.unmatched || [];
    var controls = [], openEditor, locked = proposal.locked === true;
    var mixed = actions.some(function (a) { return a.op !== 'add'; });

    function changed(dismissed, editedKey) {
      controls.forEach(function (refresh) { refresh(); });
      var result = null, error = '';
      if (!actions.length) error = '没有可确认的菜品';
      else {
        try { result = window.WcwOrder.apply(menu, lines, actions); }
        catch (e) { error = e.message; }
      }
      // Unmatched speech is visible but never becomes an action or a learned alias.
      if (onChange) onChange({ result: result, error: error, actions: JSON.parse(JSON.stringify(actions)),
        partial: !!unknown.length, dismissed: dismissed, editedKey: editedKey });
    }

    if (unknown.length) {
      var warning = node(container, 'div', 'warning');
      warning.setAttribute('role', 'status');
      node(warning, 'strong', 'warningTitle', '未计入');
      node(warning, 'span', 'phrase', unknown.join(' · '));
    }

    function addEditor(row, a, label, i) {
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
      var adding = a.op === 'add';
      button(tools, 'skip', adding ? '移除' : '保留原单', function () {
        var index = actions.indexOf(a);
        if (index < 0) return;
        openEditor = null;
        actions.splice(index, 1);
        controls.splice(index, 1);
        container.removeChild(row);
        changed({index:index, action:a, name:label});
      }, adding ? '移除' + label : '保留原单的' + label);
      return tools;
    }

    // Keep the original action and DOM indices for correction, removal and undo.
    // The narrow review panel only reorders unresolved dishes visually.
    actions.forEach(function (a, i) {
      var removing = a.op === 'remove', adding = a.op === 'add';
      var old = !adding && typeof a.target === 'number' ? lines[a.target] : null;
      var item = removing ? old : lookup(menu, a.id, old);
      var row = node(container, 'div', 'item');
      var platter = !removing && (/^platter:/.test(a.id) || (!a.id && menu.some(function (category) {
        return category.id === 'platter' && category.items.indexOf(item) >= 0;
      })));
      var baseClass = 'rv-item' + (removing ? ' rv-remove' : '') + (locked ? ' rv-locked' : '') +
        (platter ? ' rv-platter' : '');
      row.className = baseClass;
      var head = node(row, 'div', 'head');
      if (mixed) node(head, 'span', 'tag', adding ? '新增' : removing ? '取消' : '修改');
      var variants = !locked && variantsFor(menu, a, item);
      var label = variants ? baseName(item, a.opt) : item ? item.zh : '这项';
      var name = item && a.inferred && !locked ? button(head,'name rv-inferred','',null,
        'AI 识别为' + label + '，点此纠正菜名') : node(head, 'div', 'name');
      var zh = node(name, 'strong', 'zh', item ? item.zh : '无法匹配菜品');
      var en = item && node(name, 'span', 'en', item.en);
      if (item && a.inferred && !locked) node(name, 'span', 'inferred-label', 'AI · 点此改菜');
      var tools = !locked && addEditor(row, a, label, i);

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
      // Only a deliberate edit can move the next spoken follow-up to this row.
      function edited() { changed(null, removing ? null : a.key); }
      if (!locked && adding && reviewSeasoning) reviewSeasoning(tools, row, a, edited);
      var options = node(row, 'div', 'options'), choices = [], toggle, category, expanded = false;
      function choose(i) {
        a.opt = i;
        a.optionChosen = true;
        expanded = false;
        edited();
      }
      function price(o) {
        return old && item.en === old.en && item.zh === old.zh && o.l === old.opt ? old.p : o.p;
      }
      function optionText(o) {
        var prefix = platter && !/^单点/.test(o.l) ? '拼盘 · ' : '';
        return prefix + (o.l ? o.l + ' ' : '') + money(price(o));
      }
      // Mirror only the engine's unambiguous defaults. Never guess a size.
      if (!removing && (a.opt === -1 || a.opt == null)) {
        if (old && old.en === item.en && old.zh === item.zh) {
          a.opt = item.o.map(function (o) { return o.l; }).indexOf(old.opt);
        }
        if (item.o.length === 1) a.opt = 0;
      }

      if (locked) {
        var chosen = !removing && item.o[a.opt];
        options.textContent = removing ? '取消' : chosen ? optionText(chosen) + '/份' :
          platter ? '已识别 · 停止后选拼盘配餐' : '已识别 · 停止后选规格';
      } else if (removing) {
        options.textContent = '取消份数';
      } else if (variants) {
        category = node(row, 'span', 'category');
        category.setAttribute('aria-live', 'polite');
        variants.forEach(function (v) {
          var unit = money(v.item.o[v.opt].p);
          var choice = button(options, 'opt', v.label, function () {
            item = v.item;
            a.id = v.id;
            a.remember = false;
            choose(v.opt);
          }, label + ' ' + v.label + ' ' + unit);
          node(choice, 'span', 'unit', ' ' + unit);
          choices.push(choice);
        });
      } else if (item.o.length === 1) {
        options.textContent = optionText(item.o[0]) + '/份';
      } else {
        if (item.o.length > 2) {
          options.id = 'rv-choices-' + i;
          toggle = button(row, 'current', '', function () {
            expanded = !expanded;
            updateOptions(item.o[a.opt]);
          });
          toggle.setAttribute('aria-controls', options.id);
          node(row, 'span', 'prompt', platter ? '拼盘 · 请选择配餐' : '请选择规格');
        }
        item.o.forEach(function (o, i) {
          var choice = button(options, 'opt', o.l, function () { choose(i); });
          // Display sides first in the grid while preserving the original menu
          // index for selection, pricing and correction of existing rows.
          if (platter) choice.className += /^单点/.test(o.l) ? ' rv-plain' : ' rv-side';
          node(choice, 'span', 'unit', ' ' + money(price(o)));
          choices.push(choice);
        });
      }

      function updateOptions(selected) {
        row.className = baseClass + (selected ? '' : ' rv-needs-size');
        options.className = 'rv-options' + (choices.length ? ' rv-choices' : '') +
          (toggle ? ' rv-many' : '') + (variants ? ' rv-variants' : '') + (selected ? '' : ' rv-missing');
        if (variants) {
          // Keep the same DOM buttons and editor while the priced item changes.
          var title = item;
          if (/：/.test(item.zh)) variants.some(function (v) {
            if (v.item.zh !== label) return false;
            title = v.item;
            return true;
          });
          zh.textContent = title.zh;
          en.textContent = title.en;
          category.textContent = '请选择规格';
          variants.forEach(function (v, i) {
            var active = a.id === v.id && a.opt === v.opt;
            choices[i].setAttribute('aria-pressed', String(active));
            if (active) category.textContent = (/^[小大]$/.test(v.label) ? '单点 · ' + v.label + '份' : v.label) +
              ' ' + money(v.item.o[v.opt].p) + '/份';
          });
          return;
        }
        if (toggle) {
          toggle.hidden = !selected;
          options.hidden = !!selected && !expanded;
          toggle.setAttribute('aria-expanded', String(!options.hidden));
          toggle.textContent = selected ? optionText(selected) : '';
        }
        choices.forEach(function (b, i) { b.setAttribute('aria-pressed', String(a.opt === i)); });
      }
      var step = node(row, 'div', 'step');
      function count() { return old && a.qty === 0 ? old.n : a.qty; }
      var minus = !locked && button(step, 'minus', '−', function () { a.qty = count() - 1; edited(); }, label + '减少一份');
      var qty = node(step, 'b', 'qty');
      var plus = !locked && button(step, 'plus', '+', function () { a.qty = count() + 1; edited(); }, label + '增加一份');
      var amount = node(row, 'strong', 'amount');
      controls.push(function () {
        var n = count(), max = 99;
        if (!locked && old) {
          max = old.n;
          actions.forEach(function (other) {
            if (other !== a && other.target === a.target) max -= other.qty || old.n;
          });
        }
        if (!locked) {
          minus.disabled = n <= 1;
          plus.disabled = n >= max;
        }
        qty.textContent = n;
        var chosen = removing || item.o[a.opt];
        updateOptions(chosen);
        amount.textContent = removing ? '−' + money(old.p * n) : chosen ? money(price(chosen) * n) :
          locked || toggle ? '—' : '待选规格';
        amount.className = amount.textContent.length >= 8 ? 'rv-amount rv-long' : 'rv-amount';
      });
    });
    changed();
  }

  window.WcwReview = { mount: mount };
})();
