/* Keep an editable list of changes to the original bill. Unlike a receipt,
   the conversation keeps each mention separate and may contain unsized items. */
(function () {
  'use strict';

  function copy(value) { return JSON.parse(JSON.stringify(value)); }
  function check(ok) { if (!ok) throw new Error('这段与前面的菜品不一致，请重试'); }
  function count(n) { return typeof n === 'number' && n >= 0 && n <= 99 && n % 1 === 0; }

  function item(menu, id) {
    if (typeof id !== 'string') return;
    var pair = id.split(':');
    if (pair.length !== 2 || !/^(0|[1-9]\d*)$/.test(pair[1])) return;
    for (var i = 0; i < menu.length; i++) {
      if (menu[i].id === pair[0]) return menu[i].items[+pair[1]];
    }
  }
  function identify(menu, line) {
    for (var i = 0; i < menu.length; i++) {
      var cat = menu[i];
      for (var j = 0; j < cat.items.length; j++) {
        var dish = cat.items[j];
        if (line.en === dish.en && line.zh === dish.zh && dish.o.some(function (o) { return o.l === line.opt; })) {
          return cat.id + ':' + j;
        }
      }
    }
    return '';
  }
  function note(a) {
    return a.zh === a.en ? a.zh : [a.zh, a.en].filter(Boolean).join(' / ');
  }
  function lineFor(menu, a, old) {
    var id = a.id || (old && identify(menu, old));
    var dish = item(menu, id);
    check(dish);
    var opt = a.opt;
    if (opt === -1 && old && old.zh === dish.zh && old.en === dish.en) {
      opt = dish.o.map(function (o) { return o.l; }).indexOf(old.opt);
    }
    if (opt === -1 && dish.o.length === 1) opt = 0;
    check(opt === -1 || (count(opt) && dish.o[opt]));
    return {id:id, en:dish.en, zh:dish.zh, n:a.qty || old.n, pending:opt === -1,
      opt:opt === -1 ? '' : dish.o[opt].l, note:note(a) || (old && old.note) || ''};
  }

  // Targets are indices in one immutable snapshot. Never merge a spoken line
  // with a matching original while a later sentence may still refer to it.
  function snapshot(menu, original, actions, focusKey) {
    var refs = [], lines = [], focus = -1;
    var left = original.map(function (l) { return l.n; });
    function add(line, source, key, index) {
      if (key === focusKey) focus = lines.length;
      lines.push(line);
      refs.push({source:source, key:key, index:index});
    }
    actions.forEach(function (a) {
      check(count(a.qty) && !('p' in a || 'price' in a || 'total' in a));
      if (a.op === 'add') { check(a.target === -1 && a.qty); return; }
      check((a.op === 'remove' || a.op === 'update') && original[a.target]);
      left[a.target] -= a.qty || original[a.target].n;
      check(left[a.target] >= 0);
    });
    original.forEach(function (l, i) {
      if (!left[i]) return;
      var line = {en:l.en, zh:l.zh, n:left[i], pending:false, opt:l.opt || '', note:l.note || ''};
      var id = identify(menu, l);
      if (id) line.id = id;
      add(line, i, 'original-' + i, -1);
    });
    actions.forEach(function (a, i) {
      if (a.op !== 'remove') add(lineFor(menu, a, original[a.target]), a.target, a.key, i);
    });
    return {lines:lines, focus:focus, refs:refs};
  }
  function context(menu, original, actions, focusKey) {
    var view = snapshot(menu, original, actions, focusKey);
    var ctx = {lines:view.lines, focus:view.focus};
    if (view.focus >= 0 && view.lines[view.focus].id === 'wings:0' && view.refs[view.focus].source === -1) {
      ctx.canRepack = true;
    }
    return ctx;
  }

  function append(menu, original, actions, focusKey, incoming, segmentId) {
    var view = snapshot(menu, original, actions, focusKey);
    var left = view.lines.map(function (l) { return l.n; });
    var parts = actions.map(function (a) {
      var part = copy(a);
      if (!part.qty) part.qty = original[part.target].n;
      return [part];
    });
    var added = [];
    incoming.forEach(function (raw, i) {
      check(raw && count(raw.qty) && !('p' in raw || 'price' in raw || 'total' in raw));
      var a = copy(raw), key = 'segment-' + segmentId + '-' + i;
      if (a.op === 'add') {
        check(a.target === -1 && a.qty);
        a.key = focusKey = key;
        added.push(a);
        return;
      }
      var t = a.target, ref = view.refs[t], before = view.lines[t];
      check((a.op === 'update' || a.op === 'remove') && count(t) && ref);
      var n = a.qty || before.n;
      left[t] -= n;
      check(left[t] >= 0);
      var previous = actions[ref.index], out = previous ? parts[ref.index] : added;
      if (previous) out[0].qty = left[t];
      if (a.op === 'remove') {
        // Cancelling an addition erases it. Cancelling an updated original
        // still has to debit the correct original quantity exactly once.
        if (ref.source !== -1) {
          out.push({op:'remove', target:ref.source, id:'', qty:n, opt:-1, zh:'', en:'', key:key});
        }
        if (focusKey === ref.key && !left[t]) focusKey = null;
        return;
      }
      var keep = !a.id || a.id === before.id;
      var next = previous ? copy(previous) : {};
      if (!keep) {
        delete next.inferred;
        delete next.variants;
        delete next.phrase;
        delete next.remember;
        delete next.corrected;
      }
      if (a.inferred) {
        // A spoken category correction replaces the whole focused guess.
        // Never carry an old pronunciation or a previous price selection.
        check(previous && previous.op === 'add' && previous.inferred && !previous.corrected && !previous.remember &&
          !previous.optionChosen && focusKey === ref.key && before.pending && !before.note &&
          a.qty === 0 && a.id && !a.zh && !a.en);
        next = {inferred:true, remember:false};
        if (previous.variants) {
          check(previous.variants.some(function (v) { return v.id === a.id && v.opt === a.opt; }));
          next.variants = copy(previous.variants);
        }
      }
      next.key = focusKey = key;
      next.op = ref.source === -1 ? 'add' : 'update';
      next.target = ref.source;
      next.qty = n;
      next.id = a.id || before.id;
      if (before.id === 'wings:0' && next.id === 'platter:0') {
        check(a.wingPack === true && n === 4 && before.n === 4 && ref.source === -1);
        next.qty = 1;
      }
      var dish = item(menu, next.id);
      check(dish);
      next.opt = a.opt;
      if (a.opt === -1 && keep && !before.pending) {
        next.opt = dish.o.map(function (o) { return o.l; }).indexOf(before.opt);
      }
      if (a.zh || a.en || !keep || !previous) {
        next.zh = a.zh || '';
        next.en = a.en || '';
      }
      out.push(next);
    });
    var result = [];
    parts.forEach(function (group) {
      group.forEach(function (a) { if (a.qty) result.push(a); });
    });
    result = result.concat(added);
    snapshot(menu, original, result, focusKey);
    return {actions:result, focusKey:focusKey};
  }
  // A guessed reference must still point to the same unedited preview,
  // even if other lines were removed or reordered during review.
  function editTarget(view,edit) {
    for (var i = 0; i < view.refs.length; i++) {
      var ref = view.refs[i], line = view.lines[i], old = edit.line;
      if (ref.source === -1 && ref.key === edit.key && line.id === old.id &&
          line.n === old.n && line.opt === old.opt && line.pending === old.pending &&
          line.note === old.note) return i;
    }
    return -1;
  }
  var api = {context:context, append:append, snapshot:snapshot, editTarget:editTarget};
  if (typeof module === 'object' && module.exports) module.exports = api;
  else window.WcwPlan = api;
})();
