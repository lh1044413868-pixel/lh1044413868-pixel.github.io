/* A proposal only becomes an order when the caller explicitly accepts its result. */
(function () {
  'use strict';

  function integer(n) {
    return typeof n === 'number' && isFinite(n) && Math.floor(n) === n;
  }

  function checkPrice(p) {
    if (typeof p !== 'number' || !isFinite(p) || p < 0 ||
        Math.abs(p * 100 - Math.round(p * 100)) > 0.000001) {
      throw new Error('请核对菜价');
    }
  }

  function sameDish(a, b) {
    return a.en === b.en && a.zh === b.zh;
  }

  function itemById(menu, id) {
    var match = typeof id === 'string' && /^([^:]+):(0|[1-9][0-9]*)$/.exec(id);
    if (match) {
      for (var i = 0; i < menu.length; i++) {
        if (menu[i].id === match[1]) return menu[i].items[+match[2]];
      }
    }
  }

  function hasOption(item, old) {
    return sameDish(item, old) && item.o.some(function (o) { return o.l === old.opt; });
  }

  // Legacy tickets identify a dish by its two names and option, not by category.
  function originalItem(menu, old) {
    for (var i = 0; i < menu.length; i++) {
      var items = menu[i].items;
      for (var j = 0; j < items.length; j++) {
        if (hasOption(items[j], old)) return items[j];
      }
    }
  }

  function clean(value) {
    if (value == null) return '';
    if (typeof value !== 'string') throw new Error('请核对备注');
    return value.replace(/\s+/g, ' ').trim();
  }

  function proposedLine(menu, action, old, n) {
    var zh = clean(action.zh), en = clean(action.en);
    var note = (zh && en && zh !== en ? zh + ' / ' + en : zh || en) || (old && old.note) || '';
    var opt = action.opt == null ? -1 : action.opt;
    var keepDish = old && (action.id == null || action.id === '');
    if (!integer(opt) || opt < -1) throw new Error('请核对菜品规格');

    var item = keepDish ? originalItem(menu, old) : itemById(menu, action.id);
    if (!item || !item.o || !item.o.length) throw new Error('菜单里找不到这道菜');
    if (opt === -1) {
      if (old && hasOption(item, old)) {
        opt = item.o.map(function (o) { return o.l; }).indexOf(old.opt);
      } else if (item.o.length === 1) {
        opt = 0;
      } else {
        throw new Error('请选择' + item.zh + '的规格');
      }
    }
    var option = item.o[opt];
    if (!option) throw new Error('请核对' + item.zh + '的规格');
    // Keep the price on a draft when the action only changes its note.
    var p = old && sameDish(item, old) && old.opt === option.l ? old.p : option.p;
    checkPrice(p);
    return {en: item.en, zh: item.zh, opt: option.l, p: p, n: n, note: note};
  }

  function append(lines, line) {
    if (!line.note) {
      for (var i = 0; i < lines.length; i++) {
        var other = lines[i];
        if (!other.note && sameDish(other, line) && other.opt === line.opt && other.p === line.p) {
          if (other.n + line.n > 99) throw new Error('同一款菜合计不能超过 99 份');
          other.n += line.n;
          return;
        }
      }
    }
    lines.push(line);
  }

  function apply(menu, lines, actions) {
    if (!Array.isArray(menu) || !Array.isArray(lines) || !Array.isArray(actions)) {
      throw new Error('请重新核对订单');
    }
    // Resolve targets against the original lines. A split or removal never shifts
    // the index (or increases the available quantity) for a later action.
    var parts = lines.map(function (line) {
      if (!line || !integer(line.n) || line.n < 1) throw new Error('请核对原单份数');
      checkPrice(line.p);
      return {left: line.n, changes: []};
    });
    var added = [];
    actions.forEach(function (action) {
      if (!action || ['add', 'update', 'remove'].indexOf(action.op) < 0) {
        throw new Error('请核对点单操作');
      }
      if ('price' in action || 'p' in action || 'total' in action) throw new Error('价格只能取自菜单');
      var n = action.qty, target = action.target;
      if (!integer(n) || n < 0 || n > 99) throw new Error('请核对份数');
      if (action.op === 'add') {
        if (target !== -1 || !n) throw new Error('请核对新增菜品和份数');
        added.push(proposedLine(menu, action, null, n));
        return;
      }
      if (!integer(target) || !parts[target]) throw new Error('找不到要修改的菜');
      var old = lines[target], part = parts[target];
      if (!n) n = old.n;
      if (n > part.left) throw new Error('修改或取消的份数超过原单');
      part.left -= n;
      if (action.op === 'update') part.changes.push(proposedLine(menu, action, old, n));
    });

    var result = [];
    parts.forEach(function (part, i) {
      if (part.left) {
        var line = lines[i];
        append(result, {en: line.en, zh: line.zh, opt: line.opt, p: line.p, n: part.left, note: line.note || ''});
      }
      part.changes.forEach(function (line) { append(result, line); });
    });
    added.forEach(function (line) { append(result, line); });
    var cents = 0;
    result.forEach(function (line) { cents += Math.round(line.p * 100) * line.n; });
    return {lines: result, subtotal: cents / 100};
  }

  var api = {apply: apply};
  if (typeof module === 'object' && module.exports) module.exports = api;
  else window.WcwOrder = api;
})();
