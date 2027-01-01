// Short follow-ups in a continuous order. A named dish always goes back to
// the normal parser. A recognized but unsafe follow-up stays in review.
(function (factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./local-order.js'), require('./spoken.js'));
  } else window.WcwFocus = factory(window.WcwLocal, window.WcwSpoken);
})(function (local, spoken) {
  'use strict';

  // A ticket can contain two identical names in different menu categories.
  // A selected option identifies legacy lines. Pending lines need their ID.
  function identify(menu, line) {
    var found, ambiguous = false;
    if (!line || (line.pending && !line.id)) return;
    menu.forEach(function (category) {
      category.items.forEach(function (item, i) {
        if (line.id && line.id !== category.id + ':' + i) return;
        if (line.zh !== item.zh || line.en !== item.en) return;
        if (!line.pending && !item.o.some(function (o) { return o.l === line.opt; })) return;
        if (found) ambiguous = true;
        found = {id:category.id + ':' + i, item:item, drink:category.id === 'drink'};
      });
    });
    if (!ambiguous) return found;
  }

  function option(item, line, size) {
    var matches = [];
    item.o.forEach(function (o, i) {
      // Never discard a selected side to get a size offered only as plain.
      var label = o.l;
      if (/^单点 [大小]$/.test(label) && /^单点 [大小]$/.test(line.opt)) label = label.slice(-1);
      if (label.split(' ')[0] === size) matches.push(i);
    });
    return matches.length === 1 ? matches[0] : -1;
  }

  // Cheese changes the menu price. Use a real dish or side, never a free
  // note, and require an explicit focus even on an otherwise empty ticket.
  function cheeseChange(menu, line, target, side) {
    var current = identify(menu, line);
    if (!current) return;
    var id = current.id, opt = -1;
    if (side) {
      if (!line.pending || !/^kids:/.test(id)) return;
      current.item.o.forEach(function (o, i) {
        if (/^配芝士薯条(?:\s|$)/.test(o.l)) opt = i;
      });
      if (opt < 0) return;
    } else {
      if (id !== 'app:7' || current.item.en !== 'French Fries') return;
      var category = menu.filter(function (c) { return c.id === 'app'; })[0];
      var cheese = category.items[8];
      if (!cheese || cheese.en !== 'Cheese Fries') return;
      id = 'app:8';
      if (!line.pending) {
        opt = cheese.o.map(function (o) { return o.l; }).indexOf(line.opt);
        if (opt < 0) return;
      }
    }
    return updateLine(line, target, id, opt);
  }

  // Replacing a dish clears its old action fields in the plan. Preserve
  // the original kitchen instructions explicitly, including single-language notes.
  function updateLine(line, target, id, opt) {
    var note = line.note || '', slash = note.indexOf(' / ');
    var a = {op:'update', target:target, id:id, opt:opt, qty:0, zh:'', en:''};
    if (slash > 0) {
      a.zh = note.slice(0, slash);
      a.en = note.slice(slash + 3);
    } else if (/[\u3400-\u9fff]/.test(note)) a.zh = note;
    else a.en = note;
    return a;
  }

  function sideKey(s) {
    return s.toLowerCase().replace(/[\s.]/g, '').replace(/^frenchfries$|^ff$/, 'fries')
      .replace(/^分five$/, '薯条').replace(/^roastpork/, 'pork')
      .replace(/^(鸡|牛)肉/, '$1').replace(/^虾仁/, '虾');
  }

  // Side indices differ between single-size platters, sized platters and
  // skewers. Match the complete option printed for this particular dish.
  function platterChange(menu, lines, target, value, unresolved, blocked) {
    if (!Array.isArray(lines) || !lines.length) return;
    var line = typeof target === 'number' && target % 1 === 0 && lines[target];
    if (line && line.id && !/^(platter|kids):/.test(line.id)) return;
    var kids = line && /^kids:/.test(line.id);
    if (kids && (!line.pending || !/^(?:with |配)/.test(value))) return;
    var prefix = /^(?:(?:(?:改|换|变)[成为]?|要)?\s*(?:拼盘)?\s*(?:搭配|配上?)|(?:(?:change|switch|make)\s+(?:to\s+)?)?(?:a\s+)?(?:platter\s+)?with\s+)\s*/.exec(value);
    if (!prefix && (!line || !line.pending)) return;
    if (/(?:再加|再来|再要|另加|另外|\b(?:another|plus|add)\b)/.test(value)) return;
    var side = prefix ? value.slice(prefix[0].length) : value;
    // Leave "with ketchup" and similar modifiers to the seasoning parser.
    if (prefix && side && !stripOtherModifiers(side).replace(enWords, '').replace(zhWords, '')
        .replace(/[\s,，、。.!！?？&+]/g, '')) return;
    if (!line) {
      if (lines.some(function (l) { return l && /^platter:/.test(l.id); })) return unresolved;
      return;
    }
    var current = identify(menu, line);
    if (!current || !/^(platter|kids):/.test(current.id)) return;
    var key = sideKey(side), matches = [];
    current.item.o.forEach(function (o, i) {
      var label = /^(?:\d+\s*串)?配(\S+)(?:\s+(.+))?$/.exec(o.l);
      if (!label) return;
      var en = label[2] || '';
      var full = en.replace('F.R.', 'Fried Rice').replace('L.M.', 'Lo Mein').replace(/^FR$/, 'Fried Rice');
      if (key && (key === sideKey(label[1]) || key === sideKey(en) || key === sideKey(full))) matches.push(i);
    });
    // A bare dish after an unfinished platter could be a separate order.
    // Let the cashier decide. An explicit extra still goes to the main parser.
    if (!prefix) return matches.length ? unresolved : null;
    if (blocked || matches.length !== 1) return unresolved;
    return {text:unresolved.text, actions:[updateLine(line, target, current.id, matches[0])], unmatched:[]};
  }

  var reference = /(?:把|给)?(?:刚才|刚刚|刚点的|刚才点的)?(?:(?:这|那|上|前|最后)一?[个份道项盘碗杯瓶]|它)菜?|\b(?:(?:to|on|for|from)\s+)?(?:(?:(?:the\s+)?(?:last|previous)|that|this)(?:\s+(?:one|item|dish|order))?|it)\b/g;
  var remove = /^(?:取消(?:掉)?|不要了|删掉|删除|去掉|撤掉|拿掉|cancel|remove|delete|takeoff|scratch)$/;
  var sizeStart = /^(?:(?:改|换|变)(?:成|为)?|要|(?:(?:make|change|switch)\s+)?(?:to\s+)?(?:a\s+)?)\s*([大小](?:份|碗|号)?的?|(?:larger?|big(?:ger)?|smaller|small|lg|sm)\b)(?:\s+size\b)?/;
  // Only a closed vocabulary can claim a follow-up. "Pepper steak", named
  // edits and a second dish in the same utterance must pass through intact.
  var zhWords = /改成?|换成?|变成?|取消|删除|旁边|分开|还是|然后|食盐|胡椒粉?|(?:[番蕃]茄|西[红紅]柿)[酱醬]|冰块?|其中|[为要大小中份号碗的掉删去撤拿了再加放另单上装少多点不别免无配和跟或者盐鹽个一二三四五六七八九十两]/g;
  var enWords = /\b(?:make|change|switch|to|a|larger?|big(?:ger)?|small|smaller|medium|size|sm|lg|cancel|delete|remove|take|off|scratch|add|some|with|and|or|no|without|extra|more|less|light|easy|on|the|side|of|separately|salt|pepper|tomato|ketchup|catsup|ice|one|two|three)\b/g;
  var cue = /[改换变大小盐鹽酱醬冰]|胡椒|取消|删掉|删除|去掉|不要|撤掉|拿掉|\b(?:larger?|big(?:ger)?|small|smaller|sm|lg|change|switch|remove|cancel|delete|scratch|take|salt|pepper|ketchup|catsup|ice)\b/;

  // Include common follow-ups normally handled by the full menu parser
  // when a prior segment failed to establish a safe target.
  function stripOtherModifiers(value) {
    return value.replace(/刚才|刚刚|那道|这道|刚点的|前面|最后|之前|来|些|儿|都|给|它|一下|葱花?|洋葱|辣|味精|油|酱汁|椒盐|调料|卡真|卡津|卡珍|茄汁|盐巴/g, '')
      .replace(/\b(?:another|same|more|some|please|green|onions?|scallions?|spicy|mild|spice|oil|msg|sauce|cajun|ketch|up|seasoning|put|in|as|well)\b/g, '');
  }

  // Dictation may fuse "NoSalt" or insert spaces inside "番 茄 酱". Probe
  // the fallback's instruction grammar without allowing dish names, duplicate
  // targets or previous notes to affect the classification.
  function unnamedNote(lines, text) {
    var food, drink;
    lines.forEach(function (line) {
      if (!line) return;
      var name = {zh:line.zh, en:line.en};
      if (local.drinkId(line.zh) || local.drinkId(line.en)) drink = name;
      else food = name;
    });
    var probe = local.parse([], [food, drink].filter(Boolean), text);
    return probe.actions.some(function (a) { return a.op === 'update'; });
  }

  function parse(menu, lines, focus, text, blocked) {
    if (typeof text !== 'string' || !text.trim()) return null;
    var normalized = spoken.normalize(text);
    var value = normalized.toLowerCase().trim()
      .replace(/^(?:请|帮我|麻烦你?|给我|please\s+|(?:can|could) you\s+)+/, '')
      .replace(/(?:[，,。.!！?？…\s]|吧|谢谢|\bplease|\bthanks?|\bthank you)+$/, '');
    var references = 0;
    value = value.replace(reference, function () { references++; return ' '; })
      .replace(/^[\s,，、]+|[\s,，、]+$/g, '');
    var unresolved = {text:text, actions:[], unmatched:[text]};
    if (/^(?:both with |make (?:them|those) (?:small|large)$)/.test(value)) {
      if (blocked || !lines || lines.length !== 1 || focus !== 0 || lines[0].n !== 2) return unresolved;
      value = value.replace(/^both /,'').replace(/^make (?:them|those) /,'make ');
    }
    var cheeseSide = /^(?:配\s*(?:芝士薯[条條]|cheese\s+fries|七\s*five)|with\s+cheese\s+fries)$/.test(value);
    if (cheeseSide || /^(?:(?:with|add)\s+cheese|加上?\s*(?:芝士|cheese|奶酪|起司))$/.test(value)) {
      if (blocked || references > 1 || !Array.isArray(lines) || typeof focus !== 'number' ||
          focus % 1 !== 0 || focus < 0 || focus >= lines.length) return unresolved;
      var changed = cheeseChange(menu, lines[focus], focus, cheeseSide);
      return changed ? {text:text, actions:[changed], unmatched:[]} : unresolved;
    }
    if (/^(?:cheese|芝士)$/.test(value)) return unresolved;
    var platter = platterChange(menu, lines, focus, value, unresolved, blocked || references > 1);
    if (platter) return platter;
    var answer = /^(?:一|1)(?:个|份|碗)([大小]的)$/.exec(value);
    if (answer) {
      if (blocked || !lines || !lines[focus] || !lines[focus].pending || lines[focus].n !== 1) return unresolved;
      value = answer[1];
    }
    var words = blocked ? stripOtherModifiers(value) : value;
    if (words.replace(enWords, '').replace(zhWords, '').replace(/[\s,，、。.!！?？&+\d]/g, '')) {
      if (blocked && Array.isArray(lines) && unnamedNote(lines, value)) return unresolved;
      return null;
    }
    // A gap is different from a fresh conversation with one known line.
    // Return a reviewable result before either parser can reuse that line.
    if (blocked && (references || value)) return unresolved;
    // A pause can split "不要盐" or "大虾炒饭" into two segments.
    var compact = value.replace(/\s+/g, '');
    if (/^(?:不要|大|小)$/.test(compact)) return unresolved;
    if (!references && !cue.test(value)) return null;
    if (references > 1 || !Array.isArray(lines) || !value) return unresolved;
    var target = focus === -1 && lines.length === 1 ? 0 : focus;
    if (typeof target !== 'number' || target % 1 !== 0 || target < 0 || target >= lines.length) return unresolved;
    var line = lines[target], match = identify(menu, line);
    if (!match) return unresolved;
    var discard = remove.test(compact);
    var action = {op:discard ? 'remove' : 'update', target:target,
      id:!discard && line.pending ? line.id : '', opt:-1, qty:0, zh:'', en:''};
    if (!discard) {
      var size = sizeStart.exec(value);
      if (size) {
        action.opt = option(match.item, line, /^(大|large|big|lg)/.test(size[1]) ? '大' : '小');
        if (action.opt < 0) return unresolved;
        value = value.slice(size[0].length).trim().replace(/^(?:[，,、]|and\b|和)\s*/, '');
      }
      if (value) {
        // Parse only instructions against the focused line. An empty menu
        // makes it impossible for this pass to propose a new dish.
        var note = value.replace(/加(?:上)?(?:一点|点)/g, '加').replace(/\badd some\b/g, 'add');
        var parsed = local.parse([], [line], note);
        var a = parsed.actions[0];
        if (parsed.unmatched.length || parsed.actions.length !== 1 || a.op !== 'update' ||
            a.target !== 0 || a.id || a.qty || a.opt !== -1) return unresolved;
        if (match.drink && /盐|鹽|胡椒|[酱醬]|salt|pepper|ketchup|catsup/.test(note)) return unresolved;
        action.zh = a.zh;
        action.en = a.en;
      }
    }
    return {text:text, actions:[action], unmatched:[]};
  }

  return {parse:parse};
});
