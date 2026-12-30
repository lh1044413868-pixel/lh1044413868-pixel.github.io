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
        found = {item:item, drink:category.id === 'drink'};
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

  var reference = /(?:把|给)?(?:刚才|刚刚|刚点的|刚才点的)?(?:(?:这|那|上|前|最后)一?[个份道项盘碗杯瓶]|它)菜?|\b(?:(?:to|on|for|from)\s+)?(?:(?:(?:the\s+)?(?:last|previous)|that|this)(?:\s+(?:one|item|dish|order))?|it)\b/g;
  var remove = /^(?:取消(?:掉)?|不要了?|删掉|删除|去掉|撤掉|拿掉|cancel|remove|delete|takeoff|scratch)$/;
  var sizeStart = /^(?:(?:改|换|变)(?:成|为)?|要|(?:(?:make|change|switch)\s+)?(?:to\s+)?(?:a\s+)?)\s*([大小](?:份|碗|号)?的?|(?:larger?|big(?:ger)?|smaller|small|lg|sm)\b)(?:\s+size\b)?/;
  // Only a closed vocabulary can claim a follow-up. "Pepper steak", named
  // edits and a second dish in the same utterance must pass through intact.
  var zhWords = /改成?|换成?|变成?|取消|删除|旁边|分开|还是|然后|食盐|胡椒粉?|(?:[番蕃]茄|西[红紅]柿)[酱醬]|冰块?|其中|[为要大小中份号碗的掉删去撤拿了再加放另单上装少多点不别免无配和跟或者盐鹽个一二三四五六七八九十两]/g;
  var enWords = /\b(?:make|change|switch|to|a|larger?|big(?:ger)?|small|smaller|medium|size|sm|lg|cancel|delete|remove|take|off|scratch|add|some|with|and|or|no|without|extra|more|less|light|easy|on|the|side|of|separately|salt|pepper|tomato|ketchup|catsup|ice|one|two|three)\b/g;
  var cue = /[改换变大小盐鹽酱醬冰]|胡椒|取消|删掉|删除|去掉|不要|撤掉|拿掉|\b(?:larger?|big(?:ger)?|small|smaller|sm|lg|change|switch|remove|cancel|delete|scratch|take|salt|pepper|ketchup|catsup|ice)\b/;

  function parse(menu, lines, focus, text) {
    if (typeof text !== 'string' || !text.trim()) return null;
    var value = spoken.normalize(text).toLowerCase().trim()
      .replace(/^(?:请|帮我|麻烦你?|给我|please\s+|(?:can|could) you\s+)+/, '')
      .replace(/(?:[，,。.!！?？\s]|吧|谢谢|\bplease|\bthanks?|\bthank you)+$/, '');
    var references = 0;
    value = value.replace(reference, function () { references++; return ' '; })
      .replace(/^[\s,，、]+|[\s,，、]+$/g, '');
    if (!references && !cue.test(value)) return null;
    if (value.replace(enWords, '').replace(zhWords, '').replace(/[\s,，、。.!！?？&+\d]/g, '')) return null;
    var blocked = {text:text, actions:[], unmatched:[text]};
    if (references > 1 || !Array.isArray(lines) || !value) return blocked;
    var target = focus === -1 && lines.length === 1 ? 0 : focus;
    if (typeof target !== 'number' || target % 1 !== 0 || target < 0 || target >= lines.length) return blocked;
    var line = lines[target], match = identify(menu, line);
    if (!match) return blocked;
    var discard = remove.test(value.replace(/\s+/g, ''));
    var action = {op:discard ? 'remove' : 'update', target:target,
      id:!discard && line.pending ? line.id : '', opt:-1, qty:0, zh:'', en:''};
    if (!discard) {
      var size = sizeStart.exec(value);
      if (size) {
        action.opt = option(match.item, line, /^(大|large|big|lg)/.test(size[1]) ? '大' : '小');
        if (action.opt < 0) return blocked;
        value = value.slice(size[0].length).trim().replace(/^(?:[，,、]|and\b|和)\s*/, '');
      }
      if (value) {
        // Parse only instructions against the focused line. An empty menu
        // makes it impossible for this pass to propose a new dish.
        var note = value.replace(/加(?:上)?(?:一点|点)/g, '加').replace(/\badd some\b/g, 'add');
        var parsed = local.parse([], [line], note);
        var a = parsed.actions[0];
        if (parsed.unmatched.length || parsed.actions.length !== 1 || a.op !== 'update' ||
            a.target !== 0 || a.id || a.qty || a.opt !== -1) return blocked;
        if (match.drink && /盐|鹽|胡椒|[酱醬]|salt|pepper|ketchup|catsup/.test(note)) return blocked;
        action.zh = a.zh;
        action.en = a.en;
      }
    }
    return {text:text, actions:[action], unmatched:[]};
  }

  return {parse:parse};
});
